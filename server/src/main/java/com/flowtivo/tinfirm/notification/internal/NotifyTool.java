package com.flowtivo.tinfirm.notification.internal;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.agent.EffectiveSettings;
import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.company.GroupMembership;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.conversation.ServerTools;
import com.flowtivo.tinfirm.conversation.TriggerAudience;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.run.ActiveRun;
import com.flowtivo.tinfirm.run.RunReads;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.runner.RunnerMessages;
import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.level.SecurityLevel;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.vault.ScanReport;
import com.flowtivo.tinfirm.vault.VaultService;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The tool {@code notify} (ADR-0133), which Tinfirm answers itself ({@link ServerTools}): listed while the agent's
 * editor allows it ({@link AgentInfo#notificationsAllowed}), in any conversation of the agent. It tells the people the
 * conversation belongs to and nobody else, so that no text the agent reads can send its content elsewhere: a personal
 * conversation's person; a trigger's author, or its team where it has one. The agent names no address and no channel:
 * the notification shows in each one's inbox, and leaves Tinfirm on the channels the company and they switched on
 * ({@link Deliveries}).
 * <p>
 * Refused with a reason the agent reads: a text with a credential (ADR-0014), and more than
 * {@value #MAX_PER_CONVERSATION} an hour in one conversation. A member's notifications past {@value #MAX_PER_PERSON} a
 * day show in the inbox only, as do those of a shadow conversation (ADR-0126), which writes nothing outside Tinfirm.
 * Idempotent by the run and request id; written in one transaction with the check that the run still runs.
 */
@Component
class NotifyTool implements ServerTools {

    private static final Logger log = LoggerFactory.getLogger(NotifyTool.class);

    static final String NAME = "notify";

    static final int MAX_MESSAGE = 2000;

    static final int MAX_TITLE = 120;

    /** Calls of one conversation in an hour. */
    static final int MAX_PER_CONVERSATION = 10;

    /** Notifications that leave Tinfirm to one member in a day. */
    static final int MAX_PER_PERSON = 50;

    /** The largest team one call notifies. */
    static final int MAX_TEAM = 50;

    private static final String INVALID_REQUEST = "INVALID_REQUEST";

    private static final String RUN_NOT_ACTIVE = "RUN_NOT_ACTIVE";

    private static final String CONVERSATION_ENDED = "CONVERSATION_ENDED";

    private static final String UNKNOWN_TOOL = "UNKNOWN_TOOL";

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static final String TEXTS = """
            "message":{"type":"string","minLength":1,"maxLength":2000,"description":"What to tell them, in plain text: \
            what happened and what they should do. Never a secret"},
            "title":{"type":"string","maxLength":120,"description":"What it is about, in a few words"}""";

    private static final JsonNode SCHEMA = JSON.readTree("""
            {"type":"object","additionalProperties":false,"required":["message"],"properties":{%s}}"""
        .formatted(TEXTS));

    private static final JsonNode TEAM_SCHEMA = JSON.readTree("""
            {"type":"object","additionalProperties":false,"required":["message"],"properties":{%s,
            "to":{"type":"string","enum":["author","team"],"description":"author: the member whose trigger started this \
            conversation, the default. team: every member of the trigger's team"}}}""".formatted(TEXTS));

    private static final String HOW = " Use it when they asked to be told, or when something needs them before they "
            + "would open the conversation; your answer is in the conversation anyway, so do not repeat it here. At "
            + "most " + MAX_PER_CONVERSATION + " an hour.";

    private final Conversations conversations;

    private final TriggerAudience triggers;

    private final Agents agents;

    private final Principals principals;

    private final GroupMembership groups;

    private final RunReads runs;

    private final VaultService vault;

    private final NotificationStore store;

    private final Audience audience;

    private final SystemTransactions transactions;

    private final AuditLog auditLog;

    private final TimeSource time;

    NotifyTool(Conversations conversations, TriggerAudience triggers, Agents agents, Principals principals,
            GroupMembership groups, RunReads runs, VaultService vault, NotificationStore store, Audience audience,
            SystemTransactions transactions, AuditLog auditLog, TimeSource time) {
        this.conversations = conversations;
        this.triggers = triggers;
        this.agents = agents;
        this.principals = principals;
        this.groups = groups;
        this.runs = runs;
        this.vault = vault;
        this.store = store;
        this.audience = audience;
        this.transactions = transactions;
        this.auditLog = auditLog;
        this.time = time;
    }

    @Override
    public List<RunnerMessages.ToolSpec> specs(ConversationInfo conversation, EffectiveSettings settings) {
        if (!settings.agent().agent().notificationsAllowed()) {
            return List.of();
        }
        boolean team = team(conversation) != null;
        return List.of(new RunnerMessages.ToolSpec(NAME, (conversation.triggered()
                ? "Notify the people of the trigger that started this conversation"
                        + (team ? ": its author, or its whole team." : ": its author.")
                : "Notify the person you are working for.")
                + " It reaches them in Tinfirm's inbox and on the channels they switched on, such as email." + HOW,
                team ? TEAM_SCHEMA : SCHEMA, RunnerMessages.ToolReplay.UNSAFE));
    }

    @Override
    public boolean handles(String name) {
        return NAME.equals(name);
    }

    @Override
    public RunnerMessages.RunRequestAck call(ActiveRun run, UUID requestId, String name, JsonNode arguments) {
        try {
            return answered(run, requestId, transactions.inCompany(run.companyId(),
                    () -> send(run, requestId, arguments)), false);
        }
        catch (Refusal refusal) {
            return refusal.code != null
                    ? RunnerMessages.RunRequestAck.rejected(run.runId(), requestId, refusal.code, refusal.getMessage())
                    : answered(run, requestId, refusal.getMessage(), true);
        }
        catch (RuntimeException ex) {
            log.warn("The tool notify failed in run {}", run.runId(), ex);
            return answered(run, requestId, "Nobody was notified: the tool failed in Tinfirm. Try again, or say it in "
                    + "the conversation.", true);
        }
    }

    /** Why nobody is notified: with a code, the request is rejected; without one, the tool's answer says it. */
    private static final class Refusal extends RuntimeException {

        private final @Nullable String code;

        Refusal(@Nullable String code, String message) {
            super(message, null, false, false);
            this.code = code;
        }

        @Override
        public String getMessage() {
            return Objects.requireNonNull(super.getMessage());
        }
    }

    /** In the transaction of the run's company: the notification of each recipient, or the reason there is none. */
    private String send(ActiveRun run, UUID requestId, JsonNode arguments) {
        UUID companyId = run.companyId();
        ConversationInfo conversation = conversations.find(companyId, run.conversationId())
            .orElseThrow(() -> new Refusal(RUN_NOT_ACTIVE, "The run is not active."));
        // One call of a conversation at a time: a request sent twice at once notifies once, and the hour's count holds.
        store.lockConversation(conversation.id());
        if (store.sent(companyId, run.runId(), requestId)) {
            // A request sent again (a reconnect, another replica): what its first one did.
            return answer(conversation, store.sentTo(companyId, run.runId(), requestId));
        }
        boolean running = runs.find(companyId, run.runId())
            .filter(found -> found.status() == RunStatus.RUNNING && found.epoch() == run.epoch())
            .isPresent();
        if (!running) {
            throw new Refusal(RUN_NOT_ACTIVE, "The run is not active.");
        }
        if (!conversation.open()) {
            throw new Refusal(CONVERSATION_ENDED, "The conversation ended, so nothing more runs in it.");
        }
        if (agents.find(companyId, conversation.agentId()).filter(AgentInfo::notificationsAllowed).isEmpty()) {
            throw new Refusal(UNKNOWN_TOOL, "This agent may not notify people: whoever edits it can allow it.");
        }
        String message = text(arguments, "message", MAX_MESSAGE, false);
        if (message == null) {
            throw new Refusal(INVALID_REQUEST, "Give message: what to tell them, 1 to " + MAX_MESSAGE
                    + " characters.");
        }
        String title = text(arguments, "title", MAX_TITLE, true);
        boolean toTeam = toTeam(conversation, arguments);
        ScanReport scan = vault.scan(companyId, ((title != null ? title + "\n" : "") + message)
            .getBytes(StandardCharsets.UTF_8));
        if (!scan.clean()) {
            throw new Refusal(null, "Nobody was notified: the text holds a credential, or something that looks like "
                    + "one. Leave it out and call the tool again.");
        }
        Instant now = time.now();
        if (store.countInConversation(companyId, conversation.id(), now.minus(Duration.ofHours(1)))
                >= MAX_PER_CONVERSATION) {
            throw new Refusal(null, "Nobody was notified: this conversation notified people " + MAX_PER_CONVERSATION
                    + " times in the last hour, which is the most. Say it in the conversation instead.");
        }
        Set<UUID> recipients = recipients(conversation, toTeam);
        boolean inside = shadow(conversation);
        Map<UUID, Set<ChannelKind>> channels = inside ? Map.of() : audience.channels(companyId, recipients);
        List<NotificationStore.SentTo> sent = new ArrayList<>();
        for (UUID recipient : recipients) {
            Set<ChannelKind> out = channels.getOrDefault(recipient, Set.of());
            if (!out.isEmpty() && store.countTo(companyId, recipient, now.minus(Duration.ofDays(1)))
                    >= MAX_PER_PERSON) {
                out = Set.of();
            }
            store.insert(companyId, new NotificationStore.Row(Ids.newId(), conversation.id(),
                    conversation.triggerId(), recipient, run.runId(), requestId, title, message, now), out);
            sent.add(new NotificationStore.SentTo(recipient, List.copyOf(out)));
        }
        Set<ChannelKind> used = EnumSet.noneOf(ChannelKind.class);
        sent.forEach(to -> used.addAll(to.channels()));
        auditLog.record(AuditRecord.company(companyId, AuditAction.NOTIFICATION_SENT,
                Actor.agent(conversation.agentId()))
            .target("conversation", conversation.id())
            .detail("agentId", conversation.agentId().toString())
            .detail("runId", run.runId().toString())
            .detail("principalIds", recipients.stream().map(UUID::toString).toList())
            .detail("channels", used.stream().map(Enum::name).toList())
            .build());
        return answer(conversation, sent);
    }

    // ---- whom ------------------------------------------------------------------------------------------------------

    /** The trigger's team; null for a personal conversation and for a trigger without one. */
    private @Nullable UUID team(ConversationInfo conversation) {
        return conversation.triggerId() == null ? null
                : triggers.trigger(conversation.companyId(), conversation.triggerId())
                    .map(TriggerAudience.TriggerView::teamGroupId)
                    .orElse(null);
    }

    private boolean toTeam(ConversationInfo conversation, JsonNode arguments) {
        JsonNode to = arguments.get("to");
        if (to == null || to.isNull() || "author".equals(to.asString(""))) {
            return false;
        }
        if (!"team".equals(to.asString("")) || !conversation.triggered()) {
            throw new Refusal(INVALID_REQUEST, "to is author or team, in a trigger's conversation only.");
        }
        return true;
    }

    /** The members who are notified, each active: at least one. */
    private Set<UUID> recipients(ConversationInfo conversation, boolean toTeam) {
        UUID companyId = conversation.companyId();
        Set<UUID> recipients = new LinkedHashSet<>();
        if (conversation.personPrincipalId() != null) {
            recipients.add(conversation.personPrincipalId());
        }
        else {
            TriggerAudience.TriggerView trigger = triggers
                .trigger(companyId, Objects.requireNonNull(conversation.triggerId()))
                .orElseThrow(() -> new Refusal(null, "Nobody was notified: the trigger is gone."));
            recipients.add(trigger.authorPrincipalId());
            if (toTeam) {
                if (trigger.teamGroupId() == null) {
                    throw new Refusal(null, "Nobody was notified: the trigger has no team. Notify its author.");
                }
                groups.membersOf(companyId, trigger.teamGroupId())
                    .forEach(userId -> principals.ofMember(companyId, userId)
                        .map(PrincipalInfo::id)
                        .ifPresent(recipients::add));
            }
        }
        recipients.retainAll(audience.active(companyId, recipients));
        if (recipients.isEmpty()) {
            throw new Refusal(null, "Nobody was notified: the person is suspended or left the company.");
        }
        if (recipients.size() > MAX_TEAM) {
            throw new Refusal(null, "Nobody was notified: the team has more than " + MAX_TEAM
                    + " members, the most one call notifies. Notify the author.");
        }
        return recipients;
    }

    private boolean shadow(ConversationInfo conversation) {
        return conversation.shadow() || conversation.triggerId() != null
                && triggers.trigger(conversation.companyId(), conversation.triggerId())
                    .map(TriggerAudience.TriggerView::shadow)
                    .orElse(false);
    }

    // ---- the text --------------------------------------------------------------------------------------------------

    /**
     * A text of the call without control characters but line breaks and tabs, and without the characters that turn a
     * line around or hide in it; null when it is absent or blank.
     */
    private static @Nullable String text(JsonNode arguments, String field, int max, boolean oneLine) {
        JsonNode node = arguments.get(field);
        if (node == null || node.isNull()) {
            return null;
        }
        if (!node.isString()) {
            throw new Refusal(INVALID_REQUEST, field + " is a text.");
        }
        String clean = node.asString()
            .replaceAll("\\r\\n?|[\\u2028\\u2029]", "\n")
            .replaceAll("[\\p{Cntrl}&&[^\\n\\t]]|[\\u202a-\\u202e\\u2066-\\u2069\\ufeff]", "");
        clean = (oneLine ? clean.replaceAll("\\s+", " ") : clean).strip();
        if (clean.codePointCount(0, clean.length()) > max) {
            throw new Refusal(INVALID_REQUEST, field + " has at most " + max + " characters.");
        }
        return clean.isEmpty() ? null : clean;
    }

    /** Whom the notification reached and how, so that the agent does not say more than is true. */
    private String answer(ConversationInfo conversation, List<NotificationStore.SentTo> sent) {
        Map<UUID, String> names = principals.displayNames(conversation.companyId(),
                sent.stream().map(NotificationStore.SentTo::principalId).toList());
        String people = sent.size() > 10 ? sent.size() + " people were notified."
                : sent.stream()
                    .map(to -> names.getOrDefault(to.principalId(), "a member") + " was notified in "
                            + "Tinfirm's inbox" + (to.channels().isEmpty() ? ""
                                    : ", and " + to.channels()
                                        .stream()
                                        .map(channel -> "by " + channel.label())
                                        .collect(Collectors.joining(" and ")))
                            + ".")
                    .collect(Collectors.joining(" "));
        if (shadow(conversation)) {
            return people + " The conversation is in shadow mode, so nothing left Tinfirm.";
        }
        boolean out = sent.stream().anyMatch(to -> !to.channels().isEmpty());
        return people + (out && conversation.securityLevel().above(SecurityLevel.STANDARD)
                ? " Outside Tinfirm they get a link without your text, because the conversation is "
                        + conversation.securityLevel().label() + "."
                : "");
    }

    private static RunnerMessages.RunRequestAck answered(ActiveRun run, UUID requestId, String text, boolean error) {
        return RunnerMessages.RunRequestAck.done(run.runId(), requestId,
                RunnerMessages.ToolResult.text(text, null, error), null);
    }
}
