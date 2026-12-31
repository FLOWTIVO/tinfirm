package com.flowtivo.tinfirm.mcp;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.chat.ChatTestBench;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.McpStub;
import com.flowtivo.tinfirm.support.TenantSql;

import io.modelcontextprotocol.client.McpClient;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.client.transport.HttpClientStreamableHttpTransport;
import io.modelcontextprotocol.spec.McpSchema;
import io.modelcontextprotocol.spec.McpSchema.CallToolRequest;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import io.modelcontextprotocol.spec.McpSchema.TextContent;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The MCP endpoint's draft tools (ADR-0132) through the MCP Java SDK's client: an AI client drafts an agent, a trigger
 * for it and changes, which wait for its person alone in the app and in their inbox and change nothing until the person
 * applies them; what a draft may not hold or name is refused with the reason and stores nothing; only the person reads,
 * applies, discards and restores a draft; at most a hundred wait for a person; a Viewer drafts nothing, and a member's
 * drafts go when they leave. The scope and the tenant test of every tool are
 * {@link McpConversationToolsIntegrationTest}'s.
 */
class McpDraftToolsIntegrationTest extends ChatTestBench {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void aClientDraftsAnAgentAndItsTriggerAndOnlyThePersonAppliesThem() {
        Bench bench = bench(true);
        String logs = logs(bench);
        try (McpSyncClient client = connect(bench.id(), token(bench.member(), "My laptop", "WRITE"))) {
            int agents = ids(ok(call(client, "list_agents", Map.of("usable", false)))).size();
            Map<String, Object> asked = Map.of("name", "Log analyst", "instructions", "Read the logs.", "systems",
                    List.of(Map.of("systemId", logs, "tools", List.of(Map.of("name", "query_logs", "mode", "ASK")))),
                    "note", "It answers questions about the logs.");
            CallToolResult drafted = call(client, "draft_agent", asked);
            JsonNode agent = ok(drafted).get("draft");
            String agentDraft = agent.get("id").asString();
            assertThat(agent.get("kind").asString()).isEqualTo("AGENT");
            assertThat(agent.get("source").asString()).isEqualTo("CLIENT");
            assertThat(agent.get("clientName").asString()).isEqualTo("My laptop");
            assertThat(agent.get("title").asString()).isEqualTo("Log analyst");
            assertThat(agent.get("body").get("runtimes").get(0).asString()).isEqualTo("CLAUDE_CODE");
            assertThat(agent.get("body").get("systems").get(0).get("tools").get(0).get("mode").asString())
                .isEqualTo("ASK");
            String link = ok(drafted).get("link").asString();
            assertThat(link).endsWith("/c/" + bench.id() + "/drafts/" + agentDraft);
            assertThat(text(drafted)).contains("Nothing changed in Tinfirm yet").contains(link);
            // Nothing was made, and a second call with the same change answers the first draft.
            assertThat(ids(ok(call(client, "list_agents", Map.of("usable", false))))).hasSize(agents);
            CallToolResult again = call(client, "draft_agent", asked);
            assertThat(ok(again).get("draft").get("id").asString()).isEqualTo(agentDraft);
            assertThat(text(again)).startsWith("This draft waits already");

            // A trigger of the agent that is not made yet: the person pays, its accounts are chosen at the review.
            JsonNode trigger = ok(call(client, "draft_trigger", Map.of("name", "Every morning", "agent",
                    "draft:" + agentDraft, "source", "SCHEDULE", "instruction", "Summarise the night.", "schedule",
                    Map.of("cron", "0 7 * * 1-5", "zone", "Europe/Prague")))).get("draft");
            assertThat(trigger.get("dependsOn").get(0).asString()).isEqualTo(agentDraft);
            assertThat(trigger.get("body").get("payerPrincipalId").asString())
                .isEqualTo(bench.memberPrincipal().toString());
            assertThat(trigger.get("body").get("accounts")).isEmpty();

            // They wait for the member: on the drafts' page, in the inbox, and for nobody else.
            assertThat(ids(bench.member().get(bench.path("/drafts")).json())).containsExactly(agentDraft,
                    trigger.get("id").asString());
            JsonNode inbox = bench.member().get(bench.path("/inbox")).json();
            assertThat(inbox.get("counts").get("drafts").asInt()).isEqualTo(2);
            assertThat(inbox.get("counts").get("notices").asInt()).isZero();
            assertThat(inbox.get("items")).filteredOn(item -> item.get("kind").asString().equals("DRAFTS"))
                .singleElement()
                .satisfies(item -> {
                    assertThat(item.get("drafts").get("clientName").asString()).isEqualTo("My laptop");
                    assertThat(item.get("drafts").get("count").asInt()).isEqualTo(2);
                    assertThat(item.get("drafts").get("firstDraftId").asString()).isEqualTo(agentDraft);
                    assertThat(item.get("dismissible").asBoolean()).isFalse();
                });
            assertThat(text(call(client, "get_inbox", Map.of()))).contains("2 drafts to review")
                .contains("2 drafts from \"My laptop\"");
            assertThat(ids(bench.owner().get(bench.path("/drafts")).json())).isEmpty();
            for (ApiClient other : List.of(bench.owner(), bench.admin())) {
                assertThat(other.get(bench.path("/drafts/" + agentDraft)).status()).isEqualTo(404);
                assertThat(other.post(bench.path("/drafts/" + agentDraft + "/discard"), Map.of()).status())
                    .isEqualTo(404);
                assertThat(other.post(bench.path("/drafts/" + agentDraft + "/restore"), Map.of()).status())
                    .isEqualTo(404);
            }

            // The member applies the agent: the app sends its body, then records the agent it made.
            ApiResponse made = bench.member().post(bench.path("/agents"), JSON.convertValue(agent.get("body"),
                    Map.class));
            assertThat(made.status()).as("%s", made).isEqualTo(201);
            String agentId = made.json().get("id").asString();
            assertThat(bench.member().post(bench.path("/drafts/" + agentDraft + "/applied"), Map.of("objectId",
                    agentId)).json().get("state").asString()).isEqualTo("APPLIED");
            CallToolResult list = call(client, "list_drafts", Map.of());
            assertThat(ok(list).get("items").get(0).get("objectId").asString()).isEqualTo(agentId);
            assertThat(text(list)).contains("2 drafts, 1 waiting").contains("made or changed " + agentId);
            assertThat(error(call(client, "discard_draft", Map.of("draftId", agentDraft))))
                .startsWith("DRAFT_NOT_OPEN");

            // A change of the agent that is there now, as its owner; an OAuth-less second client, by its own name.
            JsonNode change = ok(call(client, "draft_agent_change", Map.of("agent", agentId, "description",
                    "Answers from the logs"))).get("draft");
            assertThat(change.get("targetId").asString()).isEqualTo(agentId);
            assertThat(change.get("targetVersion").asInt()).isEqualTo(1);
            assertThat(change.get("body").size()).isEqualTo(1);
            assertThat(ok(call(client, "draft_agent_hosts", Map.of("agent", agentId, "hosts", List.of(Map.of("host",
                    "docs.example.com"))))).get("draft").get("title").asString()).isEqualTo("Log analyst");
            assertThat(ok(call(client, "draft_agent_systems", Map.of("agent", agentId, "systems", List.of())))
                .get("draft").get("body").get("systems")).isEmpty();
        }

        assertThat(auditEvents(bench.owner(), bench.company(), "draft.created")).hasSize(5)
            .allSatisfy(event -> {
                assertThat(event.get("details").get("clientName").asString()).isEqualTo("My laptop");
                assertThat(event.get("details").has("tokenId")).isTrue();
                assertThat(event.toString()).doesNotContain("Read the logs").doesNotContain("Log analyst");
            });
    }

    @Test
    void aTriggerOfALiveAgentIsCheckedAsItsEditorChecksItBeforeItIsDrafted() {
        Bench bench = bench(true);
        String logs = logs(bench);
        String[] agent = agent(bench.member(), bench, "Analyst", List.of());
        try (McpSyncClient client = connect(bench.id(), token(bench.member(), "Client", "WRITE"))) {
            Map<String, Object> asked = new HashMap<>(Map.of("name", "Nightly", "agent", agent[0], "source",
                    "SCHEDULE", "instruction", "Look at the logs.", "schedule", Map.of("cron", "0 7 * * *", "zone",
                            "Europe/Prague")));
            // A budget's runs name a model: its save would refuse it, so nothing is drafted.
            assertThat(error(call(client, "draft_trigger", asked))).startsWith("MODEL_REQUIRED");
            JsonNode choices = ok(call(client, "get_trigger_choices", Map.of("agent", agent[0])));
            assertThat(choices.get("items")).anySatisfy(choice -> assertThat(choice.get("principalId").asString())
                .isEqualTo(bench.memberPrincipal().toString()));
            asked.put("model", "claude-sonnet-4-5");
            asked.put("schedule", Map.of("cron", "* * * * *", "zone", "Europe/Prague"));
            assertThat(error(call(client, "draft_trigger", asked))).as("every minute").isNotBlank();
            assertThat(ids(ok(call(client, "list_drafts", Map.of())))).isEmpty();

            asked.put("schedule", Map.of("cron", "0 7 * * *", "zone", "Europe/Prague"));
            CallToolResult drafted = call(client, "draft_trigger", asked);
            JsonNode result = ok(drafted);
            assertThat(result.get("draft").get("body").get("agentVersion").asInt()).isEqualTo(1);
            assertThat(result.get("draft").get("body").get("settings").get("model").asString())
                .isEqualTo("claude-sonnet-4-5");
            assertThat(result.get("preview").get("nextFirings")).isNotEmpty();
            assertThat(text(drafted)).contains("Next firings");
            // What the app sends is accepted as it is.
            ApiResponse made = bench.member().post(bench.path("/triggers"), JSON.convertValue(result.get("draft")
                .get("body"), Map.class));
            assertThat(made.status()).as("%s", made).isEqualTo(201);
            String triggerId = made.json().get("id").asString();

            // Its change, by whoever may edit it; nobody else drafts one.
            assertThat(ok(call(client, "draft_trigger_change", Map.of("triggerId", triggerId, "instruction",
                    "Look at the errors."))).get("draft").get("title").asString()).isEqualTo("Nightly");
            assertThat(error(call(client, "draft_trigger_change", Map.of("triggerId", triggerId))))
                .contains("changes nothing");
            assertThat(error(call(client, "draft_trigger", Map.of("name", "Other", "agent", agent[0], "source",
                    "SCHEDULE", "instruction", "x", "runAs", UUID.randomUUID().toString())))).contains("runAs");
            assertThat(ok(call(client, "draft_account_connection", Map.of("systemId", logs))).get("draft")
                .get("body").get("systemId").asString()).isEqualTo(logs);
        }
        // Another member, who may not edit the agent: nothing is drafted for them.
        try (McpSyncClient other = connect(bench.id(), token(join(bench, "MEMBER"), "Client", "WRITE"))) {
            assertThat(error(call(other, "draft_agent_change", Map.of("agent", agent[0], "name", "Mine"))))
                .contains("Nothing was proposed");
            assertThat(ids(ok(call(other, "list_drafts", Map.of())))).isEmpty();
        }
    }

    @Test
    void whatADraftMayNotHoldIsRefusedAndStoresNothing() {
        Bench bench = bench(false);
        String logs = logs(bench);
        try (McpSyncClient client = connect(bench.id(), token(bench.member(), "Client", "WRITE"))) {
            // A field the draft would not hold, in the arguments and inside them.
            assertThat(error(call(client, "draft_agent", Map.of("name", "A", "instructions", "x", "systms",
                    List.of())))).contains("systms");
            assertThat(error(call(client, "draft_agent", Map.of("name", "A", "instructions", "x", "systems",
                    List.of(Map.of("systemId", logs, "tool", "query_logs")))))).contains("tool");
            // An unknown system, a credential in the words, a server with a password in its address.
            assertThat(error(call(client, "draft_agent", Map.of("name", "A", "instructions", "x", "systems",
                    List.of(Map.of("systemId", UUID.randomUUID().toString())))))).startsWith("VALIDATION_FAILED")
                .contains("Nothing was proposed");
            assertThat(error(call(client, "draft_agent", Map.of("name", "A", "instructions", "Use ghp_"
                    + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8")))).contains("credential");
            assertThat(error(call(client, "draft_trigger", Map.of("name", "T", "agent", "draft:" + UUID.randomUUID(),
                    "source", "SCHEDULE", "instruction", "x")))).contains("among the drafts");
            assertThat(error(call(client, "draft_agent", Map.of("name", "A", "instructions", "x", "note",
                    "n".repeat(2001))))).contains("note");
            // What the agent's Save would refuse: a tool its system does not serve, a repository whose code host is
            // not among the systems, a name that is taken.
            assertThat(error(call(client, "draft_agent", Map.of("name", "A", "instructions", "x", "systems",
                    List.of(Map.of("systemId", logs, "tools", List.of(Map.of("name", "drop_logs", "mode", "ASK"))))))))
                .contains("does not serve the tool drop_logs").contains("Nothing was proposed");
            UUID git = createSystem(bench.owner(), bench.company(), unique("Git"), "GIT", null, false);
            String repository = bench.owner().post(bench.path("/systems/" + git + "/repositories"), Map.of("url",
                    "https://git.example.test/acme/shop")).json().get("id").asString();
            Map<String, Object> reader = new HashMap<>(Map.of("name", "A", "instructions", "x", "repositories",
                    List.of(Map.of("repositoryId", repository, "access", "READ"))));
            assertThat(error(call(client, "draft_agent", reader))).contains("add its system first");
            String[] taken = agent(bench.member(), bench, "Taken", List.of());
            String name = bench.member().get(bench.path("/agents/" + taken[0])).json().get("name").asString();
            assertThat(error(call(client, "draft_agent", Map.of("name", name, "instructions", "x"))))
                .contains("Nothing was proposed");
            assertThat(ids(ok(call(client, "list_drafts", Map.of())))).isEmpty();
            reader.put("systems", List.of(Map.of("systemId", git.toString())));
            ok(call(client, "draft_agent", reader));
            assertThat(ok(call(client, "draft_agent_change", Map.of("agent", taken[0], "name", name, "description",
                    "Its own name is free to it"))).get("draft").get("state").asString()).isEqualTo("PROPOSED");
            // The person's own server: the kind and whose it is are Tinfirm's to set.
            JsonNode server = ok(call(client, "draft_personal_server", Map.of("name", "Notes", "url",
                    "https://notes.example.com/mcp"))).get("draft").get("body");
            assertThat(server.get("kind").asString()).isEqualTo("MCP");
            assertThat(server.get("personal").asBoolean()).isTrue();
        }
        try (McpSyncClient client = connect(bench.id(), token(join(bench, "VIEWER"), "Client", "WRITE"))) {
            assertThat(error(call(client, "draft_agent", Map.of("name", "A", "instructions", "x"))))
                .startsWith("VIEWER_READ_ONLY");
        }
    }

    @Test
    void aDiscardIsUndoneByItsPersonOnlyAndTheDraftsGoWithTheMember() {
        Bench bench = bench(false);
        try (McpSyncClient client = connect(bench.id(), token(bench.member(), "Client", "WRITE"))) {
            String first = ok(call(client, "draft_agent", Map.of("name", "One", "instructions", "x"))).get("draft")
                .get("id").asString();
            assertThat(bench.member().post(bench.path("/drafts/" + first + "/discard"), Map.of()).json().get("state")
                .asString()).isEqualTo("DISCARDED");
            assertThat(bench.member().get(bench.path("/inbox")).json().get("counts").get("drafts").asInt()).isZero();
            ApiResponse restored = bench.member().post(bench.path("/drafts/" + first + "/restore"), Map.of());
            assertThat(restored.json().get("state").asString()).as("%s", restored).isEqualTo("PROPOSED");
            assertThat(restored.json().has("decidedAt")).isFalse();
            assertThat(auditEvents(bench.owner(), bench.company(), "draft.restored")).hasSize(1);

            // What the client withdrew stays withdrawn, and it withdraws it once.
            assertThat(ok(call(client, "discard_draft", Map.of("draftId", first))).get("state").asString())
                .isEqualTo("DISCARDED");
            ok(call(client, "discard_draft", Map.of("draftId", first)));
            assertThat(bench.member().post(bench.path("/drafts/" + first + "/restore"), Map.of()).problemCode())
                .isEqualTo("DRAFT_NOT_OPEN");
            assertThat(error(call(client, "discard_draft", Map.of("draftId", UUID.randomUUID().toString()))))
                .startsWith("NOT_FOUND");
            ok(call(client, "draft_agent", Map.of("name", "Two", "instructions", "x")));
        }
        assertThat(rows(bench.id(), "SELECT id FROM setup_draft WHERE principal_id = ?", bench.memberPrincipal()))
            .hasSize(2);
        ApiResponse erased = bench.owner().post(bench.path("/principals/" + bench.memberPrincipal()
                + "/erase"), Map.of());
        assertThat(erased.status()).as("%s", erased).isEqualTo(200);
        assertThat(erased.json().get("erased").get("other").get("drafts").asInt()).isEqualTo(2);
        try (McpSyncClient client = connect(bench.id(), token(bench.member(), "Again", "WRITE"))) {
            ok(call(client, "draft_agent", Map.of("name", "Three", "instructions", "x")));
        }
        ApiResponse left = bench.owner().delete(bench.path("/members/" + bench.company().userId("MEMBER")));
        assertThat(left.status()).as("%s", left).isEqualTo(204);
        assertThat(rows(bench.id(), "SELECT id FROM setup_draft WHERE principal_id = ?", bench.memberPrincipal()))
            .isEmpty();
    }

    @Test
    void atMostAHundredDraftsWaitForAPerson() throws Exception {
        Bench bench = bench(false);
        try (McpSyncClient client = connect(bench.id(), token(bench.member(), "Client", "WRITE"))) {
            Map<String, Object> first = Map.of("name", "First", "instructions", "x");
            String waiting = ok(call(client, "draft_agent", first)).get("draft").get("id").asString();
            // 99 more of another client of the person's: the limit is the person's, whatever client drafts.
            try (TenantSql sql = TenantSql.in(bench.id())) {
                assertThat(sql.update("""
                        INSERT INTO setup_draft (id, company_id, client_name, principal_id, kind, operation, title, body,
                                                 depends_on, created_at)
                        SELECT gen_random_uuid(), ?, 'Another client', ?, 'AGENT', 'createAgent', 'Draft ' || n,
                               jsonb_build_object('name', 'Draft ' || n), '{}', now()
                        FROM generate_series(1, 99) n""", bench.id(), bench.memberPrincipal())).isEqualTo(99);
                sql.commit();
            }
            Map<String, Object> next = Map.of("name", "One too many", "instructions", "x");
            assertThat(error(call(client, "draft_agent", next))).startsWith("TOO_MANY_DRAFTS");
            // The draft that waits already is answered all the same, and a draft less makes room for the next.
            assertThat(ok(call(client, "draft_agent", first)).get("draft").get("id").asString()).isEqualTo(waiting);
            assertThat(bench.member().post(bench.path("/drafts/" + waiting + "/discard"), Map.of()).status())
                .isEqualTo(200);
            ok(call(client, "draft_agent", next));
            assertThat(error(call(client, "draft_agent", first))).startsWith("TOO_MANY_DRAFTS");
            // The limit holds what clients add: the person takes back their own discard all the same.
            assertThat(bench.member().post(bench.path("/drafts/" + waiting + "/restore"), Map.of()).json().get("state")
                .asString()).isEqualTo("PROPOSED");
        }
        // Another person's list is their own.
        try (McpSyncClient other = connect(bench.id(), token(join(bench, "MEMBER"), "Client", "WRITE"))) {
            ok(call(other, "draft_agent", Map.of("name", "First", "instructions", "x")));
        }
    }

    @Test
    void aMemberWhoBecameAViewerReadsTheirDraftsAndDecidesNone() {
        Bench bench = bench(false);
        String token = token(bench.member(), "Client", "WRITE");
        String draft;
        try (McpSyncClient client = connect(bench.id(), token)) {
            draft = ok(call(client, "draft_agent", Map.of("name", "One", "instructions", "x"))).get("draft").get("id")
                .asString();
        }
        assertThat(bench.owner().patch(bench.path("/members/" + bench.company().userId("MEMBER")),
                Map.of("role", "VIEWER")).status()).isEqualTo(200);

        assertThat(bench.member().get(bench.path("/drafts/" + draft)).json().get("state").asString())
            .isEqualTo("PROPOSED");
        for (String write : List.of("applied", "discard", "restore")) {
            ApiResponse refused = bench.member().post(bench.path("/drafts/" + draft + "/" + write),
                    write.equals("applied") ? Map.of("objectId", UUID.randomUUID().toString()) : Map.of());
            assertThat(refused.status()).as("%s: %s", write, refused).isEqualTo(403);
            assertThat(refused.problemCode()).isEqualTo("VIEWER_READ_ONLY");
        }
        try (McpSyncClient client = connect(bench.id(), token)) {
            assertThat(error(call(client, "discard_draft", Map.of("draftId", draft)))).startsWith("VIEWER_READ_ONLY");
        }
        assertThat(bench.member().get(bench.path("/drafts/" + draft)).json().get("state").asString())
            .isEqualTo("PROPOSED");
    }

    @Test
    void theDraftToolsSchemasNameTheirFieldsAndTakeNoOthers() {
        Bench bench = bench(false);
        try (McpSyncClient client = connect(bench.id(), token(bench.member(), "Client", "READ"))) {
            List<McpSchema.Tool> drafting = client.listTools().tools().stream()
                .filter(tool -> tool.name().startsWith("draft_"))
                .toList();
            assertThat(drafting).hasSize(8).allSatisfy(tool -> {
                assertThat(tool.description()).contains("nothing changes until the person");
                closed(tool.name(), JSON.valueToTree(tool.inputSchema()));
            });
            JsonNode trigger = JSON.valueToTree(drafting.stream()
                .filter(tool -> tool.name().equals("draft_trigger"))
                .findFirst()
                .orElseThrow()
                .inputSchema());
            assertThat(trigger.get("required").valueStream().map(JsonNode::asString))
                .containsExactlyInAnyOrder("name", "agent", "source", "instruction");
            JsonNode event = trigger.get("properties").get("events").get("items");
            assertThat(event.get("required").valueStream().map(JsonNode::asString)).containsExactly("event");
            assertThat(event.get("properties").get("value").get("description").asString()).contains("STATUS_ENTERED");
            assertThat(trigger.get("properties").get("results").get("required").valueStream().map(JsonNode::asString))
                .containsExactly("comment");
            assertThat(trigger.get("properties").get("hears").get("required").valueStream().map(JsonNode::asString))
                .containsExactly("triggerIds");
        }
    }

    @Test
    void whatATriggersResultsLeaveOutIsNothingDone() {
        Bench bench = bench(false);
        try (McpSyncClient client = connect(bench.id(), token(bench.member(), "Client", "WRITE"))) {
            String agent = ok(call(client, "draft_agent", Map.of("name", "One", "instructions", "x"))).get("draft")
                .get("id").asString();
            JsonNode results = ok(call(client, "draft_trigger", Map.of("name", "Nightly", "agent", "draft:" + agent,
                    "source", "SCHEDULE", "instruction", "Look.", "schedule", Map.of("cron", "0 2 * * *", "zone",
                            "Europe/Prague"), "results", Map.of("comment", false)))).get("draft").get("body")
                .get("results");
            assertThat(results).isEqualTo(JSON.readTree("""
                    {"comment":false,"review":false,"onSuccess":[],"onFailure":[]}"""));
        }
    }

    /** Every object of the schema names what it takes. */
    private static void closed(String tool, JsonNode schema) {
        if (schema.isObject()) {
            if (schema.has("properties") && schema.get("properties").isObject()) {
                assertThat(schema.path("additionalProperties").toString()).as("%s: %s", tool, schema)
                    .isEqualTo("false");
            }
            schema.values().forEach(value -> closed(tool, value));
        }
        else if (schema.isArray()) {
            schema.values().forEach(value -> closed(tool, value));
        }
    }

    // ---- helpers ---------------------------------------------------------------------------------------------------

    /** Another person of the company, in the role. */
    private ApiClient join(Bench bench, String role) {
        String email = uniqueEmail("other");
        createUser(admin(), email, false);
        addMember(bench.owner(), bench.id(), email, role);
        return loginAs(email);
    }

    /** An MCP server of the company with one tool. */
    private String logs(Bench bench) {
        UUID systemId = createSystem(bench.admin(), bench.company(), unique("Logs"), "MCP", McpStub.newInstance()
            .serves(List.of(McpStub.tool("query_logs", "Queries the logs")))
            .url(), false);
        ApiResponse refreshed = bench.admin().post(bench.path("/systems/" + systemId + "/tools/refresh"), Map.of());
        assertThat(refreshed.status()).as("%s", refreshed).isEqualTo(200);
        return systemId.toString();
    }

    private String token(ApiClient session, String name, String scope) {
        ApiResponse response = session.post("/api/me/tokens", Map.of("currentPassword", PASSWORD, "name", name,
                "scope", scope));
        assertThat(response.status()).as("create token: %s", response).isEqualTo(201);
        return response.json().get("token").asString();
    }

    private McpSyncClient connect(UUID companyId, String token) {
        HttpClientStreamableHttpTransport transport = HttpClientStreamableHttpTransport
            .builder("http://localhost:" + port)
            .endpoint("/api/companies/" + companyId + "/mcp")
            .requestBuilder(HttpRequest.newBuilder().header("Authorization", "Bearer " + token))
            .build();
        McpSyncClient client = McpClient.sync(transport).requestTimeout(Duration.ofSeconds(30)).build();
        client.initialize();
        return client;
    }

    private static CallToolResult call(McpSyncClient client, String tool, Map<String, Object> arguments) {
        return client.callTool(new CallToolRequest(tool, arguments));
    }

    private static String text(CallToolResult result) {
        StringBuilder text = new StringBuilder();
        result.content().forEach(content -> {
            if (content instanceof TextContent block) {
                text.append(block.text());
            }
        });
        return text.toString();
    }

    private static JsonNode ok(CallToolResult result) {
        assertThat(result.isError()).as("%s", text(result)).isFalse();
        return JSON.valueToTree(result.structuredContent());
    }

    private static String error(CallToolResult result) {
        assertThat(result.isError()).as("an error: %s", text(result)).isTrue();
        return text(result);
    }

    private static List<String> ids(JsonNode page) {
        return page.get("items").valueStream().map(item -> item.get("id").asString()).toList();
    }
}
