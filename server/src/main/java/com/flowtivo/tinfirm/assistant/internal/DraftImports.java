package com.flowtivo.tinfirm.assistant.internal;

import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.flowtivo.tinfirm.agent.AgentImports;
import com.flowtivo.tinfirm.agent.AgentReads;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.Agent;
import com.flowtivo.tinfirm.shared.api.model.AgentImportRequest;
import com.flowtivo.tinfirm.shared.api.model.Draft;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.text.Texts;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;

import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * The import of an agent's file (ADR-0139): what the file says, found in this company ({@link AgentImports}), stored as
 * a draft of the caller's own after the checks that every draft passes ({@link DraftChecks}). A file can widen what an
 * agent may do, so an import makes and changes nothing: the person reads the draft where they review any other, and
 * applies it there.
 */
@Service
class DraftImports {

    private static final int MAX_NAME = 200;

    private static final int MAX_NOTE = 2000;

    /** The name of a text that came from no file. */
    private static final String PASTED = "Pasted text";

    private final AgentImports files;

    private final AgentReads agents;

    private final DraftChecks checks;

    private final DraftService drafts;

    private final CompanyAccessGuard companyAccess;

    private final Principals principals;

    /** Leaves out what the file says nothing of, so that the draft holds only what it sets. */
    private final JsonMapper json;

    DraftImports(AgentImports files, AgentReads agents, DraftChecks checks, DraftService drafts,
            CompanyAccessGuard companyAccess, Principals principals, JsonMapper json) {
        this.files = files;
        this.agents = agents;
        this.checks = checks;
        this.drafts = drafts;
        this.companyAccess = companyAccess;
        this.principals = principals;
        this.json = json.rebuild()
            .changeDefaultPropertyInclusion(inclusion -> inclusion.withValueInclusion(JsonInclude.Include.NON_NULL))
            .build();
    }

    @Transactional
    public Draft importAgent(UUID companyId, AgentImportRequest input) {
        companyAccess.require(companyId, CompanyPermission.WORK);
        UUID person = principals.ofMember(companyId, CurrentActor.requireUser().id())
            .map(PrincipalInfo::id)
            .orElseThrow(() -> ApiException.notFound("Company not found"));
        String text = Objects.requireNonNull(input.getText());
        UUID agentId = input.getAgentId();
        DraftStore.Kind kind;
        ObjectNode body;
        List<String> notes;
        String title;
        if (agentId == null) {
            AgentImports.NewAgent made = files.newAgent(companyId, text);
            kind = DraftStore.Kind.AGENT;
            body = json.valueToTree(made.request());
            notes = made.notes();
            title = made.request().getName();
        }
        else {
            Agent agent = agents.get(companyId, agentId);
            if (!Boolean.TRUE.equals(agent.getEditableByMe())) {
                throw ApiException.forbidden(ProblemCode.AGENT_NOT_EDITABLE,
                        "Only the agent's owner and the company's admins change it");
            }
            AgentImports.Change change = files.change(companyId, agentId, text);
            kind = DraftStore.Kind.AGENT_DEFINITION;
            body = json.valueToTree(change.request());
            notes = change.notes();
            title = agent.getName();
        }
        String note = note(notes);
        DraftChecks.Checked checked;
        try {
            checked = checks.check(companyId, DraftChecks.Drafter.IMPORT, kind, agentId, title, note, body, List.of(),
                    id -> Optional.empty());
        }
        catch (DraftChecks.Refused refused) {
            throw ApiException.invalid(refused.getMessage() + " Nothing was imported.", "text");
        }
        try {
            return DraftService.view(drafts.proposeImport(companyId, person, fileName(input.getFileName()),
                    new DraftService.Proposal(kind, title, note, checked.body(), checked.dependsOn(), agentId,
                            checked.targetVersion()))
                .draft(), null);
        }
        catch (DraftService.Full full) {
            throw ApiException.conflict(ProblemCode.TOO_MANY_DRAFTS, DraftStore.MAX_PER_PERSON
                    + " of your drafts wait already: apply or discard some first");
        }
    }

    /** A sentence a line, each on one line whatever name the file gave it. */
    private static @Nullable String note(List<String> notes) {
        return Texts.ellipsis(Texts.blankToNull(notes.stream().map(DraftImports::line).collect(Collectors.joining("\n"))),
                MAX_NOTE);
    }

    private static String fileName(@Nullable String name) {
        String line = name == null ? "" : line(name);
        return line.isEmpty() ? PASTED : Objects.requireNonNull(Texts.cut(line, MAX_NAME));
    }

    private static String line(String text) {
        return text.replaceAll("[\\p{Cntrl}\\p{Cf}]+", " ").strip();
    }
}
