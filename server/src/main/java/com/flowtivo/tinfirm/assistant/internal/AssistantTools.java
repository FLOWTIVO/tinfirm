package com.flowtivo.tinfirm.assistant.internal;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import com.flowtivo.tinfirm.account.AccountInfo;
import com.flowtivo.tinfirm.account.Accounts;
import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.AgentReads;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.agent.BuiltInAgents;
import com.flowtivo.tinfirm.agent.EffectiveSettings;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.conversation.ServerTools;
import com.flowtivo.tinfirm.identity.UserDirectory;
import com.flowtivo.tinfirm.identity.UserSummary;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.run.ActiveRun;
import com.flowtivo.tinfirm.run.RunReads;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.runner.RunnerMessages;
import com.flowtivo.tinfirm.shared.api.model.AgentPage;
import com.flowtivo.tinfirm.shared.api.model.ExternalSystemPage;
import com.flowtivo.tinfirm.shared.api.model.TriggerPage;
import com.flowtivo.tinfirm.shared.security.ActorAuthentication;
import com.flowtivo.tinfirm.shared.security.AuthenticatedUser;
import com.flowtivo.tinfirm.shared.tenant.TenantContext;
import com.flowtivo.tinfirm.shared.tenant.TenantContextHolder;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.system.SystemReads;
import com.flowtivo.tinfirm.trigger.TriggerReads;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The Setup assistant's tools (ADR-0127), which Tinfirm answers itself ({@link ServerTools}): listed only in a
 * personal conversation with the company's Setup assistant, and answered as the conversation's person, with what
 * they see through the REST API's own reads ({@code AgentReads}, {@code TriggerReads}, {@code SystemReads}) and no
 * more. {@code overview}, {@code find}, {@code inspect}, {@code readiness} and {@code docs} read; {@code draft} stores
 * a proposal ({@link DraftChecks}, {@link DraftService}), idempotent by its run and request id; {@code discard}
 * withdraws one. None writes an agent, trigger, system or account: the person applies a draft in the app.
 */
@Component
class AssistantTools implements ServerTools {

    private static final Logger log = LoggerFactory.getLogger(AssistantTools.class);

    static final String OVERVIEW = "overview";

    static final String FIND = "find";

    static final String INSPECT = "inspect";

    static final String READINESS = "readiness";

    static final String DOCS = "docs";

    static final String DRAFT = "draft";

    static final String DISCARD = "discard";

    private static final Set<String> NAMES = Set.of(OVERVIEW, FIND, INSPECT, READINESS, DOCS, DRAFT, DISCARD);

    static final String INVALID_REQUEST = "INVALID_REQUEST";

    static final String RUN_NOT_ACTIVE = "RUN_NOT_ACTIVE";

    static final String CONVERSATION_ENDED = "CONVERSATION_ENDED";

    static final String UNKNOWN_TOOL = "UNKNOWN_TOOL";

    /** The most items a list of {@code overview} or {@code find} shows. */
    static final int LIST = 50;

    /** The page size {@code find} reads, and the most pages it reads: up to 5,000 objects of a kind. */
    static final int FIND_PAGE = 200;

    static final int FIND_PAGES = 25;

    /** The longest answer, in characters: a tool's result is kept short for the model's context. */
    static final int MAX_ANSWER = 60_000;

    private static final JsonMapper SCHEMAS = JsonMapper.builder().build();

    private static final JsonNode NO_ARGUMENTS = SCHEMAS.readTree("""
            {"type":"object","additionalProperties":false,"properties":{}}""");

    private static final JsonNode FIND_SCHEMA = SCHEMAS.readTree("""
            {"type":"object","additionalProperties":false,"required":["kind","query"],"properties":{
            "kind":{"type":"string","enum":["agent","trigger","system"]},
            "query":{"type":"string","minLength":1,"maxLength":100,"description":"Words of its name or handle"}}}""");

    private static final JsonNode INSPECT_SCHEMA = SCHEMAS.readTree("""
            {"type":"object","additionalProperties":false,"required":["kind","id"],"properties":{
            "kind":{"type":"string","enum":["agent","trigger","system"]},
            "id":{"type":"string","format":"uuid"}}}""");

    private static final JsonNode READINESS_SCHEMA = SCHEMAS.readTree("""
            {"type":"object","additionalProperties":false,"required":["agentId"],"properties":{
            "agentId":{"type":"string","format":"uuid"}}}""");

    private static final JsonNode DOCS_SCHEMA = SCHEMAS.readTree("""
            {"type":"object","additionalProperties":false,"required":["query"],"properties":{
            "query":{"type":"string","minLength":1,"maxLength":200,"description":"What to look up, in a few words"}}}""");

    private static final JsonNode DRAFT_SCHEMA = SCHEMAS.readTree("""
            {"type":"object","additionalProperties":false,"required":["kind","title","body"],"properties":{
            "kind":{"type":"string","enum":["AGENT","TRIGGER","PERSONAL_SERVER","CONNECT_ACCOUNT"]},
            "title":{"type":"string","minLength":1,"maxLength":200,"description":"What it does, in a few words"},
            "note":{"type":"string","maxLength":2000,"description":"Why, and what the person should check"},
            "body":{"type":"object","description":"AGENT: createAgent's request. TRIGGER: createTrigger's request; \
            agentId may be draft:<id> of an AGENT draft of this conversation. PERSONAL_SERVER: createSystem's \
            request, kind MCP, personal true. CONNECT_ACCOUNT: {\\"systemId\\": id}"},
            "dependsOn":{"type":"array","maxItems":10,"items":{"type":"string","format":"uuid"},\
            "description":"Drafts of this conversation to apply first"}}}""");

    private static final JsonNode DISCARD_SCHEMA = SCHEMAS.readTree("""
            {"type":"object","additionalProperties":false,"required":["draftId"],"properties":{
            "draftId":{"type":"string","format":"uuid"}}}""");

    private final Conversations conversations;

    private final Principals principals;

    private final UserDirectory users;

    private final RunReads runs;

    private final AgentReads agents;

    private final Agents agentInfos;

    private final TriggerReads triggers;

    private final SystemReads systems;

    private final Accounts accounts;

    private final DocsIndex docs;

    private final DraftService drafts;

    private final DraftChecks checks;

    private final SystemTransactions transactions;

    private final TransactionTemplate readOnly;

    private final JsonMapper json;

    AssistantTools(Conversations conversations, Principals principals, UserDirectory users, RunReads runs,
            AgentReads agents, Agents agentInfos, TriggerReads triggers, SystemReads systems, Accounts accounts, DocsIndex docs,
            DraftService drafts, DraftChecks checks, SystemTransactions transactions,
            PlatformTransactionManager transactionManager, JsonMapper json) {
        this.conversations = conversations;
        this.principals = principals;
        this.users = users;
        this.runs = runs;
        this.agents = agents;
        this.agentInfos = agentInfos;
        this.triggers = triggers;
        this.systems = systems;
        this.accounts = accounts;
        this.docs = docs;
        this.drafts = drafts;
        this.checks = checks;
        this.transactions = transactions;
        this.readOnly = new TransactionTemplate(transactionManager);
        this.readOnly.setReadOnly(true);
        this.json = json;
    }

    // ---- ServerTools ------------------------------------------------------------------------------------------------

    /**
     * A person's conversation started in the app and held in its thread, where its drafts are applied (ADR-0127):
     * the only one the tools are offered in and answer. A trigger's, a client's (the MCP endpoint, an add-in) and a
     * chat's direct message's are not, should one exist with the assistant: their start refuses it.
     */
    private static boolean inApp(ConversationInfo conversation) {
        return !conversation.triggered() && conversation.personPrincipalId() != null
                && conversation.origin() == ConversationInfo.Origin.APP
                && conversation.place() == ConversationInfo.Place.TINFIRM_THREAD;
    }

    @Override
    public List<RunnerMessages.ToolSpec> specs(ConversationInfo conversation, EffectiveSettings settings) {
        if (!inApp(conversation) || !BuiltInAgents.SETUP.equals(settings.agent().agent().builtinKey())) {
            return List.of();
        }
        RunnerMessages.ToolReplay safe = RunnerMessages.ToolReplay.SAFE;
        return List.of(
                new RunnerMessages.ToolSpec(OVERVIEW, "What the person has and may use in Tinfirm: who they are, "
                        + "the agents they see, their triggers, the systems and their accounts. Start here.",
                        NO_ARGUMENTS, safe),
                new RunnerMessages.ToolSpec(FIND, "Find agents, triggers or systems the person sees by words of "
                        + "their name or handle.", FIND_SCHEMA, safe),
                new RunnerMessages.ToolSpec(INSPECT, "One agent, trigger or system in full, as the person sees it; "
                        + "a trigger with its last firings, a system with its tools.", INSPECT_SCHEMA, safe),
                new RunnerMessages.ToolSpec(READINESS, "Whether an agent is ready for the person: who would pay, how "
                        + "each system would bind, and whether a runner host could run it.", READINESS_SCHEMA, safe),
                new RunnerMessages.ToolSpec(DOCS, "Search Tinfirm's documentation; answers the best sections with "
                        + "their links.", DOCS_SCHEMA, safe),
                new RunnerMessages.ToolSpec(DRAFT, "Propose one change for the person to apply in the app, or "
                        + "discard: the body of the request Tinfirm's editor sends. Never put a secret in it.",
                        DRAFT_SCHEMA, safe),
                new RunnerMessages.ToolSpec(DISCARD, "Withdraw a draft you proposed that the person has not "
                        + "applied.", DISCARD_SCHEMA, safe));
    }

    @Override
    public boolean handles(String name) {
        return NAMES.contains(name);
    }

    @Override
    public RunnerMessages.RunRequestAck call(ActiveRun run, UUID requestId, String name, JsonNode arguments) {
        Caller caller;
        try {
            caller = transactions.inCompany(run.companyId(), () -> caller(run));
        }
        catch (Refusal refusal) {
            return rejected(run, requestId, refusal.code, refusal.getMessage());
        }
        try {
            return asPerson(caller, () -> switch (name) {
                case OVERVIEW -> done(run, requestId, overview(caller));
                case FIND -> done(run, requestId, find(caller, arguments));
                case INSPECT -> done(run, requestId, inspect(caller, arguments));
                case READINESS -> done(run, requestId, readiness(caller, arguments));
                case DOCS -> done(run, requestId, docs(arguments));
                case DRAFT -> draft(run, requestId, caller, arguments);
                case DISCARD -> done(run, requestId, discard(run, caller, arguments));
                default -> rejected(run, requestId, UNKNOWN_TOOL, "There is no tool " + name + ".");
            });
        }
        catch (Refusal refusal) {
            return rejected(run, requestId, refusal.code, refusal.getMessage());
        }
        catch (ApiException ex) {
            // What the person may not see or do, as the REST API says it: the agent reads the reason.
            return error(run, requestId, ex.getMessage());
        }
        catch (RuntimeException ex) {
            log.warn("The Setup assistant's tool {} failed in run {}", name, run.runId(), ex);
            return error(run, requestId, "The tool failed in Tinfirm; try again, or tell the person.");
        }
    }

    // ---- the caller ------------------------------------------------------------------------------------------------

    /** The conversation and its person, as the tools act. */
    record Caller(ConversationInfo conversation, UUID principalId, AuthenticatedUser user) {

        UUID companyId() {
            return conversation.companyId();
        }
    }

    /** A call refused before the tool ran, with the platform request's code. */
    static final class Refusal extends RuntimeException {

        private final String code;

        Refusal(String code, String message) {
            super(message, null, false, false);
            this.code = code;
        }
    }

    /** The run's conversation and its person, read as SYSTEM in the run's company. */
    private Caller caller(ActiveRun run) {
        ConversationInfo conversation = conversations.find(run.companyId(), run.conversationId())
            .orElseThrow(() -> new Refusal(RUN_NOT_ACTIVE, "The run is not active."));
        if (!conversation.open()) {
            throw new Refusal(CONVERSATION_ENDED, "The conversation ended, so nothing more runs in it.");
        }
        boolean assistant = agentInfos.find(run.companyId(), conversation.agentId())
            .map(AgentInfo::builtinKey)
            .filter(BuiltInAgents.SETUP::equals)
            .isPresent();
        if (!assistant || !inApp(conversation)) {
            throw new Refusal(UNKNOWN_TOOL, "There is no tool of this name in this conversation. The tools you can "
                    + "call are those your tool list shows.");
        }
        PrincipalInfo principal = principals.find(run.companyId(), conversation.personPrincipalId())
            .filter(PrincipalInfo::active)
            .orElseThrow(() -> new Refusal(RUN_NOT_ACTIVE, "The conversation's person no longer acts here."));
        UserSummary user = Optional.ofNullable(principal.userId())
            .flatMap(users::findById)
            .filter(UserSummary::active)
            .orElseThrow(() -> new Refusal(RUN_NOT_ACTIVE, "The conversation's person no longer acts here."));
        // As a member only: an instance admin's break-glass reaches no further through the assistant.
        return new Caller(conversation, principal.id(),
                new AuthenticatedUser(user.id(), user.email(), user.displayName(), false));
    }

    /** The work as the conversation's person: their authentication, and their tenant context in the company. */
    private <T> T asPerson(Caller caller, Supplier<T> work) {
        SecurityContext previous = SecurityContextHolder.getContext();
        SecurityContext own = SecurityContextHolder.createEmptyContext();
        own.setAuthentication(new ActorAuthentication(caller.user()));
        SecurityContextHolder.setContext(own);
        try (TenantContextHolder.Scope ignored = TenantContextHolder
            .open(TenantContext.forUser(caller.user().id(), false).withCompany(caller.companyId()))) {
            return work.get();
        }
        finally {
            SecurityContextHolder.setContext(previous);
        }
    }

    // ---- the reads -------------------------------------------------------------------------------------------------

    private String overview(Caller caller) {
        UUID companyId = caller.companyId();
        ObjectNode answer = json.createObjectNode();
        ObjectNode you = answer.putObject("you");
        you.put("name", caller.user().displayName());
        you.put("principalId", caller.principalId().toString());
        answer.set("agents", slim(json.valueToTree(agents.list(companyId, null, LIST, null).getItems()),
                "id", "name", "handle", "description", "builtIn", "status", "ownerName", "usableByMe",
                "editableByMe", "wideningPending"));
        answer.set("myTriggers", slim(json.valueToTree(triggers.list(companyId,
                new TriggerReads.Filter(null, null, caller.principalId(), null, null, null), LIST, null).getItems()),
                "id", "name", "sentence", "source", "systemName", "agentName", "status", "pausedReason",
                "waitingReason", "lastFiring"));
        answer.set("systems", slim(json.valueToTree(systems.list(companyId, LIST, null).getItems()),
                "id", "name", "handle", "kind", "baseUrl", "personal", "status", "lastError", "paused",
                "oauthAvailable", "accountsRequired"));
        List<AccountInfo> mine = readOnly.execute(status -> accounts.ofPrincipal(companyId, caller.principalId()));
        ArrayNode accountsNode = answer.putArray("myAccounts");
        for (AccountInfo account : mine != null ? mine : List.<AccountInfo>of()) {
            ObjectNode item = accountsNode.addObject();
            item.put("id", account.id().toString());
            item.put("systemId", account.systemId().toString());
            item.put("kind", account.kind().name());
            item.put("status", account.status().name());
            item.put("enabled", account.enabled());
            if (account.externalLogin() != null) {
                item.put("login", account.externalLogin());
            }
        }
        ArrayNode draftsNode = answer.putArray("draftsInThisConversation");
        transactions.inCompany(companyId, () -> drafts.drafts(companyId, caller.conversation().id()))
            .forEach(row -> draftsNode.addObject()
                .put("id", row.id().toString())
                .put("kind", row.kind().name())
                .put("title", row.title())
                .put("state", row.state().name())
                .put("objectId", row.objectId() != null ? row.objectId().toString() : null));
        return text(answer);
    }

    private String find(Caller caller, JsonNode arguments) {
        String kind = required(arguments, "kind");
        if (!Set.of("agent", "trigger", "system").contains(kind)) {
            throw new Refusal(INVALID_REQUEST, "kind is agent, trigger or system.");
        }
        String query = required(arguments, "query").toLowerCase(Locale.ROOT).strip();
        UUID companyId = caller.companyId();
        ArrayNode found = json.createArrayNode();
        // Page by page, as the person sees them, until enough match or FIND_PAGES pages were read.
        String cursor = null;
        for (int page = 0; page < FIND_PAGES && found.size() < LIST; page++) {
            Slice slice = findPage(companyId, kind, cursor);
            for (JsonNode item : slice.items()) {
                String name = item.path("name").asString("").toLowerCase(Locale.ROOT);
                String handle = item.path("handle").asString("").toLowerCase(Locale.ROOT);
                if ((name.contains(query) || handle.contains(query)) && found.size() < LIST) {
                    found.add(item);
                }
            }
            cursor = slice.next();
            if (cursor == null) {
                break;
            }
        }
        return found.isEmpty() ? "Nothing the person sees matches " + query + "." : text(found);
    }

    /** One page of the objects of a kind that {@code find} searches, slimmed, and the next page's cursor. */
    private record Slice(ArrayNode items, @Nullable String next) {
    }

    private Slice findPage(UUID companyId, String kind, @Nullable String cursor) {
        return switch (kind) {
            case "agent" -> {
                AgentPage page = agents.list(companyId, null, FIND_PAGE, cursor);
                yield new Slice(slim(json.valueToTree(page.getItems()), "id", "name", "handle", "description",
                        "builtIn", "status", "usableByMe", "editableByMe"), page.getNextCursor());
            }
            case "trigger" -> {
                TriggerPage page = triggers.list(companyId, new TriggerReads.Filter(null, null, null, null, null,
                        null), FIND_PAGE, cursor);
                yield new Slice(slim(json.valueToTree(page.getItems()), "id", "name", "sentence", "agentName",
                        "systemName", "status", "authorName"), page.getNextCursor());
            }
            default -> {
                ExternalSystemPage page = systems.list(companyId, FIND_PAGE, cursor);
                yield new Slice(slim(json.valueToTree(page.getItems()), "id", "name", "handle", "kind", "personal",
                        "status"), page.getNextCursor());
            }
        };
    }

    private String inspect(Caller caller, JsonNode arguments) {
        String kind = required(arguments, "kind");
        UUID id = uuid(arguments, "id");
        UUID companyId = caller.companyId();
        return switch (kind) {
            case "agent" -> text(json.valueToTree(agents.get(companyId, id)));
            case "trigger" -> {
                ObjectNode answer = json.createObjectNode();
                answer.set("trigger", json.valueToTree(triggers.get(companyId, id)));
                answer.set("lastFirings", json.valueToTree(triggers.firings(companyId, id, 5, null).getItems()));
                yield text(answer);
            }
            case "system" -> {
                ObjectNode answer = json.createObjectNode();
                answer.set("system", pick(json.valueToTree(systems.get(companyId, id)), "id", "name", "handle",
                        "kind", "baseUrl", "personal", "status", "lastError", "lastTest", "paused", "oauthAvailable",
                        "authHeader", "accountsRequired", "receivesData", "pollIntervalSeconds"));
                answer.set("tools", json.valueToTree(systems.tools(companyId, id)));
                yield text(answer);
            }
            default -> throw new Refusal(INVALID_REQUEST, "kind is agent, trigger or system.");
        };
    }

    private String readiness(Caller caller, JsonNode arguments) {
        return text(json.valueToTree(agents.readiness(caller.companyId(), uuid(arguments, "agentId"))));
    }

    private String docs(JsonNode arguments) {
        String query = required(arguments, "query");
        List<DocsIndex.Hit> hits = docs.search(query, 5);
        if (hits.isEmpty()) {
            return docs.size() == 0 ? "This server has no documentation bundled; see https://docs.tinfirm.com/."
                    : "No section of the documentation matches; try other words.";
        }
        StringBuilder text = new StringBuilder("Sections of Tinfirm's documentation (link the one you use):");
        for (DocsIndex.Hit hit : hits) {
            text.append("\n\n## ").append(hit.heading()).append("\n").append(hit.url()).append("\n\n")
                .append(hit.excerpt());
        }
        return text.toString();
    }

    // ---- drafts ----------------------------------------------------------------------------------------------------

    private RunnerMessages.RunRequestAck draft(ActiveRun run, UUID requestId, Caller caller, JsonNode arguments) {
        UUID companyId = caller.companyId();
        ConversationInfo conversation = caller.conversation();
        // A request sent again (a reconnect, another replica): the draft its first one stored, before any check.
        Optional<DraftStore.Row> known = transactions.inCompany(companyId,
                () -> drafts.drafts(companyId, conversation.id())
                    .stream()
                    .filter(row -> row.runId().equals(run.runId()) && row.requestId().equals(requestId))
                    .findFirst());
        if (known.isPresent()) {
            return done(run, requestId, proposed(known.get()));
        }
        DraftStore.Kind kind;
        try {
            kind = DraftStore.Kind.valueOf(required(arguments, "kind"));
        }
        catch (IllegalArgumentException ex) {
            throw new Refusal(INVALID_REQUEST, "kind is AGENT, TRIGGER, PERSONAL_SERVER or CONNECT_ACCOUNT.");
        }
        String title = required(arguments, "title").strip();
        if (title.length() > 200) {
            throw new Refusal(INVALID_REQUEST, "title has at most 200 characters.");
        }
        String note = optional(arguments, "note");
        if (note != null && note.length() > 2000) {
            throw new Refusal(INVALID_REQUEST, "note has at most 2000 characters.");
        }
        JsonNode body = arguments.get("body");
        if (body == null || !body.isObject()) {
            throw new Refusal(INVALID_REQUEST, "body is the request's JSON object.");
        }
        List<UUID> dependsOn = new ArrayList<>();
        JsonNode depends = arguments.get("dependsOn");
        if (depends != null && !depends.isNull()) {
            if (!depends.isArray()) {
                throw new Refusal(INVALID_REQUEST, "dependsOn is a list of draft ids.");
            }
            for (JsonNode id : depends) {
                dependsOn.add(uuidOf(id.asString(""), "dependsOn"));
            }
        }
        if (transactions.inCompany(companyId, () -> drafts.proposed(companyId, conversation.id()))
                >= DraftStore.MAX_PER_CONVERSATION) {
            throw new Refusal(INVALID_REQUEST, "The conversation holds " + DraftStore.MAX_PER_CONVERSATION
                    + " open drafts: wait until the person applies or discards some.");
        }
        DraftChecks.Checked checked;
        try {
            // One read-only transaction as the person: the ids the body names as they see them, the vault's scan.
            checked = Objects.requireNonNull(readOnly.execute(status -> checks.check(conversation, kind,
                    title, note, (ObjectNode) body, dependsOn, id -> drafts.draftOf(conversation, id))));
        }
        catch (DraftChecks.Refused refused) {
            throw new Refusal(INVALID_REQUEST, refused.getMessage() + " Nothing was proposed.");
        }
        DraftService.Proposed proposed;
        try {
            proposed = whileRunning(run, () -> drafts.propose(conversation, run.runId(), requestId,
                    new DraftService.Proposal(kind, title, note, checked.body(), checked.dependsOn())));
        }
        catch (DraftService.Full full) {
            throw new Refusal(INVALID_REQUEST, "The conversation holds " + DraftStore.MAX_PER_CONVERSATION
                    + " open drafts: wait until the person applies or discards some.");
        }
        return done(run, requestId, proposed(proposed.draft()));
    }

    private static String proposed(DraftStore.Row row) {
        return "Proposed as draft " + row.id() + " (" + row.state().name().toLowerCase(Locale.ROOT) + "). The person "
                + "sees it in the conversation and applies or discards it there; tell them what it does, and do not "
                + "say it is done before they applied it.";
    }

    private String discard(ActiveRun run, Caller caller, JsonNode arguments) {
        UUID draftId = uuid(arguments, "draftId");
        Optional<DraftStore.Row> row = whileRunning(run, () -> drafts.withdraw(caller.conversation(), draftId));
        if (row.isEmpty()) {
            return "There is no draft " + draftId + " in this conversation.";
        }
        return switch (row.get().state()) {
            case DISCARDED -> "The draft " + draftId + " is discarded.";
            case APPLIED -> "The person applied the draft " + draftId + " already; it made " + row.get().objectId()
                    + ". Propose a new draft to change it.";
            case PROPOSED -> "The draft " + draftId + " is still proposed.";
        };
    }

    // ---- helpers ---------------------------------------------------------------------------------------------------

    /**
     * A write of the run, in one transaction with the check that the run still runs at its epoch, as memory's writes
     * are ({@code MemoryTools.journaled}): a run cancelled or taken over since the request's gate writes nothing
     * ({@code RUN_NOT_ACTIVE}). The reads need no such check: they read what the person sees, for a run whose answer
     * then goes nowhere.
     */
    private <T> T whileRunning(ActiveRun run, Supplier<T> write) {
        return transactions.inCompany(run.companyId(), () -> {
            boolean running = runs.find(run.companyId(), run.runId())
                .filter(found -> found.status() == RunStatus.RUNNING && found.epoch() == run.epoch())
                .isPresent();
            if (!running) {
                throw new Refusal(RUN_NOT_ACTIVE, "The run is not active.");
            }
            return write.get();
        });
    }

    /** Each object of the array, or the object itself, with only the fields named. */
    private ArrayNode slim(JsonNode items, String... fields) {
        ArrayNode slimmed = json.createArrayNode();
        if (items.isArray()) {
            items.forEach(item -> slimmed.add(pick(item, fields)));
        }
        return slimmed;
    }

    private ObjectNode pick(JsonNode item, String... fields) {
        ObjectNode picked = json.createObjectNode();
        for (String field : fields) {
            JsonNode value = item.get(field);
            if (value != null && !value.isNull()) {
                picked.set(field, value);
            }
        }
        return picked;
    }

    private String text(JsonNode node) {
        String text = json.writerWithDefaultPrettyPrinter().writeValueAsString(node);
        return text.length() <= MAX_ANSWER ? text
                : text.substring(0, MAX_ANSWER) + "\n… (cut: ask for less, with find or inspect)";
    }

    private static String required(JsonNode arguments, String field) {
        String value = optional(arguments, field);
        if (value == null) {
            throw new Refusal(INVALID_REQUEST, "Give " + field + ".");
        }
        return value;
    }

    private static @Nullable String optional(JsonNode arguments, String field) {
        JsonNode node = arguments.get(field);
        return node != null && node.isString() && !node.asString().isBlank() ? node.asString() : null;
    }

    private static UUID uuid(JsonNode arguments, String field) {
        return uuidOf(required(arguments, field), field);
    }

    private static UUID uuidOf(String text, String field) {
        try {
            return UUID.fromString(text.strip());
        }
        catch (IllegalArgumentException ex) {
            throw new Refusal(INVALID_REQUEST, field + " is an id, such as 0b4f3c1e-…: " + text);
        }
    }

    private static RunnerMessages.RunRequestAck done(ActiveRun run, UUID requestId, String text) {
        return RunnerMessages.RunRequestAck.done(run.runId(), requestId,
                RunnerMessages.ToolResult.text(text, null, false), null);
    }

    private static RunnerMessages.RunRequestAck error(ActiveRun run, UUID requestId, String text) {
        return RunnerMessages.RunRequestAck.done(run.runId(), requestId,
                RunnerMessages.ToolResult.text(text, null, true), null);
    }

    private static RunnerMessages.RunRequestAck rejected(ActiveRun run, UUID requestId, String code,
            String message) {
        return RunnerMessages.RunRequestAck.rejected(run.runId(), requestId, code, message);
    }
}
