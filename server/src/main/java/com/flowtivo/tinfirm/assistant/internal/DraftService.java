package com.flowtivo.tinfirm.assistant.internal;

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

import tools.jackson.databind.json.JsonMapper;

/**
 * The Setup assistant's drafts (ADR-0127): proposed by its tool in a conversation, read, applied and discarded by the
 * conversation's person only, whom every other caller is {@code 404} to. A draft never changes: the assistant
 * discards one and proposes another. Applying is the app's: it sends the draft's body through the usual operation, as
 * the person, then records here the object it made ({@code draft.applied}); this module writes no agent, trigger,
 * system or account.
 */
@Service
class DraftService {

    static final String TARGET = "setup_draft";

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final DraftStore store;

    private final Conversations conversations;

    private final Agents agents;

    private final CompanyAccessGuard companyAccess;

    private final AuditLog auditLog;

    private final TimeSource time;

    DraftService(DraftStore store, Conversations conversations, Agents agents, CompanyAccessGuard companyAccess,
            AuditLog auditLog, TimeSource time) {
        this.store = store;
        this.conversations = conversations;
        this.agents = agents;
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
        store.decide(companyId, draftId, DraftStore.State.APPLIED, objectId, time.now(),
                CurrentActor.requireUser().id());
        auditLog.record(audit(AuditAction.DRAFT_APPLIED, CurrentActor.actor(), row)
            .detail("objectId", objectId.toString())
            .build());
        return view(store.find(companyId, draftId).orElseThrow());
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

    /** What a proposal stores. */
    record Proposal(DraftStore.Kind kind, String title, @Nullable String note, String body, List<UUID> dependsOn) {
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
                proposal.body(), proposal.dependsOn(), DraftStore.State.PROPOSED, null, time.now(), null, null);
        if (!store.insert(row)) {
            return new Proposed(store.ofRequest(runId, requestId).orElseThrow(), false);
        }
        auditLog.record(audit(AuditAction.DRAFT_CREATED, Actor.agent(conversation.agentId()), row)
            .detail("operation", row.kind().operation())
            .build());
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
            .decidedAt(row.decidedAt() != null ? row.decidedAt().atOffset(ZoneOffset.UTC) : null);
    }

    private static ApiException notFound() {
        return ApiException.notFound("Draft not found");
    }

    private static ApiException notOpen(DraftStore.Row row) {
        return ApiException.conflict(ProblemCode.DRAFT_NOT_OPEN, "The draft was "
                + (row.state() == DraftStore.State.APPLIED ? "applied" : "discarded") + " already");
    }
}
