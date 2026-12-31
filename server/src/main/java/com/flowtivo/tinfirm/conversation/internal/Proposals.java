package com.flowtivo.tinfirm.conversation.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.account.AccountInfo;
import com.flowtivo.tinfirm.account.Accounts;
import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.conversation.BindingInfo;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.ShadowConversations;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.run.RunGitRevocations;
import com.flowtivo.tinfirm.shared.api.model.ConversationObservation;
import com.flowtivo.tinfirm.shared.api.model.ConversationProposal;
import com.flowtivo.tinfirm.shared.api.model.ConversationProposals;
import com.flowtivo.tinfirm.shared.api.model.ProposalMark;
import com.flowtivo.tinfirm.shared.api.model.ProposalMarkRequest;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.directory.UserDisplayNames;
import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.system.FixedTools;
import com.flowtivo.tinfirm.system.Systems;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * A shadow conversation's proposals (ADR-0126; CONVENTIONS §15.34): the writes that the gate held
 * ({@code ConversationBindings.use} answering {@code Hold.SHADOW}), recorded and never carried out.
 * <ul>
 * <li>{@link #record} stores one in the caller's transaction, which locked the conversation, once per source, and
 * audits {@code proposal.recorded} with ids and names only.</li>
 * <li>{@link #list} answers them to whoever sees the conversation, beside what the trigger's poll saw on the subject:
 * people's comments (its {@code EXTERNAL} messages) and the other edges ({@code conversation_observation}).</li>
 * <li>{@link #mark}: whoever acts in the conversation, its trigger's author and team, says whether a proposal matches
 * what people did; Tinfirm compares nothing.</li>
 * </ul>
 * A proposal's content is its conversation's: {@link ProposalStore#deleteOfConversation} goes with a purge of its
 * content and with an erasure.
 */
@Service
class Proposals implements ShadowConversations {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** The reason of the revocation of a running turn's git tokens when its trigger enters shadow mode. */
    static final String SHADOW_MODE = "SHADOW_MODE";

    /** The tool name of a push's proposal, and of its change request's (the code hosts' fixed tool). */
    static final String PUSH = "push";

    private final ProposalStore store;

    private final ConversationStore conversations;

    private final ConversationsImpl callers;

    private final DecisionStore locks;

    private final DecisionPresenter presenter;

    private final BindingStore bindings;

    private final Accounts accounts;

    private final Principals principals;

    private final Systems systems;

    private final UserDisplayNames users;

    private final CompanyAccessGuard companyAccess;

    private final AuditLog auditLog;

    private final TimeSource time;

    private final RunGitRevocations revocations;

    private final ConversationSignals signals;

    /** Looked up when used: the approved calls' runner records its proposals here. */
    private final ObjectProvider<ApprovedCalls> approved;

    Proposals(ProposalStore store, ConversationStore conversations, ConversationsImpl callers, DecisionStore locks,
            DecisionPresenter presenter, BindingStore bindings, Accounts accounts, Principals principals,
            Systems systems, UserDisplayNames users, CompanyAccessGuard companyAccess, AuditLog auditLog,
            TimeSource time, RunGitRevocations revocations, ConversationSignals signals,
            ObjectProvider<ApprovedCalls> approved) {
        this.approved = approved;
        this.revocations = revocations;
        this.signals = signals;
        this.store = store;
        this.conversations = conversations;
        this.callers = callers;
        this.locks = locks;
        this.presenter = presenter;
        this.bindings = bindings;
        this.accounts = accounts;
        this.principals = principals;
        this.systems = systems;
        this.users = users;
        this.companyAccess = companyAccess;
        this.auditLog = auditLog;
        this.time = time;
    }

    /**
     * A write to record.
     *
     * @param agentId   the conversation's agent, the audit's actor
     * @param sourceKey what was held, once per conversation
     * @param tool      the tool as its system names it, or the kind of write
     * @param arguments what would have been sent
     * @param binding   the binding that would have written, with its account and holder; null without one
     */
    record Held(UUID companyId, UUID conversationId, @Nullable UUID runId, UUID agentId, ProposalStore.Origin origin,
            String sourceKey, @Nullable UUID systemId, String tool, @Nullable String target, @Nullable String summary,
            JsonNode arguments, @Nullable BindingInfo binding) {
    }

    /**
     * Records the write as a proposal, in the caller's transaction, which locked the conversation; false when its
     * source was recorded before (a request sent again, a row claimed twice).
     */
    @Transactional(propagation = Propagation.MANDATORY)
    boolean record(Held held) {
        UUID id = Ids.newId();
        BindingInfo binding = held.binding();
        UUID accountId = binding != null ? binding.accountId() : null;
        UUID holder = binding != null ? binding.holderPrincipalId() : null;
        boolean recorded = store.insert(id, new ProposalStore.NewProposal(held.companyId(), held.conversationId(),
                held.runId(), held.origin(), held.sourceKey(), held.systemId(), held.tool(), held.target(),
                held.summary(), held.arguments().isObject() ? held.arguments().toString() : "{}",
                binding != null ? binding.id() : null, accountId, holder), time.now());
        if (!recorded) {
            return false;
        }
        // Held for its trigger's setting alone (it ended before the switch, or its firing raced with it): it is a
        // shadow conversation from this write on, and is listed and read as one.
        store.markHeld(held.companyId(), held.conversationId());
        // The page's list of proposals is read again with the conversation.
        signals.changed(held.conversationId(), ConversationSignals.Part.OUTPUTS);
        // Ids and names only (decision 7): the arguments, the target and a body stay with the conversation.
        auditLog.record(AuditRecord.company(held.companyId(), AuditAction.PROPOSAL_RECORDED,
                Actor.agent(held.agentId()))
            .target(ConversationService.TARGET, held.conversationId())
            .detail("proposalId", id.toString())
            .detail("runId", held.runId() != null ? held.runId().toString() : null)
            .detail("origin", held.origin().name())
            .detail("systemId", held.systemId() != null ? held.systemId().toString() : null)
            .detail("tool", held.tool())
            .detail("accountId", accountId != null ? accountId.toString() : null)
            .detail("holderPrincipalId", holder != null ? holder.toString() : null)
            .build());
        return true;
    }

    // ---- the trigger module's port ---------------------------------------------------------------------------------

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public int enter(UUID companyId, UUID triggerId) {
        int marked = 0;
        // In the order of their ids (CONVENTIONS §10), each under its lock, after its trigger's.
        for (UUID conversationId : store.openLive(companyId, triggerId)) {
            locks.lockConversation(conversationId);
            if (!store.markShadow(companyId, conversationId)) {
                continue;
            }
            marked++;
            // A turn that runs now was assigned a workspace it may push, with a token to push it: its host drops
            // the token (ADR-0116), so that the narrowing reaches the turn under way, not only the next one.
            for (BindingStore.BindingRow binding : bindings.ofConversation(companyId, conversationId)) {
                if (binding.info().bound() && binding.info().accountId() != null) {
                    revocations.ofBinding(companyId, binding.info().id(), SHADOW_MODE,
                            "its trigger entered shadow mode, where nothing is pushed");
                }
            }
            // A call that needs two approvers and has one would wait for a second approver of a write that can no
            // longer run (ADR-0124): it is settled now, as a proposal.
            approved.getObject().enteredShadow(companyId, conversationId);
            signals.changed(conversationId, ConversationSignals.Part.STATUS, ConversationSignals.Part.WORKSPACE);
        }
        return marked;
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean propose(UUID companyId, UUID conversationId, HeldWrite write) {
        locks.lockConversation(conversationId);
        ConversationInfo conversation = conversations.find(companyId, conversationId)
            .map(ConversationStore.ConversationRow::info)
            .orElse(null);
        if (conversation == null) {
            return false;
        }
        ObjectNode arguments = JSON.createObjectNode();
        if (write.body() != null) {
            arguments.put("body", write.body());
        }
        if (write.value() != null) {
            arguments.put("value", write.value());
        }
        if (write.url() != null) {
            arguments.put("url", write.url());
        }
        BindingInfo binding = write.bindingId() != null
                ? bindings.find(companyId, write.bindingId()).map(BindingStore.BindingRow::info).orElse(null) : null;
        return record(new Held(companyId, conversationId, write.runId(), conversation.agentId(),
                ProposalStore.Origin.WRITE_BACK, write.sourceKey(), write.systemId(), write.kind(), write.target(),
                write.summary(), arguments, binding));
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void observed(UUID companyId, UUID conversationId, List<Observation> observations) {
        if (observations.isEmpty()) {
            return;
        }
        // Its caller holds the conversation's lock already (the poll locks the subject's conversations by id); taken
        // here too, so that no caller stores an observation beside a purge of the conversation's content.
        locks.lockConversation(conversationId);
        boolean shadow = conversations.find(companyId, conversationId)
            .map(row -> row.info().shadow())
            .orElse(false);
        if (!shadow) {
            return;
        }
        Instant now = time.now();
        observations.forEach(observation -> store.observe(Ids.newId(), companyId, conversationId, observation, now));
        signals.changed(conversationId, ConversationSignals.Part.OUTPUTS);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Counts counts(UUID companyId, UUID triggerId) {
        return store.counts(companyId, triggerId);
    }

    // ---- pushes and change requests --------------------------------------------------------------------------------

    /**
     * A push that did not happen because its conversation writes nothing (decision 6): its workspace was read-only
     * for the cause {@code SHADOW}, or its host dropped the token when its trigger entered shadow mode. Recorded once
     * per run and repository, in the caller's transaction, which locked the conversation.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    void heldPush(ConversationInfo conversation, UUID runId, UUID repositoryId, UUID systemId, String repositoryName,
            String branch, @Nullable Integer commits, @Nullable String headSha) {
        int count = commits != null ? commits : 0;
        record(new Held(conversation.companyId(), conversation.id(), runId, conversation.agentId(),
                ProposalStore.Origin.PUSH, "PUSH:" + runId + ":" + repositoryId, systemId, PUSH,
                repositoryName + "@" + branch, "Push " + count + (count == 1 ? " commit" : " commits") + " to `"
                        + branch + "` in `" + repositoryName + "`",
                pushArguments(branch, commits, headSha), bindingOn(conversation, systemId)));
    }

    /**
     * The change request a push would have opened, under {@code ALLOW} or after an approval alike: no approval is
     * raised for it (decision 4). Once per run and repository.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    void heldChangeRequest(ConversationInfo conversation, UUID runId, UUID repositoryId, UUID systemId,
            String changeRequestName, String repositoryName, String branch, @Nullable Integer commits,
            @Nullable String headSha) {
        record(new Held(conversation.companyId(), conversation.id(), runId, conversation.agentId(),
                ProposalStore.Origin.CHANGE_REQUEST, "CHANGE_REQUEST:" + runId + ":" + repositoryId, systemId,
                FixedTools.OPEN_CHANGE_REQUEST, repositoryName + "@" + branch, "Open a " + changeRequestName + " of `"
                        + branch + "` in `" + repositoryName + "`",
                pushArguments(branch, commits, headSha), bindingOn(conversation, systemId)));
    }

    /**
     * {@link #heldChangeRequest} for the opener, when the gate held its use: in its transaction in the company's
     * tenant context, which this locks the conversation in.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void heldChangeRequest(UUID companyId, UUID conversationId, UUID runId, UUID repositoryId, UUID systemId,
            String changeRequestName, String repositoryName, String branch) {
        locks.lockConversation(conversationId);
        conversations.find(companyId, conversationId)
            .map(ConversationStore.ConversationRow::info)
            .ifPresent(conversation -> heldChangeRequest(conversation, runId, repositoryId, systemId,
                    changeRequestName, repositoryName, branch, null, null));
    }

    private @Nullable BindingInfo bindingOn(ConversationInfo conversation, UUID systemId) {
        return bindings.ofConversation(conversation.companyId(), conversation.id()).stream()
            .map(BindingStore.BindingRow::info)
            .filter(binding -> binding.systemId().equals(systemId))
            .findFirst()
            .orElse(null);
    }

    // ---- the API ---------------------------------------------------------------------------------------------------

    /** {@code GET /conversations/{id}/proposals}: 404 to whoever does not see the conversation. */
    @Transactional(readOnly = true)
    public ConversationProposals list(UUID companyId, UUID conversationId) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_COMPANY);
        ConversationInfo conversation = visible(access, conversationId);
        List<ProposalStore.Row> rows = conversation.shadow() ? store.ofConversation(conversationId) : List.of();
        List<ProposalStore.Observed> seen = new ArrayList<>();
        if (conversation.shadow()) {
            seen.addAll(store.observations(conversationId));
            seen.addAll(store.comments(conversationId));
            seen.sort(Comparator.comparing(ProposalStore.Observed::changedAt));
        }
        Names names = new Names(companyId, rows);
        return new ConversationProposals(rows.stream().map(row -> view(row, names)).toList(),
                seen.stream()
                    .map(observed -> new ConversationObservation(
                            ConversationObservation.EventEnum.fromValue(observed.event()),
                            observed.changedAt().atOffset(ZoneOffset.UTC))
                        .value(observed.value())
                        .actor(observed.actor()))
                    .toList(),
                marks(access, conversation));
    }

    /** {@code PUT /conversations/{id}/proposals/{proposalId}/mark}: the trigger's author and team (decision 9). */
    @Transactional
    public ConversationProposal mark(UUID companyId, UUID conversationId, UUID proposalId,
            ProposalMarkRequest request) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.WORK);
        UUID userId = CurrentActor.requireUser().id();
        ConversationInfo conversation = visible(access, conversationId);
        if (!marks(access, conversation)) {
            throw ApiException.conflict(ProblemCode.CONVERSATION_BOUND, "Only the trigger's author and its team mark "
                    + "its proposals");
        }
        locks.lockConversation(conversationId);
        ProposalStore.Row row = store.find(conversationId, proposalId)
            .orElseThrow(() -> ApiException.notFound("Proposal not found"));
        ProposalStore.Mark mark = request.getMark() != null ? ProposalStore.Mark.valueOf(request.getMark().getValue())
                : null;
        if (mark != row.mark()) {
            store.mark(proposalId, mark, userId, time.now());
            auditLog.record(AuditRecord.company(companyId, AuditAction.PROPOSAL_MARKED, CurrentActor.actor())
                .target(ConversationService.TARGET, conversationId)
                .detail("proposalId", proposalId.toString())
                .detail("mark", mark != null ? mark.name() : null)
                .detail("previous", row.mark() != null ? row.mark().name() : null)
                .build());
        }
        ProposalStore.Row marked = store.find(conversationId, proposalId).orElseThrow();
        return view(marked, new Names(companyId, List.of(marked)));
    }

    private ConversationInfo visible(CompanyAccess access, UUID conversationId) {
        return conversations.find(access.companyId(), conversationId)
            .map(ConversationStore.ConversationRow::info)
            .filter(found -> callers.current(access).sees(found))
            .orElseThrow(() -> ApiException.notFound("Conversation not found"));
    }

    /** Whether the caller acts in the conversation: its trigger's author or team, active and not a Viewer. */
    private boolean marks(CompanyAccess access, ConversationInfo conversation) {
        DecisionPresenter.Decider decider = presenter.decider(access, CurrentActor.requireUser().id());
        UUID principalId = decider.principalId();
        return conversation.shadow() && principalId != null && (decider.acting().sees(conversation.triggerId())
                || principalId.equals(conversation.authorPrincipalId()));
    }

    /** The names a page of proposals shows, read once. */
    private final class Names {

        private final Map<UUID, String> systemNames = new LinkedHashMap<>();

        private final Map<UUID, String> accountNames = new LinkedHashMap<>();

        private final Map<UUID, String> userNames;

        Names(UUID companyId, List<ProposalStore.Row> rows) {
            Set<UUID> systemIds = new HashSet<>();
            Set<UUID> holders = new HashSet<>();
            Set<UUID> markers = new HashSet<>();
            for (ProposalStore.Row row : rows) {
                if (row.systemId() != null) {
                    systemIds.add(row.systemId());
                }
                if (row.holderPrincipalId() != null) {
                    holders.add(row.holderPrincipalId());
                }
                if (row.markedBy() != null) {
                    markers.add(row.markedBy());
                }
            }
            systems.findAll(companyId, systemIds).forEach((id, system) -> systemNames.put(id, system.name()));
            Map<UUID, String> holderNames = holders.isEmpty() ? Map.of() : principals.displayNames(companyId, holders);
            for (ProposalStore.Row row : rows) {
                UUID accountId = row.accountId();
                if (accountId == null || accountNames.containsKey(accountId)) {
                    continue;
                }
                String holder = row.holderPrincipalId() != null ? holderNames.get(row.holderPrincipalId()) : null;
                String login = accounts.find(companyId, accountId).map(AccountInfo::externalLogin).orElse(null);
                String name = holder != null && login != null ? holder + " (" + login + ")"
                        : holder != null ? holder : login;
                if (name != null) {
                    accountNames.put(accountId, name);
                }
            }
            this.userNames = markers.isEmpty() ? Map.of() : users.displayNames(markers);
        }
    }

    /** What would have been sent, as the API shows it. */
    static Map<String, Object> arguments(ProposalStore.Row row) {
        try {
            return JSON.convertValue(JSON.readTree(row.arguments()), JSON.getTypeFactory()
                .constructMapType(LinkedHashMap.class, String.class, Object.class));
        }
        catch (RuntimeException ex) {
            return Map.of();
        }
    }

    private static ConversationProposal view(ProposalStore.Row row, Names names) {
        return new ConversationProposal(row.id(), ConversationProposal.OriginEnum.fromValue(row.origin().name()),
                row.tool(), arguments(row), row.createdAt().atOffset(ZoneOffset.UTC))
            .runId(row.runId())
            .systemId(row.systemId())
            .systemName(row.systemId() != null ? names.systemNames.get(row.systemId()) : null)
            .target(row.target())
            .summary(row.summary())
            .accountId(row.accountId())
            .accountName(row.accountId() != null ? names.accountNames.get(row.accountId()) : null)
            .mark(row.mark() != null ? ProposalMark.fromValue(row.mark().name()) : null)
            .markedByName(row.markedBy() != null ? names.userNames.get(row.markedBy()) : null)
            .markedAt(ts(row.markedAt()));
    }

    static JsonNode pushArguments(String branch, @Nullable Integer commits, @Nullable String headSha) {
        ObjectNode arguments = JSON.createObjectNode();
        arguments.put("branch", branch);
        if (commits != null) {
            arguments.put("commits", commits);
        }
        if (headSha != null) {
            arguments.put("headSha", headSha);
        }
        return Objects.requireNonNull(arguments);
    }
}
