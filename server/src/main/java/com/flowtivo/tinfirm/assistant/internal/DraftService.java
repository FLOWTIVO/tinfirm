package com.flowtivo.tinfirm.assistant.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.account.Accounts;
import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.agent.BuiltInAgents;
import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.Draft;
import com.flowtivo.tinfirm.shared.api.model.DraftKind;
import com.flowtivo.tinfirm.shared.api.model.DraftList;
import com.flowtivo.tinfirm.shared.api.model.DraftState;
import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.system.Systems;
import com.flowtivo.tinfirm.trigger.Triggers;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The Setup assistant's drafts (ADR-0127, ADR-0130): proposed by its tool in a conversation, read, applied and discarded
 * by the conversation's person only, whom every other caller is {@code 404} to. A draft never changes: the assistant
 * discards one and proposes another. Applying is the app's: it sends the draft's body through the usual operation, as
 * the person, then records here the object it made, or for a change the object it changed ({@code draft.applied});
 * this module writes no agent, trigger, system or account.
 */
@Service
class DraftService {

    static final String TARGET = "setup_draft";

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final DraftStore store;

    private final Conversations conversations;

    private final Agents agents;

    private final Triggers triggers;

    private final Systems systems;

    private final Accounts accounts;

    private final CompanyAccessGuard companyAccess;

    private final AuditLog auditLog;

    private final TimeSource time;

    DraftService(DraftStore store, Conversations conversations, Agents agents, Triggers triggers, Systems systems,
            Accounts accounts, CompanyAccessGuard companyAccess, AuditLog auditLog, TimeSource time) {
        this.store = store;
        this.conversations = conversations;
        this.agents = agents;
        this.triggers = triggers;
        this.systems = systems;
        this.accounts = accounts;
        this.companyAccess = companyAccess;
        this.auditLog = auditLog;
        this.time = time;
    }

    // ---- the API, as the conversation's person ---------------------------------------------------------------------

    @Transactional(readOnly = true)
    public DraftList list(UUID companyId, UUID conversationId) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        ConversationInfo conversation = requirePerson(access, conversationId);
        return new DraftList(store.ofConversation(companyId, conversation.id()).stream().map(DraftService::view)
            .toList());
    }

    @Transactional(readOnly = true)
    public Draft get(UUID companyId, UUID draftId) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        DraftStore.Row row = store.find(companyId, draftId).orElseThrow(DraftService::notFound);
        requirePerson(access, row.conversationId());
        return view(row);
    }

    @Transactional
    public Draft applied(UUID companyId, UUID draftId, UUID objectId) {
        DraftStore.Row row = requireOwnLocked(companyId, draftId);
        if (row.state() == DraftStore.State.APPLIED && objectId.equals(row.objectId())) {
            return view(row);
        }
        if (row.state() != DraftStore.State.PROPOSED) {
            throw notOpen(row);
        }
        requireMade(row, objectId);
        store.decide(companyId, draftId, DraftStore.State.APPLIED, objectId, time.now(),
                CurrentActor.requireUser().id());
        auditLog.record(audit(AuditAction.DRAFT_APPLIED, CurrentActor.actor(), row)
            .detail("objectId", objectId.toString())
            .build());
        return view(store.find(companyId, draftId).orElseThrow());
    }

    /**
     * The object recorded as the draft's is of the draft's kind, live and the person's own: an agent they own, a
     * trigger they author, a personal server of theirs, their account on the draft's system. Else {@code 400}: a
     * person records only what their own request made, and a trigger drafted on this draft's agent then names that. A
     * change (ADR-0130) is recorded on its own target only, while that agent or trigger is not deleted: the mark decides
     * nothing, and its audit names what the draft named when it was checked.
     */
    private void requireMade(DraftStore.Row row, UUID objectId) {
        UUID companyId = row.companyId();
        UUID person = row.principalId();
        if (row.kind().changes()) {
            // A change made nothing: it is recorded on what it changed, which must still be there.
            boolean live = objectId.equals(row.targetId()) && (row.kind().changesAgent()
                    ? agents.find(companyId, objectId).filter(agent -> agent.deletedAt() == null).isPresent()
                    : triggers.find(companyId, objectId).filter(trigger -> trigger.deletedAt() == null).isPresent());
            if (!live) {
                throw ApiException.invalid("objectId is not the " + (row.kind().changesAgent() ? "agent" : "trigger")
                        + " the draft changes, or it was deleted: record the draft's own targetId", "objectId");
            }
            return;
        }
        boolean made = switch (row.kind()) {
            case AGENT -> agents.find(companyId, objectId)
                .filter(agent -> agent.deletedAt() == null && person.equals(agent.ownerPrincipalId()))
                .isPresent();
            case TRIGGER -> triggers.find(companyId, objectId)
                .filter(trigger -> trigger.deletedAt() == null && person.equals(trigger.authorPrincipalId()))
                .isPresent();
            case PERSONAL_SERVER -> systems.find(companyId, objectId)
                .filter(system -> person.equals(system.ownerPrincipalId()))
                .isPresent();
            case CONNECT_ACCOUNT -> accounts.find(companyId, objectId)
                .filter(account -> person.equals(account.principalId())
                        && account.systemId().toString().equals(systemIdOf(row)))
                .isPresent();
            case AGENT_CHANGE, AGENT_SYSTEMS, AGENT_HOSTS, TRIGGER_CHANGE -> false;
        };
        if (!made) {
            throw ApiException.invalid("objectId names no " + switch (row.kind()) {
                case AGENT -> "agent you own";
                case TRIGGER -> "trigger you author";
                case PERSONAL_SERVER -> "personal MCP server of yours";
                case CONNECT_ACCOUNT -> "account of yours on the draft's system";
                case AGENT_CHANGE, AGENT_SYSTEMS, AGENT_HOSTS, TRIGGER_CHANGE -> "object the draft changes";
            } + ": record the object your own request made for this draft", "objectId");
        }
    }

    /** A {@code CONNECT_ACCOUNT} draft's {@code systemId}, which its check made a string. */
    private static @Nullable String systemIdOf(DraftStore.Row row) {
        JsonNode systemId = JSON.readTree(row.body()).get("systemId");
        return systemId == null || !systemId.isString() ? null : systemId.asString();
    }

    @Transactional
    public Draft discard(UUID companyId, UUID draftId) {
        DraftStore.Row row = requireOwnLocked(companyId, draftId);
        if (row.state() == DraftStore.State.DISCARDED) {
            return view(row);
        }
        if (row.state() != DraftStore.State.PROPOSED) {
            throw notOpen(row);
        }
        store.decide(companyId, draftId, DraftStore.State.DISCARDED, null, time.now(),
                CurrentActor.requireUser().id());
        auditLog.record(audit(AuditAction.DRAFT_DISCARDED, CurrentActor.actor(), row).detail("by", "PERSON").build());
        return view(store.find(companyId, draftId).orElseThrow());
    }

    // ---- the assistant's tools, as the person --------------------------------------------------------------------

    /**
     * What a proposal stores: for a change, its target and the agent's version it was drafted against (ADR-0130).
     */
    record Proposal(DraftStore.Kind kind, String title, @Nullable String note, String body, List<UUID> dependsOn,
            @Nullable UUID targetId, @Nullable Integer targetVersion) {

        /** A draft that creates. */
        Proposal(DraftStore.Kind kind, String title, @Nullable String note, String body, List<UUID> dependsOn) {
            this(kind, title, note, body, dependsOn, null, null);
        }
    }

    /** What a proposal answered: the draft, and whether this request stored it (false: it was sent again). */
    record Proposed(DraftStore.Row draft, boolean stored) {
    }

    /** The conversation holds {@value DraftStore#MAX_PER_CONVERSATION} proposed drafts: it takes no more. */
    static final class Full extends RuntimeException {

        Full() {
            super(null, null, false, false);
        }
    }

    /**
     * Stores the proposal of the run's request, in a transaction as the conversation's person; a request sent again
     * answers the draft its first one stored. Audited as {@code draft.created}, never with its title, note or body.
     *
     * @throws Full when the conversation holds the most proposed drafts already
     */
    @Transactional
    public Proposed propose(ConversationInfo conversation, UUID runId, UUID requestId, Proposal proposal) {
        Optional<DraftStore.Row> known = store.ofRequest(runId, requestId);
        if (known.isPresent()) {
            return new Proposed(known.get(), false);
        }
        // One proposal of the conversation at a time counts and inserts, so that calls in parallel never pass the cap.
        store.lockProposals(conversation.id());
        if (store.proposed(conversation.companyId(), conversation.id()) >= DraftStore.MAX_PER_CONVERSATION) {
            throw new Full();
        }
        DraftStore.Row row = new DraftStore.Row(Ids.newId(), conversation.companyId(), conversation.id(),
                conversation.actingPrincipalId(), runId, requestId, proposal.kind(), proposal.title(), proposal.note(),
                proposal.body(), proposal.dependsOn(), DraftStore.State.PROPOSED, null, time.now(), null, null,
                proposal.targetId(), proposal.targetVersion());
        if (!store.insert(row)) {
            return new Proposed(store.ofRequest(runId, requestId).orElseThrow(), false);
        }
        AuditRecord.Builder created = audit(AuditAction.DRAFT_CREATED, Actor.agent(conversation.agentId()), row)
            .detail("operation", row.kind().operation());
        if (row.targetId() != null) {
            created.detail("targetId", row.targetId().toString());
        }
        auditLog.record(created.build());
        return new Proposed(row, true);
    }

    /** The conversation's drafts, in the caller's transaction. */
    List<DraftStore.Row> drafts(UUID companyId, UUID conversationId) {
        return store.ofConversation(companyId, conversationId);
    }

    /** How many of the conversation's drafts are proposed, in the caller's transaction. */
    int proposed(UUID companyId, UUID conversationId) {
        return store.proposed(companyId, conversationId);
    }

    /** A draft of the conversation, in the caller's transaction. */
    Optional<DraftStore.Row> draftOf(ConversationInfo conversation, UUID draftId) {
        return store.find(conversation.companyId(), draftId)
            .filter(row -> row.conversationId().equals(conversation.id()));
    }

    /**
     * The assistant withdraws a proposed draft of the conversation: answers the draft as it is now, or empty for none.
     * Audited as {@code draft.discarded} by {@code ASSISTANT}.
     */
    @Transactional
    public Optional<DraftStore.Row> withdraw(ConversationInfo conversation, UUID draftId) {
        Optional<DraftStore.Row> found = store.lock(conversation.companyId(), draftId)
            .filter(row -> row.conversationId().equals(conversation.id()));
        if (found.isEmpty() || found.get().state() != DraftStore.State.PROPOSED) {
            return found;
        }
        store.decide(conversation.companyId(), draftId, DraftStore.State.DISCARDED, null, time.now(), null);
        auditLog.record(audit(AuditAction.DRAFT_DISCARDED, Actor.agent(conversation.agentId()), found.get())
            .detail("by", "ASSISTANT")
            .build());
        return store.find(conversation.companyId(), draftId);
    }

    // ---- helpers ---------------------------------------------------------------------------------------------------

    private DraftStore.Row requireOwnLocked(UUID companyId, UUID draftId) {
        // The company's access first: the transaction reads the company's rows from then on.
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        DraftStore.Row row = store.find(companyId, draftId).orElseThrow(DraftService::notFound);
        requirePerson(access, row.conversationId());
        return store.lock(companyId, draftId).orElseThrow(DraftService::notFound);
    }

    /** The conversation, when the caller is its person and its agent is the Setup assistant; else 404. */
    private ConversationInfo requirePerson(CompanyAccess access, UUID conversationId) {
        UUID companyId = access.companyId();
        UUID userId = CurrentActor.requireUser().id();
        ConversationInfo conversation = conversations.find(companyId, conversationId)
            .filter(found -> conversations.isPerson(access, userId, found))
            .orElseThrow(() -> ApiException.notFound("Conversation not found"));
        boolean assistant = agents.find(companyId, conversation.agentId())
            .map(AgentInfo::builtinKey)
            .filter(BuiltInAgents.SETUP::equals)
            .isPresent();
        if (!assistant) {
            throw ApiException.notFound("Conversation not found");
        }
        return conversation;
    }

    private static AuditRecord.Builder audit(AuditAction action, Actor actor, DraftStore.Row row) {
        return AuditRecord.company(row.companyId(), action, actor)
            .target(TARGET, row.id())
            .detail("conversationId", row.conversationId().toString())
            .detail("kind", row.kind().name());
    }

    static Draft view(DraftStore.Row row) {
        @SuppressWarnings("unchecked")
        Map<String, Object> body = JSON.readValue(row.body(), LinkedHashMap.class);
        return new Draft(row.id(), row.conversationId(), DraftKind.valueOf(row.kind().name()),
                row.kind().operation(), row.title(), body, new ArrayList<>(row.dependsOn()),
                DraftState.valueOf(row.state().name()), row.createdAt().atOffset(ZoneOffset.UTC))
            .note(row.note())
            .objectId(row.objectId())
            .targetId(row.targetId())
            .targetVersion(row.targetVersion())
            .decidedAt(ts(row.decidedAt()));
    }

    private static ApiException notFound() {
        return ApiException.notFound("Draft not found");
    }

    private static ApiException notOpen(DraftStore.Row row) {
        return ApiException.conflict(ProblemCode.DRAFT_NOT_OPEN, "The draft was "
                + (row.state() == DraftStore.State.APPLIED ? "applied" : "discarded") + " already");
    }
}
