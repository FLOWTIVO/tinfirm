package com.flowtivo.tinfirm.assistant.internal;

import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.assistant.ClientDrafts;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.Draft;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.Systems;
import com.flowtivo.tinfirm.trigger.TriggerInfo;
import com.flowtivo.tinfirm.trigger.Triggers;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** {@link ClientDrafts} over the drafts' service and the checks the Setup assistant's proposals pass. */
@Component
class ClientDraftsImpl implements ClientDrafts {

    private static final int MAX_NOTE = 2000;

    private static final int MAX_NAME = 200;

    private final DraftService drafts;

    private final DraftChecks checks;

    private final CompanyAccessGuard companyAccess;

    private final Principals principals;

    private final Agents agents;

    private final Triggers triggers;

    private final Systems systems;

    ClientDraftsImpl(DraftService drafts, DraftChecks checks, CompanyAccessGuard companyAccess,
            Principals principals, Agents agents, Triggers triggers, Systems systems) {
        this.drafts = drafts;
        this.checks = checks;
        this.companyAccess = companyAccess;
        this.principals = principals;
        this.agents = agents;
        this.triggers = triggers;
        this.systems = systems;
    }

    @Override
    @Transactional
    public Proposed propose(UUID companyId, String clientName, Change change) {
        companyAccess.require(companyId, CompanyPermission.WORK);
        UUID person = caller(companyId);
        DraftStore.Kind kind = DraftStore.Kind.valueOf(change.kind().name());
        String note = change.note() == null || change.note().isBlank() ? null : change.note().strip();
        if (note != null && note.length() > MAX_NOTE) {
            throw ApiException.invalid("note has at most " + MAX_NOTE + " characters", "note");
        }
        if (kind == DraftStore.Kind.TRIGGER) {
            // The caller pays for their own trigger, and one of an agent not made yet has no accounts to name: the app
            // offers them when the person reviews it.
            if (!change.body().hasNonNull("payerPrincipalId")) {
                change.body().put("payerPrincipalId", person.toString());
            }
            if (!change.body().hasNonNull("accounts")) {
                change.body().putArray("accounts");
            }
        }
        DraftChecks.Checked checked;
        try {
            checked = checks.check(companyId, DraftChecks.Drafter.CLIENT, kind, change.targetId(), "", note,
                    change.body(), change.dependsOn(), id -> drafts.ofClient(companyId, person, id));
        }
        catch (DraftChecks.Refused refused) {
            throw ApiException.validation(refused.getMessage() + " Nothing was proposed.");
        }
        DraftService.Proposed proposed;
        try {
            proposed = drafts.proposeAsClient(companyId, person, clientName(clientName),
                    new DraftService.Proposal(kind, title(companyId, kind, change.targetId(), change.body()), note,
                            checked.body(), checked.dependsOn(), change.targetId(), checked.targetVersion()));
        }
        catch (DraftService.Full full) {
            throw ApiException.conflict(ProblemCode.TOO_MANY_DRAFTS, DraftStore.MAX_PER_PERSON + " drafts of your AI "
                    + "clients wait already: apply or discard some in Tinfirm first");
        }
        return new Proposed(DraftService.view(proposed.draft(), null), proposed.stored());
    }

    @Override
    @Transactional(readOnly = true)
    public List<Draft> list(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        return drafts.ofClients(companyId, caller(companyId))
            .stream()
            .map(row -> DraftService.view(row, null))
            .toList();
    }

    @Override
    @Transactional
    public Draft withdraw(UUID companyId, UUID draftId) {
        companyAccess.require(companyId, CompanyPermission.WORK);
        return DraftService.view(drafts.withdrawAsClient(companyId, caller(companyId), draftId), null);
    }

    private UUID caller(UUID companyId) {
        return principals.ofMember(companyId, CurrentActor.requireUser().id())
            .map(PrincipalInfo::id)
            .orElseThrow(() -> ApiException.notFound("Company not found"));
    }

    /**
     * The draft's title, never the client's words: the name of the agent, trigger or server it makes, of the agent or
     * trigger it changes, or of the system to connect. Read after the check, so what it names is there and seen.
     */
    private String title(UUID companyId, DraftStore.Kind kind, @Nullable UUID targetId, ObjectNode body) {
        String name = switch (kind) {
            case AGENT, TRIGGER, PERSONAL_SERVER -> text(body, "name");
            case CONNECT_ACCOUNT -> systems.find(companyId, UUID.fromString(body.get("systemId").asString()))
                .map(SystemInfo::name)
                .orElse(null);
            case AGENT_CHANGE, AGENT_SYSTEMS, AGENT_HOSTS, AGENT_DEFINITION -> agents.find(companyId, targetId)
                .map(AgentInfo::name)
                .orElse(null);
            case TRIGGER_CHANGE -> triggers.find(companyId, targetId).map(TriggerInfo::name).orElse(null);
        };
        return name == null || name.isBlank() ? kind.name() : cut(name.strip());
    }

    private static @Nullable String text(ObjectNode body, String field) {
        JsonNode value = body.get(field);
        return value != null && value.isString() ? value.asString() : null;
    }

    /** The client's name on one line, as the column holds it. */
    private static String clientName(String name) {
        String line = name.replaceAll("[\\p{Cntrl}\\p{Cf}]+", " ").strip();
        return line.isEmpty() ? "AI client" : cut(line);
    }

    private static String cut(String text) {
        if (text.length() <= MAX_NAME) {
            return text;
        }
        int end = Character.isHighSurrogate(text.charAt(MAX_NAME - 1)) ? MAX_NAME - 1 : MAX_NAME;
        return text.substring(0, end);
    }
}
