package com.flowtivo.tinfirm.assistant.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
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
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.Draft;
import com.flowtivo.tinfirm.shared.api.model.DraftKind;
import com.flowtivo.tinfirm.shared.api.model.DraftList;
import com.flowtivo.tinfirm.shared.api.model.DraftSource;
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
 * The drafts of the Setup assistant (ADR-0127, ADR-0130), proposed by its tool in a conversation, of people's AI
 * clients (ADR-0132), proposed over MCP, and of the files people import (ADR-0139): read, applied, discarded and restored by the person they were proposed to only;
 * to every other caller they are {@code 404}. A draft never changes: whoever proposed it withdraws one and proposes
 * another. Applying is the app's: it sends the draft's body through the usual operation, as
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

    private final Principals principals;

    private final CompanyAccessGuard companyAccess;

    private final AuditLog auditLog;

    private final TimeSource time;

    DraftService(DraftStore store, Conversations conversations, Agents agents, Triggers triggers, Systems systems,
            Accounts accounts, Principals principals, CompanyAccessGuard companyAccess, AuditLog auditLog,
            TimeSource time) {
        this.store = store;
        this.conversations = conversations;
        this.agents = agents;
        this.triggers = triggers;
        this.systems = systems;
        this.accounts = accounts;
        this.principals = principals;
        this.companyAccess = companyAccess;
        this.auditLog = auditLog;
        this.time = time;
    }

    // ---- the API, as the person the drafts were proposed to --------------------------------------------------------

    /**
     * The caller's drafts, from the Setup assistant and from their AI clients (ADR-0132), oldest first; none for a
     * caller without a principal in the company.
     */
    @Transactional(readOnly = true)
    public DraftList listOwn(UUID companyId) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        List<DraftStore.Row> rows = principals.ofMember(companyId, CurrentActor.requireUser().id())
            .map(caller -> store.ofPrincipal(companyId, caller.id()))
            .orElse(List.of());
        Map<UUID, Optional<ConversationInfo>> known = new HashMap<>();
        List<Draft> drafts = new ArrayList<>();
        for (DraftStore.Row row : rows) {
            if (row.conversationId() == null) {
                drafts.add(view(row, null));
                continue;
            }
            known.computeIfAbsent(row.conversationId(), id -> ownConversation(access, id))
                .ifPresent(conversation -> drafts.add(view(row, conversation.title())));
        }
        return new DraftList(drafts);
    }

    @Transactional(readOnly = true)
    public DraftList list(UUID companyId, UUID conversationId) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        ConversationInfo conversation = requirePerson(access, conversationId);
        return new DraftList(store.ofConversation(companyId, conversation.id())
            .stream()
            .map(row -> view(row, conversation.title()))
            .toList());
    }

    @Transactional(readOnly = true)
    public Draft get(UUID companyId, UUID draftId) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        DraftStore.Row row = store.find(companyId, draftId).orElseThrow(DraftService::notFound);
        return view(row, requireOwn(access, row));
    }

    @Transactional
    public Draft applied(UUID companyId, UUID draftId, UUID objectId) {
        Own own = requireOwnLocked(companyId, draftId);
        DraftStore.Row row = own.row();
        if (row.state() == DraftStore.State.APPLIED && objectId.equals(row.objectId())) {
            return view(row, own.conversationTitle());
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
        return view(store.find(companyId, draftId).orElseThrow(), own.conversationTitle());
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
            case AGENT_CHANGE, AGENT_SYSTEMS, AGENT_HOSTS, TRIGGER_CHANGE, AGENT_DEFINITION -> false;
        };
        if (!made) {
            throw ApiException.invalid("objectId names no " + switch (row.kind()) {
                case AGENT -> "agent you own";
                case TRIGGER -> "trigger you author";
                case PERSONAL_SERVER -> "personal MCP server of yours";
                case CONNECT_ACCOUNT -> "account of yours on the draft's system";
                case AGENT_CHANGE, AGENT_SYSTEMS, AGENT_HOSTS, TRIGGER_CHANGE, AGENT_DEFINITION ->
                    "object the draft changes";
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
        Own own = requireOwnLocked(companyId, draftId);
        DraftStore.Row row = own.row();
        if (row.state() == DraftStore.State.DISCARDED) {
            return view(row, own.conversationTitle());
        }
        if (row.state() != DraftStore.State.PROPOSED) {
            throw notOpen(row);
        }
        store.decide(companyId, draftId, DraftStore.State.DISCARDED, null, time.now(),
                CurrentActor.requireUser().id());
        auditLog.record(audit(AuditAction.DRAFT_DISCARDED, CurrentActor.actor(), row).detail("by", "PERSON").build());
        return view(store.find(companyId, draftId).orElseThrow(), own.conversationTitle());
    }

    /**
     * Undoes the person's own discard: the draft is proposed again, as it was. What the Setup assistant or an AI client
     * withdrew stays withdrawn: {@code 409 DRAFT_NOT_OPEN}, as for an applied draft. It is not held to the most drafts
     * that may wait: that limits what a drafter adds, and a person takes back their own discard whatever came since.
     */
    @Transactional
    public Draft restore(UUID companyId, UUID draftId) {
        Own own = requireOwnLocked(companyId, draftId);
        DraftStore.Row row = own.row();
        if (row.state() == DraftStore.State.PROPOSED) {
            return view(row, own.conversationTitle());
        }
        if (row.state() != DraftStore.State.DISCARDED
                || !CurrentActor.requireUser().id().equals(row.decidedBy())) {
            throw notOpen(row);
        }
        store.reopen(companyId, draftId);
        auditLog.record(audit(AuditAction.DRAFT_RESTORED, CurrentActor.actor(), row).build());
        return view(store.find(companyId, draftId).orElseThrow(), own.conversationTitle());
    }

    // ---- the person's AI clients, as the person (ADR-0132) ---------------------------------------------------------

    /**
     * Stores what an AI client of the caller's proposes, in the caller's transaction, after its check ({@code
     * DraftChecks}, through {@code check}); a waiting draft of the same change is answered instead of a second one, so
     * a client that calls again proposes nothing twice. Audited as {@code draft.created}, with the client's name.
     *
     * @throws Full when the person's AI clients have the most drafts waiting already
     */
    @Transactional
    public Proposed proposeAsClient(UUID companyId, UUID principalId, String clientName, Proposal proposal) {
        return proposeOwn(companyId, principalId, clientName, null, proposal);
    }

    /**
     * Stores what the caller's import of a file proposes (ADR-0139), as {@link #proposeAsClient} does; the most drafts
     * that may wait are counted together. Audited as {@code draft.created}, with the file's name.
     *
     * @throws Full when the person has the most drafts waiting already
     */
    @Transactional
    public Proposed proposeImport(UUID companyId, UUID principalId, String fileName, Proposal proposal) {
        return proposeOwn(companyId, principalId, null, fileName, proposal);
    }

    private Proposed proposeOwn(UUID companyId, UUID principalId, @Nullable String clientName,
            @Nullable String fileName, Proposal proposal) {
        store.lockProposals(principalId);
        Optional<DraftStore.Row> same = store.same(companyId, principalId, fileName != null, proposal.kind(),
                proposal.targetId(), proposal.body(), proposal.dependsOn());
        if (same.isPresent()) {
            return new Proposed(same.get(), false);
        }
        if (store.proposedByClientsAndImports(companyId, principalId) >= DraftStore.MAX_PER_PERSON) {
            throw new Full();
        }
        DraftStore.Row row = new DraftStore.Row(Ids.newId(), companyId, null, principalId, null, null,
                proposal.kind(), proposal.title(), proposal.note(), proposal.body(), proposal.dependsOn(),
                DraftStore.State.PROPOSED, null, time.now(), null, null, proposal.targetId(),
                proposal.targetVersion(), clientName, fileName);
        store.insert(row);
        auditLog.record(created(CurrentActor.actor(), row));
        return new Proposed(row, true);
    }

    /** The drafts the person's AI clients proposed, oldest first, in the caller's transaction. */
    List<DraftStore.Row> ofClients(UUID companyId, UUID principalId) {
        return store.ofPrincipal(companyId, principalId).stream().filter(DraftStore.Row::ofClient).toList();
    }

    /** A draft that an AI client of the person's proposed, in the caller's transaction. */
    Optional<DraftStore.Row> ofClient(UUID companyId, UUID principalId, UUID draftId) {
        return store.find(companyId, draftId)
            .filter(row -> row.ofClient() && row.principalId().equals(principalId));
    }

    /**
     * An AI client withdraws a proposed draft that one of the person's AI clients proposed. Audited as
     * {@code draft.discarded} by {@code CLIENT}.
     */
    @Transactional
    public DraftStore.Row withdrawAsClient(UUID companyId, UUID principalId, UUID draftId) {
        DraftStore.Row row = store.lock(companyId, draftId)
            .filter(found -> found.ofClient() && found.principalId().equals(principalId))
            .orElseThrow(DraftService::notFound);
        if (row.state() == DraftStore.State.DISCARDED) {
            return row;
        }
        if (row.state() != DraftStore.State.PROPOSED) {
            throw notOpen(row);
        }
        store.decide(companyId, draftId, DraftStore.State.DISCARDED, null, time.now(), null);
        auditLog.record(audit(AuditAction.DRAFT_DISCARDED, CurrentActor.actor(), row).detail("by", "CLIENT").build());
        return store.find(companyId, draftId).orElseThrow();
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
                proposal.targetId(), proposal.targetVersion(), null, null);
        if (!store.insert(row)) {
            return new Proposed(store.ofRequest(runId, requestId).orElseThrow(), false);
        }
        auditLog.record(created(Actor.agent(conversation.agentId()), row));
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
            .filter(row -> conversation.id().equals(row.conversationId()));
    }

    /**
     * The assistant withdraws a proposed draft of the conversation: answers the draft as it is now, or empty for none.
     * Audited as {@code draft.discarded} by {@code ASSISTANT}.
     */
    @Transactional
    public Optional<DraftStore.Row> withdraw(ConversationInfo conversation, UUID draftId) {
        Optional<DraftStore.Row> found = store.lock(conversation.companyId(), draftId)
            .filter(row -> conversation.id().equals(row.conversationId()));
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

    /** The caller's draft, locked, with its conversation's title when the Setup assistant proposed it. */
    private record Own(DraftStore.Row row, @Nullable String conversationTitle) {
    }

    private Own requireOwnLocked(UUID companyId, UUID draftId) {
        // The company's access first: the transaction reads the company's rows from then on.
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        DraftStore.Row row = store.find(companyId, draftId).orElseThrow(DraftService::notFound);
        String title = requireOwn(access, row);
        return new Own(store.lock(companyId, draftId).orElseThrow(DraftService::notFound), title);
    }

    /**
     * The caller is whom the draft was proposed to: the person of its conversation with the Setup assistant, whose
     * title it answers, or the person whose AI client proposed it (null); else 404.
     */
    private @Nullable String requireOwn(CompanyAccess access, DraftStore.Row row) {
        if (row.conversationId() != null) {
            return requirePerson(access, row.conversationId()).title();
        }
        boolean own = principals.ofMember(access.companyId(), CurrentActor.requireUser().id())
            .filter(caller -> caller.id().equals(row.principalId()))
            .isPresent();
        if (!own) {
            throw notFound();
        }
        return null;
    }

    /** The conversation, when the caller is its person and its agent is the Setup assistant; else 404. */
    private ConversationInfo requirePerson(CompanyAccess access, UUID conversationId) {
        return ownConversation(access, conversationId)
            .orElseThrow(() -> ApiException.notFound("Conversation not found"));
    }

    private Optional<ConversationInfo> ownConversation(CompanyAccess access, UUID conversationId) {
        UUID companyId = access.companyId();
        UUID userId = CurrentActor.requireUser().id();
        return conversations.find(companyId, conversationId)
            .filter(found -> conversations.isPerson(access, userId, found))
            .filter(found -> agents.find(companyId, found.agentId())
                .map(AgentInfo::builtinKey)
                .filter(BuiltInAgents.SETUP::equals)
                .isPresent());
    }

    /** {@code draft.created}, never with the draft's title, note or body. */
    private static AuditRecord created(Actor actor, DraftStore.Row row) {
        AuditRecord.Builder created = audit(AuditAction.DRAFT_CREATED, actor, row)
            .detail("operation", row.kind().operation());
        if (row.targetId() != null) {
            created.detail("targetId", row.targetId().toString());
        }
        return created.build();
    }

    private static AuditRecord.Builder audit(AuditAction action, Actor actor, DraftStore.Row row) {
        AuditRecord.Builder record = AuditRecord.company(row.companyId(), action, actor)
            .target(TARGET, row.id())
            .detail("kind", row.kind().name());
        if (row.conversationId() != null) {
            record.detail("conversationId", row.conversationId().toString());
        }
        if (row.clientName() != null) {
            record.detail("clientName", row.clientName());
        }
        if (row.fileName() != null) {
            record.detail("fileName", row.fileName());
        }
        return record;
    }

    static DraftSource source(DraftStore.Row row) {
        if (row.imported()) {
            return DraftSource.IMPORT;
        }
        return row.ofClient() ? DraftSource.CLIENT : DraftSource.ASSISTANT;
    }

    static Draft view(DraftStore.Row row, @Nullable String conversationTitle) {
        @SuppressWarnings("unchecked")
        Map<String, Object> body = JSON.readValue(row.body(), LinkedHashMap.class);
        return new Draft(row.id(), source(row),
                DraftKind.valueOf(row.kind().name()), row.kind().operation(), row.title(), body,
                new ArrayList<>(row.dependsOn()), DraftState.valueOf(row.state().name()),
                row.createdAt().atOffset(ZoneOffset.UTC))
            .conversationId(row.conversationId())
            .conversationTitle(conversationTitle)
            .clientName(row.clientName())
            .fileName(row.fileName())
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
