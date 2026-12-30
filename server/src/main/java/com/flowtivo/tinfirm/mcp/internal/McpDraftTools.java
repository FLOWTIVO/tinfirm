package com.flowtivo.tinfirm.mcp.internal;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;

import org.jspecify.annotations.Nullable;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpTool.McpAnnotations;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentReads;
import com.flowtivo.tinfirm.assistant.ClientDrafts;
import com.flowtivo.tinfirm.company.GroupReads;
import com.flowtivo.tinfirm.identity.BearerClients;
import com.flowtivo.tinfirm.shared.api.model.AgentRuntime;
import com.flowtivo.tinfirm.shared.api.model.DraftKind;
import com.flowtivo.tinfirm.shared.api.model.TriggerChoice;
import com.flowtivo.tinfirm.shared.api.model.TriggerChoiceSystem;
import com.flowtivo.tinfirm.shared.api.model.TriggerCreateRequest;
import com.flowtivo.tinfirm.shared.api.model.TriggerPreview;
import com.flowtivo.tinfirm.shared.api.model.TriggerPreviewRequest;
import com.flowtivo.tinfirm.shared.api.model.TriggerRepeat;
import com.flowtivo.tinfirm.shared.api.model.TriggerSource;
import com.flowtivo.tinfirm.shared.api.model.TriggerSubject;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.security.ApiScope;
import com.flowtivo.tinfirm.shared.security.BearerGrantHolder;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.trigger.TriggerReads;

import io.modelcontextprotocol.common.McpTransportContext;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Drafts of changes to the company's setup (ADR-0132, CONVENTIONS §15.38): new agents and triggers, changes of them, a
 * personal MCP server, an account to connect. A tool here stores a draft and nothing else: the person reads it in
 * Tinfirm and applies it there, adjusts it first in the editor, or discards it. So it needs the scope that writes, and
 * a Viewer has none of them, but no draft gives a client anything of its person's rights over agents and triggers.
 * <p>
 * Each tool builds the body of the REST operation that will apply it ({@link DraftInputs}) and hands it to
 * {@link ClientDrafts}, which checks it as the Setup assistant's drafts are. A new trigger is previewed first where it
 * can be, as its editor would, so that what its save would refuse is told to the client and not to the person.
 */
@Component
class McpDraftTools implements McpToolSet {

    static final String DRAFT_PREFIX = "draft:";

    private static final String NOTHING_CHANGES = "This only drafts it: nothing changes until the person reviews the "
            + "draft in Tinfirm and applies it there. Give them the link in the answer. ";

    private final ClientDrafts drafts;

    private final AgentReads agents;

    private final TriggerReads triggers;

    private final GroupReads groups;

    private final BearerClients clients;

    private final McpReferences references;

    private final ToolInvoker invoker;

    private final TinfirmProperties properties;

    private final JsonMapper json;

    McpDraftTools(ClientDrafts drafts, AgentReads agents, TriggerReads triggers, GroupReads groups,
            BearerClients clients, McpReferences references, ToolInvoker invoker, TinfirmProperties properties,
            JsonMapper json) {
        this.drafts = drafts;
        this.agents = agents;
        this.triggers = triggers;
        this.groups = groups;
        this.clients = clients;
        this.references = references;
        this.invoker = invoker;
        this.properties = properties;
        this.json = json;
    }

    // ---- agents ----------------------------------------------------------------------------------------------------

    @McpTool(name = "draft_agent", title = "Draft a new agent",
            description = """
                    Drafts a new agent for the person: its instructions, the systems and tools it may use, the \
                    repositories it may read or write, the network hosts it may reach and the groups that may use \
                    it. """ + NOTHING_CHANGES + """
                    Look first: list_agents for one that does the job already, list_systems and list_system_tools \
                    for systems and tools, list_system_repositories, list_groups. Give the agent only what its job \
                    needs, and ASK for tools that write. Never put a password, token or key in any argument. A \
                    trigger for the new agent: draft_trigger with agent draft:<the draft's id>.""",
            annotations = @McpAnnotations(title = "Draft an agent", readOnlyHint = false, destructiveHint = false,
                    idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.WRITE)
    CallToolResult draftAgent(McpTransportContext context,
            @McpToolParam(description = "The agent's name, unique in the company; at most 100 characters") String name,
            @McpToolParam(description = "What the agent does and how, written to the agent; at most 100000 characters") String instructions,
            @McpToolParam(required = false, description = "One or two sentences for the people who pick it; at most 1000 characters") @Nullable String description,
            @McpToolParam(required = false, description = "Its @handle; made from the name when left out") @Nullable String handle,
            @McpToolParam(required = false, description = "The runtimes it may run on, the default first; CLAUDE_CODE when left out") @Nullable List<AgentRuntime> runtimes,
            @McpToolParam(required = false, description = "The systems it may use, with their tools") @Nullable List<DraftInputs.SystemTools> systems,
            @McpToolParam(required = false, description = "The repositories it may clone or change; the code host of each must be among systems, with tools [] when the agent only clones") @Nullable List<DraftInputs.Repository> repositories,
            @McpToolParam(required = false, description = "The hosts its runs may reach besides its systems") @Nullable List<DraftInputs.Host> hosts,
            @McpToolParam(required = false, description = "The groups whose members may use it (list_groups); only the person when left out") @Nullable List<UUID> shareGroupIds,
            @McpToolParam(required = false, description = "How long one turn may run, 5 to 1440 minutes; the company's default when left out") @Nullable Integer turnTimeLimitMinutes,
            @McpToolParam(required = false, description = "false: nobody may turn its memory on; true when left out") @Nullable Boolean memoryAllowed,
            @McpToolParam(required = false, description = "true: it may notify the people its conversations belong to, in Tinfirm and on the channels they switched on; false when left out") @Nullable Boolean notificationsAllowed,
            @McpToolParam(required = false, description = NOTE) @Nullable String note) {
        return draft(context, "draft_agent", companyId -> {
            Body body = new Body().put("name", name)
                .put("instructions", instructions)
                .put("description", description)
                .put("handle", handle)
                .put("runtimes", runtimes == null || runtimes.isEmpty() ? List.of(AgentRuntime.CLAUDE_CODE) : runtimes)
                .put("systems", systems)
                .put("repositories", repositories)
                .put("hosts", hosts)
                .put("shareGroupIds", shareGroupIds)
                .put("turnTimeLimitMinutes", turnTimeLimitMinutes)
                .put("memoryAllowed", memoryAllowed)
                .put("notificationsAllowed", notificationsAllowed);
            return new Drafted(new ClientDrafts.Change(DraftKind.AGENT, null, note, body.node, List.of()), null);
        });
    }

    @McpTool(name = "draft_agent_change", title = "Draft a change of an agent",
            description = """
                    Drafts a change of an agent the person may edit: its name, description, instructions, runtimes, \
                    turn time limit, memory or notifications. """ + NOTHING_CHANGES + """
                    Read it first with get_agent. Give only what changes, each as a whole: instructions replace the \
                    old ones, so send the full new text. Its systems and tools: draft_agent_systems; its hosts: \
                    draft_agent_hosts.""",
            annotations = @McpAnnotations(title = "Draft an agent's change", readOnlyHint = false,
                    destructiveHint = false, idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.WRITE)
    CallToolResult draftAgentChange(McpTransportContext context,
            @McpToolParam(description = AGENT) String agent,
            @McpToolParam(required = false, description = "Its new name") @Nullable String name,
            @McpToolParam(required = false, description = "Its new @handle") @Nullable String handle,
            @McpToolParam(required = false, description = "Its new description; blank for none") @Nullable String description,
            @McpToolParam(required = false, description = "Its new instructions, in full") @Nullable String instructions,
            @McpToolParam(required = false, description = "Its runtimes, the default first") @Nullable List<AgentRuntime> runtimes,
            @McpToolParam(required = false, description = "Its turn time limit, 5 to 1440 minutes; 0 for the company's default") @Nullable Integer turnTimeLimitMinutes,
            @McpToolParam(required = false, description = "Whether its memory may be turned on") @Nullable Boolean memoryAllowed,
            @McpToolParam(required = false, description = "Whether it may notify the people its conversations belong to") @Nullable Boolean notificationsAllowed,
            @McpToolParam(required = false, description = NOTE) @Nullable String note) {
        return draft(context, "draft_agent_change", companyId -> changeOf(DraftKind.AGENT_CHANGE,
                references.agent(companyId, agent), note, new Body().put("name", name)
                    .put("handle", handle)
                    .put("description", description)
                    .put("instructions", instructions)
                    .put("runtimes", runtimes)
                    .put("turnTimeLimitMinutes", turnTimeLimitMinutes)
                    .put("memoryAllowed", memoryAllowed)
                    .put("notificationsAllowed", notificationsAllowed)));
    }

    @McpTool(name = "draft_agent_systems", title = "Draft a change of an agent's systems and tools",
            description = """
                    Drafts the systems and tools of an agent the person may edit, as a whole: a system left out of \
                    systems is taken from the agent, so read its systems first with get_agent and send every one it \
                    keeps. """ + NOTHING_CHANGES + "Tinfirm shows the person what is added, removed and widened.",
            annotations = @McpAnnotations(title = "Draft an agent's systems", readOnlyHint = false,
                    destructiveHint = false, idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.WRITE)
    CallToolResult draftAgentSystems(McpTransportContext context,
            @McpToolParam(description = AGENT) String agent,
            @McpToolParam(description = "Every system the agent has after the change, with its tools; empty for none") List<DraftInputs.SystemTools> systems,
            @McpToolParam(required = false, description = NOTE) @Nullable String note) {
        return draft(context, "draft_agent_systems", companyId -> changeOf(DraftKind.AGENT_SYSTEMS,
                references.agent(companyId, agent), note, new Body().put("systems", systems)));
    }

    @McpTool(name = "draft_agent_hosts", title = "Draft a change of an agent's network hosts",
            description = """
                    Drafts the hosts the runs of an agent the person may edit can reach besides its systems, as a \
                    whole: a host left out is taken from the agent, so read them first with get_agent. """
                    + NOTHING_CHANGES,
            annotations = @McpAnnotations(title = "Draft an agent's hosts", readOnlyHint = false,
                    destructiveHint = false, idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.WRITE)
    CallToolResult draftAgentHosts(McpTransportContext context,
            @McpToolParam(description = AGENT) String agent,
            @McpToolParam(description = "Every host the agent has after the change; empty for none") List<DraftInputs.Host> hosts,
            @McpToolParam(required = false, description = NOTE) @Nullable String note) {
        return draft(context, "draft_agent_hosts", companyId -> changeOf(DraftKind.AGENT_HOSTS,
                references.agent(companyId, agent), note, new Body().put("hosts", hosts)));
    }

    // ---- triggers --------------------------------------------------------------------------------------------------

    @McpTool(name = "draft_trigger", title = "Draft a new trigger",
            description = """
                    Drafts a new trigger for the person: what starts an agent by itself, and what the agent is told \
                    then. """ + NOTHING_CHANGES + """
                    source is TRACKER (events of a Jira, GitHub, GitLab, Linear or Bitbucket system), SCHEDULE (a \
                    cron), WEBHOOK, FEED or CHANNEL (mentions of a chat system's bot). For an agent that exists the trigger is checked as \
                    Tinfirm's editor checks it, and nothing is drafted when its save would be refused: the answer \
                    says why. Its runs act with the person's own accounts and budget; for a service account's, give \
                    runAs. get_trigger_choices lists both, with the accounts, budgets and models each has.""",
            annotations = @McpAnnotations(title = "Draft a trigger", readOnlyHint = false, destructiveHint = false,
                    idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.WRITE)
    CallToolResult draftTrigger(McpTransportContext context,
            @McpToolParam(description = "The trigger's name; at most 100 characters") String name,
            @McpToolParam(description = "The agent it starts: its id, its handle, or draft:<id> for an agent drafted here and not applied yet") String agent,
            @McpToolParam(description = "What starts it") TriggerSource source,
            @McpToolParam(description = "What the agent is told at each firing, beside the event; at most 20000 characters") String instruction,
            @McpToolParam(required = false, description = "The source system's id (list_systems); none for a SCHEDULE") @Nullable UUID systemId,
            @McpToolParam(required = false, description = "The events that fire it, any of them, at most 5; none for a SCHEDULE") @Nullable List<DraftInputs.Event> events,
            @McpToolParam(required = false, description = "A TRACKER's subjects: ISSUE, CHANGE_REQUEST or ANY") @Nullable TriggerSubject subject,
            @McpToolParam(required = false, description = "Where a TRACKER trigger looks: a Jira project's key, or a repository as owner/name") @Nullable String scope,
            @McpToolParam(required = false, description = "A TRACKER's conditions: it fires when any group holds, and a group holds when all its parts do") @Nullable List<DraftInputs.ConditionGroup> conditions,
            @McpToolParam(required = false, description = "Other TRACKER triggers it also hears: the comments their agents write and the commits they push, which fire nothing otherwise") DraftInputs.@Nullable Hears hears,
            @McpToolParam(required = false, description = "A WEBHOOK's or FEED's conditions on the body, all of which hold (try_webhook_delivery shows a body)") @Nullable List<DraftInputs.BodyCondition> webhookConditions,
            @McpToolParam(required = false, description = "A SCHEDULE's times") DraftInputs.@Nullable Schedule schedule,
            @McpToolParam(required = false, description = "A CHANNEL trigger's channels, 1 to 20") @Nullable List<DraftInputs.Channel> channels,
            @McpToolParam(required = false, description = "For one subject: ONCE, or EVERY_TIME an event comes") @Nullable TriggerRepeat repeat,
            @McpToolParam(required = false, description = "Whose accounts and budget its runs use: a principalId of get_trigger_choices; the person when left out") @Nullable UUID runAs,
            @McpToolParam(required = false, description = "The model its runs use, one of the payer's models of get_trigger_choices. A trigger paid by a budget needs one") @Nullable String model,
            @McpToolParam(required = false, description = "The runtime its runs use, one of the agent's; the agent's default when left out") @Nullable AgentRuntime runtime,
            @McpToolParam(required = false, description = "The group that reviews and follows its conversations with the person (list_groups)") @Nullable UUID teamGroupId,
            @McpToolParam(required = false, description = "What is written back to the subject; a TRACKER's trigger comments its result when left out") DraftInputs.@Nullable Results results,
            @McpToolParam(required = false, description = "The most firings an hour; the company's default when left out") @Nullable Integer maxFiringsPerHour,
            @McpToolParam(required = false, description = "true: it starts in shadow mode, where its runs write nothing; not for a CHANNEL trigger") @Nullable Boolean shadow,
            @McpToolParam(required = false, description = "Ids of drafts to apply first, such as the draft of an account it needs; the drafted agent it names is one by itself") @Nullable List<UUID> dependsOn,
            @McpToolParam(required = false, description = NOTE) @Nullable String note) {
        return draft(context, "draft_trigger", companyId -> {
            Body body = new Body().put("name", name)
                .put("source", source)
                .put("systemId", systemId)
                .put("events", events)
                .put("subject", subject)
                .put("scope", scope)
                .put("conditions", conditions)
                .put("hears", hears)
                .put("webhookConditions", webhookConditions)
                .put("schedule", schedule)
                .put("channels", channels)
                .put("repeat", repeat)
                .put("instruction", instruction)
                .put("teamGroupId", teamGroupId)
                .put("results", results)
                .put("maxFiringsPerHour", maxFiringsPerHour)
                .put("shadow", shadow);
            if (model != null || runtime != null) {
                body.put("settings", new Body().put("model", model).put("runtime", runtime).node);
            }
            String reference = agent == null ? "" : agent.strip();
            List<UUID> first = dependsOn == null ? List.of() : dependsOn;
            TriggerPreview preview = null;
            if (reference.startsWith(DRAFT_PREFIX)) {
                // An agent not made yet: its accounts are chosen when the person reviews the trigger, after the agent.
                body.put("agentId", reference).put("agentVersion", 1).put("payerPrincipalId", runAs);
            }
            else {
                UUID agentId = references.agent(companyId, reference);
                TriggerChoice choice = choice(triggers.choices(companyId, agentId, systemId).getItems(), runAs);
                body.put("agentId", agentId)
                    .put("agentVersion", agents.get(companyId, agentId).getVersion())
                    .put("accounts", accounts(choice))
                    .put("payerPrincipalId", choice.getBudget().getPrincipalId());
                if (first.isEmpty()) {
                    preview = triggers.preview(companyId, new TriggerPreviewRequest(request(body.node)));
                }
            }
            return new Drafted(new ClientDrafts.Change(DraftKind.TRIGGER, null, note, body.node, first), preview);
        });
    }

    @McpTool(name = "draft_trigger_change", title = "Draft a change of a trigger",
            description = """
                    Drafts a change of a trigger the person may edit: its name, instruction, events, scope, \
                    conditions, other triggers it hears, schedule, channels, repeat, team, results or limit. """ + NOTHING_CHANGES + """
                    Read it first with get_trigger. Give only what changes, each as a whole: events replace the \
                    trigger's events. Its agent, accounts, payer and model, and pausing, resuming, running or \
                    deleting it, are the person's in Tinfirm.""",
            annotations = @McpAnnotations(title = "Draft a trigger's change", readOnlyHint = false,
                    destructiveHint = false, idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.WRITE)
    CallToolResult draftTriggerChange(McpTransportContext context,
            @McpToolParam(description = "The trigger's id (list_triggers)") UUID triggerId,
            @McpToolParam(required = false, description = "Its new name") @Nullable String name,
            @McpToolParam(required = false, description = "Its new instruction, in full") @Nullable String instruction,
            @McpToolParam(required = false, description = "The events that fire it, any of them") @Nullable List<DraftInputs.Event> events,
            @McpToolParam(required = false, description = "A TRACKER's subjects: ISSUE, CHANGE_REQUEST or ANY") @Nullable TriggerSubject subject,
            @McpToolParam(required = false, description = "Where a TRACKER trigger looks; blank for everywhere") @Nullable String scope,
            @McpToolParam(required = false, description = "A TRACKER's conditions, any group of which holds") @Nullable List<DraftInputs.ConditionGroup> conditions,
            @McpToolParam(required = false, description = "The other TRACKER triggers it also hears; with no trigger, it hears none any more") DraftInputs.@Nullable Hears hears,
            @McpToolParam(required = false, description = "A WEBHOOK's or FEED's conditions on the body, all of which hold") @Nullable List<DraftInputs.BodyCondition> webhookConditions,
            @McpToolParam(required = false, description = "A SCHEDULE's times") DraftInputs.@Nullable Schedule schedule,
            @McpToolParam(required = false, description = "A CHANNEL trigger's channels") @Nullable List<DraftInputs.Channel> channels,
            @McpToolParam(required = false, description = "For one subject: ONCE or EVERY_TIME") @Nullable TriggerRepeat repeat,
            @McpToolParam(required = false, description = "Its team's group (list_groups)") @Nullable UUID teamGroupId,
            @McpToolParam(required = false, description = "true: it has no team any more") @Nullable Boolean clearTeam,
            @McpToolParam(required = false, description = "What is written back to the subject") DraftInputs.@Nullable Results results,
            @McpToolParam(required = false, description = "The most firings an hour") @Nullable Integer maxFiringsPerHour,
            @McpToolParam(required = false, description = NOTE) @Nullable String note) {
        return draft(context, "draft_trigger_change", companyId -> changeOf(DraftKind.TRIGGER_CHANGE, triggerId, note,
                new Body().put("name", name)
                    .put("instruction", instruction)
                    .put("events", events)
                    .put("subject", subject)
                    .put("scope", scope)
                    .put("conditions", conditions)
                    .put("hears", hears)
                    .put("webhookConditions", webhookConditions)
                    .put("schedule", schedule)
                    .put("channels", channels)
                    .put("repeat", repeat)
                    .put("teamGroupId", teamGroupId)
                    .put("clearTeam", clearTeam)
                    .put("results", results)
                    .put("maxFiringsPerHour", maxFiringsPerHour)));
    }

    // ---- the person's own server and accounts ----------------------------------------------------------------------

    @McpTool(name = "draft_personal_server", title = "Draft a personal MCP server",
            description = """
                    Drafts an MCP server of the person's own, which only their agents use. """ + NOTHING_CHANGES + """
                    Its token or sign-in is never an argument: the person gives it in Tinfirm. A server for the whole \
                    company is an admin's to add in Tinfirm.""",
            annotations = @McpAnnotations(title = "Draft a personal server", readOnlyHint = false,
                    destructiveHint = false, idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.WRITE)
    CallToolResult draftPersonalServer(McpTransportContext context,
            @McpToolParam(description = "The server's name in Tinfirm; at most 100 characters") String name,
            @McpToolParam(description = "Its MCP endpoint's https address, without any credential") String url,
            @McpToolParam(required = false, description = "The header a stored token goes in; Authorization when left out") @Nullable String authHeader,
            @McpToolParam(required = false, description = NOTE) @Nullable String note) {
        return draft(context, "draft_personal_server", companyId -> new Drafted(new ClientDrafts.Change(
                DraftKind.PERSONAL_SERVER, null, note, new Body().put("name", name)
                    .put("kind", "MCP")
                    .put("personal", true)
                    .put("baseUrl", url)
                    .put("authHeader", authHeader).node, List.of()), null));
    }

    @McpTool(name = "draft_account_connection", title = "Ask the person to connect an account",
            description = """
                    Drafts the connection of the person's own account on a system, which an agent or a trigger needs: \
                    the person signs in, or types the token, in Tinfirm. Never ask them for it here. """
                    + NOTHING_CHANGES,
            annotations = @McpAnnotations(title = "Draft an account's connection", readOnlyHint = false,
                    destructiveHint = false, idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.WRITE)
    CallToolResult draftAccountConnection(McpTransportContext context,
            @McpToolParam(description = "The system's id (list_systems)") UUID systemId,
            @McpToolParam(required = false, description = NOTE) @Nullable String note) {
        return draft(context, "draft_account_connection", companyId -> new Drafted(new ClientDrafts.Change(
                DraftKind.CONNECT_ACCOUNT, null, note, new Body().put("systemId", systemId).node, List.of()), null));
    }

    // ---- the drafts ------------------------------------------------------------------------------------------------

    @McpTool(name = "list_drafts", title = "List the drafts for the person",
            description = """
                    The changes drafted for the person through their AI clients, oldest first: every one that waits \
                    (PROPOSED), and the newest that they applied (APPLIED, with objectId, the agent or trigger it \
                    made or changed) or discarded. Read it to learn what became of a draft.""",
            annotations = @McpAnnotations(title = "List drafts", readOnlyHint = true, destructiveHint = false,
                    idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.READ)
    CallToolResult listDrafts(McpTransportContext context) {
        return invoker.call(context, "list_drafts", companyId -> {
            JsonNode structured = invoker.structured(drafts.list(companyId));
            return ToolInvoker.result(structured, DraftRenderings.drafts(structured, linkOf(companyId, null)));
        });
    }

    @McpTool(name = "discard_draft", title = "Withdraw a draft",
            description = """
                    Withdraws a draft that waits for the person (PROPOSED), when it is wrong or a better one replaces \
                    it: a draft never changes, so draft it again and withdraw the old one. Only drafts of the \
                    person's AI clients.""",
            annotations = @McpAnnotations(title = "Withdraw a draft", readOnlyHint = false, destructiveHint = true,
                    idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.WRITE)
    CallToolResult discardDraft(McpTransportContext context,
            @McpToolParam(description = "The draft's id (list_drafts)") UUID draftId) {
        return invoker.write(context, "discard_draft", companyId -> drafts.withdraw(companyId, draftId),
                draft -> "Withdrawn: the draft " + Renderings.s(draft, "id") + " no longer waits for the person.");
    }

    // ---- what a draft names ----------------------------------------------------------------------------------------

    @McpTool(name = "get_trigger_choices", title = "Whose accounts and budget a trigger may use",
            description = """
                    For a trigger of an agent, with this source system: whose accounts and budget its runs may use \
                    (runAs of draft_trigger). Each of the person and the service accounts they may use, with the \
                    account it has on every system the trigger needs (OK, RECONNECT, NONE, NOT_NEEDED) and its budget \
                    with the models it may use. A NONE or RECONNECT of the person's own: draft_account_connection.""",
            annotations = @McpAnnotations(title = "Get a trigger's choices", readOnlyHint = true,
                    destructiveHint = false, idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.READ)
    CallToolResult getTriggerChoices(McpTransportContext context,
            @McpToolParam(description = AGENT) String agent,
            @McpToolParam(required = false, description = "The source system's id; none for a SCHEDULE") @Nullable UUID systemId) {
        return invoker.read(context, "get_trigger_choices",
                companyId -> triggers.choices(companyId, references.agent(companyId, agent), systemId),
                DraftRenderings::choices);
    }

    @McpTool(name = "list_groups", title = "List the company's groups",
            description = """
                    The company's groups by name, each with its id and how many members it has: to share a drafted \
                    agent with (shareGroupIds) or as a trigger's team (teamGroupId). Page with cursor and \
                    nextCursor.""",
            annotations = @McpAnnotations(title = "List groups", readOnlyHint = true, destructiveHint = false,
                    idempotentHint = true, openWorldHint = false))
    @ToolScope(ApiScope.READ)
    CallToolResult listGroups(McpTransportContext context,
            @McpToolParam(required = false, description = "The nextCursor of the previous page; leave out for the first page") @Nullable String cursor,
            @McpToolParam(required = false, description = "Groups per page, 1 to 200; 50 when left out") @Nullable Integer limit) {
        return invoker.read(context, "list_groups", companyId -> groups.list(companyId, limit, cursor),
                DraftRenderings::groups);
    }

    // ---- helpers ---------------------------------------------------------------------------------------------------

    private static final String NOTE = "Why, in your words, for the person who reviews it; at most 2000 characters";

    private static final String AGENT = "The agent's id (a UUID) or its handle (dev or @dev)";

    /** What a tool drafts, and for a new trigger what its save would make. */
    private record Drafted(ClientDrafts.Change change, @Nullable TriggerPreview preview) {
    }

    private static Drafted changeOf(DraftKind kind, @Nullable UUID targetId, @Nullable String note, Body body) {
        return new Drafted(new ClientDrafts.Change(kind, targetId, note, body.node, List.of()), null);
    }

    private CallToolResult draft(McpTransportContext context, String tool, Function<UUID, Drafted> drafted) {
        return invoker.writes(context, tool, companyId -> {
            Drafted made = drafted.apply(companyId);
            ClientDrafts.Proposed proposed = drafts.propose(companyId, clientName(), made.change());
            String link = linkOf(companyId, proposed.draft().getId());
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("draft", proposed.draft());
            result.put("link", link);
            if (made.preview() != null) {
                result.put("preview", made.preview());
            }
            JsonNode structured = invoker.structured(result);
            return ToolInvoker.result(structured, DraftRenderings.drafted(structured, proposed.made()));
        });
    }

    private String clientName() {
        return BearerGrantHolder.current().flatMap(clients::nameOf).orElse("AI client");
    }

    /** The drafts' page in the app, or one draft on it. */
    private String linkOf(UUID companyId, @Nullable UUID draftId) {
        return properties.publicBaseUrl() + "/c/" + companyId + "/drafts" + (draftId != null ? "/" + draftId : "");
    }

    private static TriggerChoice choice(List<TriggerChoice> choices, @Nullable UUID runAs) {
        return choices.stream()
            .filter(choice -> runAs != null ? runAs.equals(choice.getPrincipalId())
                    : choice.getKind() == TriggerChoice.KindEnum.MEMBER)
            .findFirst()
            .orElseThrow(() -> ApiException.validation(runAs != null ? "runAs is not a principal the person may use "
                    + "for this trigger: take one of get_trigger_choices"
                    : "The person cannot pay for a trigger of this agent"));
    }

    /** A row for each system the choice has an account on, as the editor fills them. */
    private static List<Map<String, Object>> accounts(TriggerChoice choice) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (TriggerChoiceSystem system : choice.getSystems()) {
            if (system.getAccountId() != null && system.getStatus() != TriggerChoiceSystem.StatusEnum.NONE) {
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("systemId", system.getSystemId());
                row.put("accountId", system.getAccountId());
                row.put("holderPrincipalId", choice.getPrincipalId());
                rows.add(row);
            }
        }
        return rows;
    }

    private TriggerCreateRequest request(ObjectNode body) {
        try {
            return json.treeToValue(body, TriggerCreateRequest.class);
        }
        catch (JacksonException ex) {
            throw ApiException.validation("The trigger cannot be read: " + ex.getOriginalMessage());
        }
    }

    /** A request's body, of the fields that were given. */
    private final class Body {

        private final ObjectNode node = json.createObjectNode();

        Body put(String field, @Nullable Object value) {
            if (value != null) {
                JsonNode tree = value instanceof JsonNode already ? already : json.valueToTree(value);
                node.set(field, tree);
            }
            return this;
        }
    }
}
