package com.flowtivo.tinfirm.assistant.internal;

import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentReads;
import com.flowtivo.tinfirm.company.GroupMembership;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.PrincipalStatus;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.api.model.Agent;
import com.flowtivo.tinfirm.shared.api.model.AgentCreateRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentDefinitionRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentHostInput;
import com.flowtivo.tinfirm.shared.api.model.AgentHostsRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentRepositoryInput;
import com.flowtivo.tinfirm.shared.api.model.AgentSkillInput;
import com.flowtivo.tinfirm.shared.api.model.AgentSystemInput;
import com.flowtivo.tinfirm.shared.api.model.AgentSystemsRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentUpdateRequest;
import com.flowtivo.tinfirm.shared.api.model.SystemCreateRequest;
import com.flowtivo.tinfirm.shared.api.model.SystemKind;
import com.flowtivo.tinfirm.shared.api.model.Trigger;
import com.flowtivo.tinfirm.shared.api.model.TriggerCreateRequest;
import com.flowtivo.tinfirm.shared.api.model.TriggerHearsInput;
import com.flowtivo.tinfirm.shared.api.model.TriggerUpdateRequest;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.system.RepositoryInfo;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.SystemReads;
import com.flowtivo.tinfirm.system.Systems;
import com.flowtivo.tinfirm.trigger.TriggerReads;
import com.flowtivo.tinfirm.vault.ScanReport;
import com.flowtivo.tinfirm.vault.VaultService;

import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * The check of a draft's body before it is stored (ADR-0127): its shape only, as the REST API reads it (no field it
 * does not know, the bean constraints of the request's DTO), the ids it names as far as the person sees them, no
 * secret, at most 64 KiB, and the drafts it depends on among the conversation's, or among those of the person's AI
 * clients (ADR-0132). A change (ADR-0130) names an agent or a trigger that the person sees and may edit, and changes
 * something. An agent's name, systems, tools, repositories and hosts are checked by the rules of the editor's Save
 * ({@code AgentReads.checkDefinition}, ADR-0132); the operation's other rules run once, when the person applies it, as
 * for any request of theirs. Runs as the person, in the caller's tenant context.
 */
@Component
class DraftChecks {

    /** The prefix of a trigger's {@code agentId} that names an agent drafted before it. */
    static final String DRAFT_PREFIX = "draft:";

    static final int MAX_BODY = 65_536;

    static final int MAX_DEPENDS = 10;

    /** A body the drafter must change: the reason, for the assistant or the AI client to read. */
    static final class Refused extends RuntimeException {

        Refused(String message) {
            super(message, null, false, false);
        }
    }

    /** Who drafts, for the words of a refusal: where its earlier drafts are, and how it finds a repository. */
    enum Drafter {

        ASSISTANT("in this conversation", "find it with inspect on its code host"),
        CLIENT("among the drafts of the person's AI clients", "find it with list_system_repositories on its code host"),
        IMPORT("among the person's imports", "name one as its code host does");

        private final String where;

        private final String findRepository;

        Drafter(String where, String findRepository) {
            this.where = where;
            this.findRepository = findRepository;
        }
    }

    /** A checked body, as stored, every draft it depends on, and for an agent's change the version it was read at. */
    record Checked(String body, List<UUID> dependsOn, @Nullable Integer targetVersion) {
    }

    private final JsonMapper strict;

    private final Validator validator;

    private final VaultService vault;

    private final SystemReads systems;

    private final AgentReads agents;

    private final Systems catalog;

    private final GroupMembership groups;

    private final Principals principals;

    private final DraftStore store;

    private final TriggerReads triggers;

    DraftChecks(JsonMapper json, Validator validator, VaultService vault, SystemReads systems, AgentReads agents,
            Systems catalog, GroupMembership groups, Principals principals, DraftStore store, TriggerReads triggers) {
        this.strict = json.rebuild().enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();
        this.validator = validator;
        this.vault = vault;
        this.systems = systems;
        this.agents = agents;
        this.catalog = catalog;
        this.groups = groups;
        this.principals = principals;
        this.store = store;
        this.triggers = triggers;
    }

    /**
     * Checks the body of a draft of the kind; throws {@link Refused} with what to change.
     *
     * @param targetId what a change changes: an agent, or a trigger; null for a draft that creates
     * @param draftOf  the draft of an id among those the drafter may build on, if any: the conversation's, or those of
     *                 the person's AI clients
     */
    Checked check(UUID companyId, Drafter drafter, DraftStore.Kind kind, @Nullable UUID targetId, String title,
            @Nullable String note, ObjectNode body, List<UUID> dependsOn,
            Function<UUID, Optional<DraftStore.Row>> draftOf) {
        if (kind.changes() != (targetId != null)) {
            throw new Refused(kind.changes() ? "Give targetId: the id of the " + (kind.changesAgent() ? "agent"
                    : "trigger") + " the draft changes." : "Leave targetId out: a " + kind + " draft makes something new.");
        }
        String text = strict.writeValueAsString(body);
        // As stored: the table measures the jsonb text, which spaces its separators, so a compact body may fit and
        // its stored form not.
        if (text.getBytes(StandardCharsets.UTF_8).length > MAX_BODY || store.storedSize(text) > MAX_BODY) {
            throw new Refused("The body is larger than 64 KiB; propose a smaller change.");
        }
        // Everything the draft stores and shows: its title and note as well as its body.
        String stored = title + "\n" + (note != null ? note : "") + "\n" + text;
        ScanReport scan = vault.scan(companyId, stored.getBytes(StandardCharsets.UTF_8));
        if (!scan.vaultSecrets().isEmpty() || !scan.formats().isEmpty()) {
            throw new Refused("The draft holds a secret, or what looks like a credential (" + String.join(", ",
                    scan.formats().isEmpty() ? List.of("a vault secret's value") : scan.formats()) + "), in its "
                    + "title, note or body. Never put one in a draft: the person types it in Tinfirm's own form after "
                    + "applying it.");
        }
        Set<UUID> depends = new LinkedHashSet<>(dependsOn);
        Integer targetVersion = null;
        switch (kind) {
            case AGENT -> agent(companyId, drafter, body);
            case TRIGGER -> trigger(companyId, drafter, body, depends, draftOf);
            case PERSONAL_SERVER -> personalServer(body);
            case CONNECT_ACCOUNT -> connectAccount(companyId, body);
            case AGENT_CHANGE, AGENT_SYSTEMS, AGENT_HOSTS, AGENT_DEFINITION -> targetVersion = agentChange(companyId, kind,
                    Objects.requireNonNull(targetId), body);
            case TRIGGER_CHANGE -> triggerChange(companyId, Objects.requireNonNull(targetId), body);
        }
        if (depends.size() > MAX_DEPENDS) {
            throw new Refused("A draft depends on at most " + MAX_DEPENDS + " others.");
        }
        for (UUID id : depends) {
            DraftStore.Row other = draftOf.apply(id)
                .orElseThrow(() -> new Refused("There is no draft " + id + " " + drafter.where + "."));
            if (other.state() == DraftStore.State.DISCARDED) {
                throw new Refused("The draft " + id + " was discarded: draft again what it did first.");
            }
        }
        return new Checked(text, List.copyOf(depends), targetVersion);
    }

    /**
     * A change of an agent the person sees and may edit, never the Setup assistant itself; answers the version it
     * changes, which the card compares with the agent's when the person applies it.
     */
    private int agentChange(UUID companyId, DraftStore.Kind kind, UUID agentId, ObjectNode body) {
        Agent agent;
        try {
            agent = agents.get(companyId, agentId);
        }
        catch (ApiException ex) {
            throw new Refused("The person does not see the agent " + agentId + ".");
        }
        if (Boolean.TRUE.equals(agent.getBuiltIn())) {
            throw new Refused("The agent " + agent.getName() + " is built into Tinfirm: nobody changes it.");
        }
        if (!Boolean.TRUE.equals(agent.getEditableByMe())) {
            throw new Refused("The person may not edit the agent " + agent.getName() + (agent.getOwnerName() != null
                    ? "; its owner, " + agent.getOwnerName() + ", may" : "") + ". Tell the person what you would "
                    + "change and who can change it, instead of a draft.");
        }
        switch (kind) {
            case AGENT_CHANGE -> {
                if (body.isEmpty()) {
                    throw new Refused("The body changes nothing: give the fields of updateAgent's request to change.");
                }
                definition(companyId, agentId, parse(body, AgentUpdateRequest.class, "updateAgent").getName(), null,
                        null, null);
            }
            case AGENT_SYSTEMS -> {
                AgentSystemsRequest request = parse(body, AgentSystemsRequest.class, "replaceAgentSystems");
                for (AgentSystemInput system : request.getSystems()) {
                    visibleSystem(companyId, system.getSystemId());
                }
                definition(companyId, agentId, null, request.getSystems(), null, null);
            }
            case AGENT_DEFINITION -> {
                AgentDefinitionRequest request = parse(body, AgentDefinitionRequest.class, "replaceAgentDefinition");
                if (request.getSystems() != null) {
                    for (AgentSystemInput system : request.getSystems()) {
                        visibleSystem(companyId, system.getSystemId());
                    }
                }
                definition(companyId, agentId, null, request.getSystems(), request.getRepositories(),
                        request.getHosts());
                skills(companyId, agentId, request.getSkills());
            }
            default -> definition(companyId, agentId, null, null, null,
                    parse(body, AgentHostsRequest.class, "replaceAgentHosts").getHosts());
        }
        return agent.getVersion();
    }

    /** A change of a trigger the person sees and may edit, which changes something and acknowledges nothing. */
    private void triggerChange(UUID companyId, UUID triggerId, ObjectNode body) {
        Trigger trigger;
        try {
            trigger = triggers.get(companyId, triggerId);
        }
        catch (ApiException ex) {
            throw new Refused("The person does not see the trigger " + triggerId + ".");
        }
        if (!Boolean.TRUE.equals(trigger.getRights().getEdits())) {
            throw new Refused("The person may not edit the trigger " + trigger.getName() + "; its author, "
                    + Objects.requireNonNullElse(trigger.getAuthorName(), "another member") + ", or an admin may. Tell "
                    + "the person what you would change and who can change it, instead of a draft.");
        }
        if (body.isEmpty()) {
            throw new Refused("The body changes nothing: give the fields of updateTrigger's request to change.");
        }
        TriggerUpdateRequest request = parse(body, TriggerUpdateRequest.class, "updateTrigger");
        if (Boolean.TRUE.equals(request.getAcknowledgeOpenEvents())) {
            throw new Refused("Leave acknowledgeOpenEvents out: only the person acknowledges that the trigger fires "
                    + "on events that are open already, in the app, when they apply the draft.");
        }
        if (request.getTeamGroupId() != null
                && !groups.groupNames(companyId, List.of(request.getTeamGroupId())).containsKey(
                        request.getTeamGroupId())) {
            throw new Refused("The group " + request.getTeamGroupId() + " is not a group of this company.");
        }
        heard(companyId, request.getHears());
    }

    private void agent(UUID companyId, Drafter drafter, ObjectNode body) {
        AgentCreateRequest request = parse(body, AgentCreateRequest.class, "createAgent");
        if (request.getSystems() != null) {
            for (AgentSystemInput system : request.getSystems()) {
                visibleSystem(companyId, system.getSystemId());
            }
        }
        if (request.getRepositories() != null && !request.getRepositories().isEmpty()) {
            Set<UUID> known = new HashSet<>();
            for (SystemInfo system : catalog.visibleTo(companyId, null)) {
                if (system.kind().hasRepositories()) {
                    for (RepositoryInfo repository : catalog.repositories(companyId, system.id())) {
                        known.add(repository.id());
                    }
                }
            }
            for (AgentRepositoryInput repository : request.getRepositories()) {
                if (!known.contains(repository.getRepositoryId())) {
                    throw new Refused("The repository " + repository.getRepositoryId() + " is not a repository of "
                            + "the company's code hosts; " + drafter.findRepository + ".");
                }
            }
        }
        definition(companyId, null, request.getName(), Objects.requireNonNullElse(request.getSystems(), List.of()),
                request.getRepositories(), request.getHosts());
        skills(companyId, null, request.getSkills());
        if (request.getShareGroupIds() != null && !request.getShareGroupIds().isEmpty()) {
            Map<UUID, String> known = groups.groupNames(companyId, request.getShareGroupIds());
            for (UUID groupId : request.getShareGroupIds()) {
                if (!known.containsKey(groupId)) {
                    throw new Refused("The group " + groupId + " is not a group of this company.");
                }
            }
        }
        if (request.getSharePrincipalIds() != null && !request.getSharePrincipalIds().isEmpty()) {
            Map<UUID, PrincipalInfo> known = principals.findAll(companyId, request.getSharePrincipalIds());
            for (UUID principalId : request.getSharePrincipalIds()) {
                PrincipalInfo principal = known.get(principalId);
                if (principal == null || !principal.member() || principal.status() == PrincipalStatus.LEFT) {
                    throw new Refused("The principal " + principalId + " is not a member of this company.");
                }
            }
        }
    }

    /** What the agent's editor would refuse, refused before anybody reviews the draft (ADR-0132). */
    private void definition(UUID companyId, @Nullable UUID agentId, @Nullable String name,
            @Nullable List<AgentSystemInput> systemInputs, @Nullable List<AgentRepositoryInput> repositories,
            @Nullable List<AgentHostInput> hosts) {
        try {
            agents.checkDefinition(companyId, agentId, name, systemInputs, repositories, hosts);
        }
        catch (ApiException ex) {
            throw new Refused(ex.getMessage() + ".");
        }
    }

    /** Skills the library would not give the agent, refused as its editor would refuse them. */
    private void skills(UUID companyId, @Nullable UUID agentId, @Nullable List<AgentSkillInput> skills) {
        if (skills == null) {
            return;
        }
        try {
            agents.checkSkills(companyId, agentId, skills);
        }
        catch (ApiException ex) {
            throw new Refused(ex.getMessage() + ".");
        }
    }

    private void trigger(UUID companyId, Drafter drafter, ObjectNode body, Set<UUID> depends,
            Function<UUID, Optional<DraftStore.Row>> draftOf) {
        ObjectNode copy = body.deepCopy();
        JsonNode agentId = body.get("agentId");
        boolean drafted = agentId != null && agentId.isString() && agentId.asString().startsWith(DRAFT_PREFIX);
        if (drafted) {
            UUID draftId = uuid(agentId.asString().substring(DRAFT_PREFIX.length()), "agentId");
            DraftStore.Row agentDraft = draftOf.apply(draftId)
                .filter(row -> row.kind() == DraftStore.Kind.AGENT)
                .orElseThrow(() -> new Refused("agentId names " + agentId.asString() + ", which is no agent drafted "
                        + drafter.where + "."));
            depends.add(agentDraft.id());
            // A drafted agent is made at version 1; the app fills its id from the agent it made when it applies
            // the draft.
            JsonNode version = body.get("agentVersion");
            if (version != null && !version.isNull() && !(version.isIntegralNumber() && version.asLong() == 1)) {
                throw new Refused("agentVersion of a drafted agent is 1, the version it is made at: give 1 or "
                        + "leave it out.");
            }
            copy.put("agentId", UUID.randomUUID().toString());
            copy.put("agentVersion", 1);
        }
        TriggerCreateRequest request = parse(copy, TriggerCreateRequest.class, "createTrigger");
        if (Boolean.TRUE.equals(request.getAcknowledgeOpenEvents())) {
            throw new Refused("Leave acknowledgeOpenEvents out: only the person acknowledges that the trigger fires "
                    + "on events that are open already, in the app, when they apply the draft.");
        }
        if (!drafted) {
            try {
                agents.get(companyId, request.getAgentId());
            }
            catch (ApiException ex) {
                throw new Refused("The person does not see the agent " + request.getAgentId() + ".");
            }
        }
        if (request.getSystemId() != null) {
            visibleSystem(companyId, request.getSystemId());
        }
        heard(companyId, request.getHears());
    }

    /** The other triggers that a trigger is to hear (ADR-0140): the person sees each. */
    private void heard(UUID companyId, @Nullable TriggerHearsInput hears) {
        for (UUID other : hears == null ? List.<UUID>of() : hears.getTriggerIds()) {
            try {
                triggers.get(companyId, other);
            }
            catch (ApiException ex) {
                throw new Refused("The person does not see the trigger " + other + ", which it would hear.");
            }
        }
    }

    private void personalServer(ObjectNode body) {
        SystemCreateRequest request = parse(body, SystemCreateRequest.class, "createSystem");
        if (request.getKind() != SystemKind.MCP || !Boolean.TRUE.equals(request.getPersonal())) {
            throw new Refused("A PERSONAL_SERVER draft is an MCP server of the person's own: kind MCP and personal "
                    + "true. A company system is an admin's to add, on the Systems page.");
        }
        if (request.getNetwork() != null || request.getSlack() != null || request.getTeams() != null
                || request.getWebhook() != null) {
            throw new Refused("A personal MCP server has no network, slack, teams or webhook settings.");
        }
    }

    private void connectAccount(UUID companyId, ObjectNode body) {
        Set<String> fields = new LinkedHashSet<>(body.propertyNames());
        if (!fields.equals(Set.of("systemId"))) {
            throw new Refused("A CONNECT_ACCOUNT draft's body is {\"systemId\": \"…\"} only: the person connects "
                    + "the account on the Accounts page, and types any secret there.");
        }
        JsonNode systemId = body.get("systemId");
        if (systemId == null || !systemId.isString()) {
            throw new Refused("systemId is the id of the system to connect an account to, as a string.");
        }
        visibleSystem(companyId, uuid(systemId.asString(), "systemId"));
    }

    private <T> T parse(ObjectNode body, Class<T> type, String operation) {
        T request;
        try {
            request = strict.treeToValue(body, type);
        }
        catch (JacksonException ex) {
            throw new Refused("The body is not " + operation + "'s request: " + ex.getOriginalMessage());
        }
        if (request == null) {
            throw new Refused("The body is not " + operation + "'s request.");
        }
        Set<ConstraintViolation<T>> violations = validator.validate(request);
        if (!violations.isEmpty()) {
            throw new Refused("The body is not " + operation + "'s request: " + violations.stream()
                .map(violation -> violation.getPropertyPath() + " " + violation.getMessage())
                .sorted()
                .collect(Collectors.joining("; ")) + ".");
        }
        return request;
    }

    private void visibleSystem(UUID companyId, UUID systemId) {
        try {
            systems.get(companyId, systemId);
        }
        catch (ApiException ex) {
            throw new Refused("The person does not see the system " + systemId + ".");
        }
    }

    private static UUID uuid(String text, String field) {
        try {
            return UUID.fromString(text);
        }
        catch (IllegalArgumentException ex) {
            throw new Refused(field + " is not an id: " + text);
        }
    }
}
