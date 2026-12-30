package com.flowtivo.tinfirm.mcp.internal;

import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonPropertyDescription;
import com.flowtivo.tinfirm.shared.api.model.AgentRepositoryAccess;
import com.flowtivo.tinfirm.shared.api.model.AgentToolMode;
import com.flowtivo.tinfirm.shared.api.model.TriggerEvent;

/**
 * The nested arguments of the draft tools ({@link McpDraftTools}), with the words a client's model reads for each: the
 * REST request's parts of the same names, so that one written as JSON is that part of the draft's body. A field the
 * REST request does not know, or one a client may not set, is no field here.
 */
final class DraftInputs {

    private DraftInputs() {
    }

    /** {@code AgentSystemInput}. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record SystemTools(
            @JsonPropertyDescription("The system's id, from list_systems") UUID systemId,
            @JsonProperty(required = false) @JsonPropertyDescription("The tools the agent may call there, by the names list_system_tools gives. Left out: every tool, with reads running freely and writes asking first. An empty list: none")
            @Nullable List<ToolMode> tools) {
    }

    /** {@code AgentToolInput}. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record ToolMode(
            @JsonPropertyDescription("The tool's name on its system") String name,
            @JsonPropertyDescription("ALLOW: a call runs without asking. ASK: a person approves each call first; use it for tools that write") AgentToolMode mode,
            @JsonProperty(required = false) @JsonPropertyDescription("true: each call needs two approvers; only with ASK")
            @Nullable Boolean twoApprovers) {
    }

    /** {@code AgentRepositoryInput}. */
    record Repository(
            @JsonPropertyDescription("The repository's id, from list_system_repositories") UUID repositoryId,
            @JsonPropertyDescription("READ: cloned only. WRITE: the agent may push a branch and open a change request") AgentRepositoryAccess access) {
    }

    /** {@code AgentHostInput}. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Host(
            @JsonPropertyDescription("A host name the agent's runs may reach, such as registry.npmjs.org") String host,
            @JsonProperty(required = false) @JsonPropertyDescription("Why the agent needs it, for the person")
            @Nullable String reason) {
    }

    /** {@code TriggerEventSpec}. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Event(
            @JsonPropertyDescription("What happens to the subject. MENTIONED is a CHANNEL trigger's one event, DELIVERED a WEBHOOK's or FEED's; a SCHEDULE trigger has no events") TriggerEvent event,
            @JsonProperty(required = false) @JsonPropertyDescription("The status of STATUS_ENTERED, the label of LABEL_ADDED or LABEL_REMOVED, or a WEBHOOK's mapped event")
            @Nullable String value) {
    }

    /** {@code TriggerConditionGroup}. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record ConditionGroup(
            @JsonProperty(required = false) @JsonPropertyDescription("The subject is in one of these statuses") @Nullable List<String> statuses,
            @JsonProperty(required = false) @JsonPropertyDescription("The subject is in none of these statuses") @Nullable List<String> notStatuses,
            @JsonProperty(required = false) @JsonPropertyDescription("The subject has one of these labels") @Nullable List<String> labels,
            @JsonProperty(required = false) @JsonPropertyDescription("The subject has none of these labels") @Nullable List<String> notLabels,
            @JsonProperty(required = false) @JsonPropertyDescription("The subject is of one of these types") @Nullable List<String> types,
            @JsonProperty(required = false) @JsonPropertyDescription("The subject is of none of these types") @Nullable List<String> notTypes,
            @JsonProperty(required = false) @JsonPropertyDescription("Who made the subject; left out: anyone") @Nullable Author authors) {
    }

    enum Author {
        PEOPLE, TINFIRM
    }

    /** {@code WebhookCondition}. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record BodyCondition(
            @JsonPropertyDescription("A JSON Pointer into the delivery's body, such as /issue/priority") String pointer,
            @JsonPropertyDescription("EQUALS: the value is values[0]. IN: one of values. PRESENT, ABSENT: whether there is a value") Operator op,
            @JsonProperty(required = false) @JsonPropertyDescription("One value for EQUALS, 1 to 20 for IN, none otherwise") @Nullable List<String> values) {
    }

    enum Operator {
        EQUALS, IN, PRESENT, ABSENT
    }

    /** {@code TriggerScheduleInput}. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Schedule(
            @JsonPropertyDescription("A cron of five fields, at most every 15 minutes, such as 0 9 * * 1-5") String cron,
            @JsonPropertyDescription("The IANA time zone the cron is in, such as Europe/Prague") String zone,
            @JsonProperty(required = false) @JsonPropertyDescription("While the last run's conversation is open: SKIP (the default) or CREATE another") @Nullable Overlap overlap,
            @JsonProperty(required = false) @JsonPropertyDescription("Runs missed while it could not fire: NONE (the default) or ONE") @Nullable CatchUp catchUp) {
    }

    enum Overlap {
        SKIP, CREATE
    }

    enum CatchUp {
        NONE, ONE
    }

    /** {@code TriggerChannelInput}. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Channel(
            @JsonPropertyDescription("The channel's id at the chat platform") String channelId,
            @JsonProperty(value = "default", required = false) @JsonPropertyDescription("true: the trigger's agent answers there when a mention names no agent") @Nullable Boolean isDefault) {
    }

    /** {@code TriggerHearsInput} (ADR-0140). */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Hears(
            @JsonPropertyDescription("The other triggers' ids (list_triggers), at most 5") List<UUID> triggerIds,
            @JsonProperty(required = false) @JsonPropertyDescription("How often they wake it on one subject, 1 to 10, until a person acts there or lets it go on; 3 when left out for a new trigger") @Nullable Integer maxRounds) {
    }

    /** {@code TriggerResults}, whole: what a client leaves out is nothing done. */
    record Results(
            @JsonPropertyDescription("Whether results and failures are written to the subject as comments") boolean comment,
            @JsonProperty(required = false) @JsonPropertyDescription("Whether the team reviews a result before anything of it is written; false when left out") @Nullable Boolean review,
            @JsonProperty(required = false) @JsonPropertyDescription("What Tinfirm does on the subject after a success; nothing when left out") @Nullable List<Action> onSuccess,
            @JsonProperty(required = false) @JsonPropertyDescription("What Tinfirm does on the subject after a failure; nothing when left out") @Nullable List<Action> onFailure) {

        Results {
            review = Boolean.TRUE.equals(review);
            onSuccess = onSuccess == null ? List.of() : onSuccess;
            onFailure = onFailure == null ? List.of() : onFailure;
        }
    }

    /** {@code TriggerAction}. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Action(
            @JsonPropertyDescription("Jira: TRANSITION, ATTACH_DOCUMENTS. GitHub and GitLab: LABEL_ADD, LABEL_REMOVE, CLOSE. Linear: TRANSITION, LABEL_ADD, LABEL_REMOVE. Bitbucket: CLOSE") ActionKind kind,
            @JsonProperty(required = false) @JsonPropertyDescription("The transition's status, or the label") @Nullable String value) {
    }

    enum ActionKind {
        TRANSITION, ATTACH_DOCUMENTS, LABEL_ADD, LABEL_REMOVE, CLOSE
    }
}
