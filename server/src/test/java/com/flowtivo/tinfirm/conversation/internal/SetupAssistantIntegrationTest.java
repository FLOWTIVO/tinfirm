package com.flowtivo.tinfirm.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.agent.BuiltInAgents;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.PersonalConversations;
import com.flowtivo.tinfirm.runner.RunnerMessages;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestSettings;

import tools.jackson.databind.JsonNode;

/**
 * The Setup assistant (ADR-0127): the built-in agent every company has, which every member uses and nobody edits; its
 * settings, the check of a member's message to it, its tools in a conversation (as its person, idempotent), its drafts
 * read, applied and discarded by the conversation's person only. TEST FIXTURE ONLY: the tokens are
 * test values.
 */
class SetupAssistantIntegrationTest extends ConversationBench {

    /** A GitHub token's shape, which the credential scan knows (test value). */
    private static final String TOKEN = "ghp_" + "a".repeat(36);

    /** The page {@code find} reads (AssistantTools.FIND_PAGE), and a conversation's most proposed drafts. */
    private static final int FIND_PAGE = 200;

    private static final int MAX_PROPOSED = 100;

    private static final List<String> TOOLS = List.of("overview", "find", "inspect", "readiness", "docs", "runs",
            "review", "draft", "discard");

    @Autowired
    BuiltInAgents builtIns;

    @Autowired
    Agents agents;

    @Autowired
    PersonalConversations personal;

    private UUID setup(Bench bench) {
        UUID id = transactions.inCompany(bench.companyId(), () -> builtIns.ensure(bench.companyId()));
        assertThat(transactions.inCompany(bench.companyId(), () -> builtIns.ensure(bench.companyId()))).isEqualTo(id);
        return id;
    }

    private static List<String> names(List<RunnerMessages.ToolSpec> tools) {
        return tools.stream().map(RunnerMessages.ToolSpec::name).toList();
    }

    private static UUID draftId(RunnerMessages.RunRequestAck ack) {
        String text = resultText(ack);
        assertThat(text).as(text).startsWith("Proposed as draft ");
        return UUID.fromString(text.substring("Proposed as draft ".length(), "Proposed as draft ".length() + 36));
    }

    /** A schedule trigger's create body of the agent, authored and paid by the payer. */
    /** The ids of a page's items. */
    private static List<String> ids(JsonNode page) {
        List<String> ids = new ArrayList<>();
        page.get("items").forEach(item -> ids.add(item.get("id").asString()));
        return ids;
    }

    private static Map<String, Object> schedule(String agentId, UUID payer) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("name", unique("Report"));
        body.put("source", "SCHEDULE");
        body.put("schedule", Map.of("cron", "0 9 1 * *", "zone", "Europe/Prague"));
        body.put("agentId", agentId);
        body.put("agentVersion", 1);
        body.put("instruction", "Write the monthly report.");
        body.put("accounts", List.of());
        body.put("payerPrincipalId", payer.toString());
        body.put("settings", Map.of("model", TestSettings.MODEL));
        return body;
    }

    /** A settled spend row of the conversation's run, ended now, paid by its payer. */
    private static void spent(Conversation conversation, String cost) {
        Instant now = Instant.now();
        try (TenantSql sql = TenantSql.in(conversation.bench().companyId())) {
            sql.accepted("""
                    INSERT INTO run_spend (company_id, run_id, model, conversation_id, agent_id, trigger_id,
                                           payer_principal_id, acting_principal_id, personal, day, ended_at, requests,
                                           input_tokens, output_tokens, cost_usd, source, recorded_at)
                    VALUES (?, ?, 'test-model', ?, ?, NULL, ?, ?, true, ?, ?, 1, 100, 10, ?, 'GATEWAY', now())""",
                    conversation.bench().companyId(), conversation.runId(), conversation.id(),
                    conversation.run().agentId(), conversation.run().payerPrincipalId(),
                    conversation.run().actingPrincipalId(), now.atOffset(ZoneOffset.UTC).toLocalDate(),
                    Timestamp.from(now), new BigDecimal(cost));
            sql.commit();
        }
        catch (SQLException ex) {
            throw new IllegalStateException(ex);
        }
    }

    @Test
    void everyMemberUsesTheSetupAssistantAndNobodyEditsIt() {
        Bench bench = bench();
        UUID setupId = setup(bench);
        String path = bench.path("/agents/" + setupId);

        // Seen and used by every member, edited by nobody, OWNER included.
        JsonNode listed = bench.person().get(bench.path("/agents?usable=true")).json();
        assertThat(listed.get("items")).anySatisfy(agent -> {
            assertThat(agent.get("id").asString()).isEqualTo(setupId.toString());
            assertThat(agent.get("builtIn").asBoolean()).isTrue();
            assertThat(agent.get("name").asString()).isEqualTo("Setup assistant");
            assertThat(agent.get("handle").asString()).isEqualTo("setup");
            assertThat(agent.get("usableByMe").asBoolean()).isTrue();
            assertThat(agent.get("editableByMe").asBoolean()).isFalse();
        });
        // A VIEWER does not use it, and their list, of the agents they may use, does not hold it: a VIEWER never
        // works (ADR-0077).
        String viewerEmail = uniqueEmail("viewer");
        createUser(admin(), viewerEmail, false);
        addMember(admin(), bench.companyId(), viewerEmail, "VIEWER");
        ApiClient viewer = loginAs(viewerEmail);
        assertThat(viewer.get(path).json().get("usableByMe").asBoolean()).isFalse();
        assertThat(ids(viewer.get(bench.path("/agents")).json())).doesNotContain(setupId.toString());
        assertThat(ids(viewer.get(bench.path("/agents?usable=true")).json())).doesNotContain(setupId.toString());

        JsonNode agent = bench.owner().get(path).json();
        assertThat(agent.get("builtIn").asBoolean()).isTrue();
        assertThat(agent.get("memoryAllowed").asBoolean()).isFalse();
        assertThat(agent.get("systems")).isEmpty();
        assertThat(bench.owner().patch(path, Map.of("instructions", "Do more.")).problemCode())
            .isEqualTo("AGENT_NOT_EDITABLE");
        assertThat(bench.owner().delete(path).problemCode()).isEqualTo("AGENT_NOT_EDITABLE");
        assertThat(bench.owner().put(path + "/shares", Map.of("groupIds", List.of(), "principalIds", List.of()))
            .problemCode()).isEqualTo("AGENT_NOT_EDITABLE");
        // It reaches nothing, so it has no access review (ADR-0128), for its admins neither.
        assertThat(bench.owner().get(path + "/access-review").problemCode()).isEqualTo("AGENT_NOT_EDITABLE");
        assertThat(bench.owner().post(path + "/access-review", Map.of("version", 1)).problemCode())
            .isEqualTo("AGENT_NOT_EDITABLE");

        // Its admins pause and resume it; a member does not.
        assertThat(bench.person().post(path + "/pause", Map.of()).problemCode()).isEqualTo("AGENT_NOT_EDITABLE");
        ApiResponse paused = bench.admin().post(path + "/pause", Map.of());
        assertThat(paused.status()).as("%s", paused).isEqualTo(200);
        assertThat(bench.admin().post(path + "/resume", Map.of()).status()).isEqualTo(200);

        // Nothing widens it: no MCP server of a person's own.
        ApiResponse own = bench.person().put(path + "/settings/me", Map.of("ownServers",
                List.of(Map.of("systemId", UUID.randomUUID().toString(), "tools", List.of()))));
        assertThat(own.problemCode()).as("%s", own).isEqualTo("SETTINGS_WIDEN");

        // No trigger starts it.
        ApiResponse trigger = bench.person().post(bench.path("/triggers"), schedule(setupId.toString(),
                bench.personPrincipalId()));
        assertThat(trigger.problemCode()).as("%s", trigger).isEqualTo("AGENT_NOT_USABLE");

        // It works in the app only: a client's start (the MCP endpoint, an add-in) and a chat's direct message are
        // refused, the direct message's picker does not offer it, and a conversation from elsewhere has no tools.
        for (ConversationInfo.Origin origin : List.of(ConversationInfo.Origin.CLIENT,
                ConversationInfo.Origin.DIRECT_MESSAGE)) {
            ConversationInfo.Place place = origin == ConversationInfo.Origin.CLIENT
                    ? ConversationInfo.Place.TINFIRM_THREAD : ConversationInfo.Place.CHAT_THREAD;
            assertThatThrownBy(() -> transactions.inCompany(bench.companyId(), () -> personal.start(
                    bench.companyId(), bench.personPrincipalId(), setupId,
                    new PersonalConversations.FirstMessage("Help me set up a trigger.", null, null), place, origin,
                    null)))
                .as("%s", origin)
                .isInstanceOfSatisfying(PersonalConversations.StartRefused.class,
                        refused -> assertThat(refused.code()).isEqualTo("AGENT_NOT_USABLE"));
        }
        assertThat(rows(bench.companyId(), "SELECT id FROM conversation WHERE agent_id = ?", setupId)).isEmpty();
        assertThat(transactions.inCompany(bench.companyId(), () -> agents.usedBy(bench.companyId(),
                bench.company().userId("MEMBER"), 50)))
            .extracting(AgentInfo::id)
            .contains(bench.agentId())
            .doesNotContain(setupId);
        Conversation client = conversation(bench, setupId, bench.personPrincipalId(), "CLIENT");
        assertThat(names(listed(client))).doesNotContainAnyElementsOf(TOOLS);
        assertThat(outcome(call(client, "overview", Map.of()))).isEqualTo("UNKNOWN_TOOL");

        // Its tools are listed in a conversation with it only, before the memory tools' place and the systems'.
        assertThat(names(listed(conversation(bench, setupId, bench.personPrincipalId())))).containsExactlyElementsOf(
                TOOLS);
        assertThat(names(listed(conversation(bench)))).doesNotContainAnyElementsOf(TOOLS);
        assertThat(outcome(call(conversation(bench), "overview", Map.of()))).isEqualTo("UNKNOWN_TOOL");
    }

    @Test
    void itTakesAFreeNameAndItsListNeverHidesADraftThatWaits() {
        Bench bench = bench();
        // Members' agents hold both of its names: it takes the next with a number, and its own once that is free.
        for (String name : List.of("Setup assistant", "Tinfirm Setup assistant")) {
            ApiResponse made = bench.person().post(bench.path("/agents"), Map.of("name", name, "runtimes",
                    List.of("CLAUDE_CODE")));
            assertThat(made.status()).as("%s", made).isEqualTo(201);
        }
        UUID setupId = setup(bench);
        String path = bench.path("/agents/" + setupId);
        assertThat(bench.owner().get(path).json().get("name").asString()).isEqualTo("Tinfirm Setup assistant 2");
        JsonNode mine = bench.person().get(bench.path("/agents?usable=true")).json().get("items");
        for (JsonNode agent : mine) {
            if (agent.get("name").asString().equals("Setup assistant")) {
                assertThat(bench.person().delete(bench.path("/agents/" + agent.get("id").asString())).status())
                    .isEqualTo(204);
            }
        }
        setup(bench);
        assertThat(bench.owner().get(path).json().get("name").asString()).isEqualTo("Setup assistant");

        // A draft that waits is listed after more than 100 decided ones, newer than it, and so is the applied draft
        // it depends on, older than them all.
        Conversation conversation = conversation(bench, setupId, bench.personPrincipalId());
        Instant start = Instant.now().minusSeconds(3_600);
        UUID needed = UUID.randomUUID();
        UUID waiting = UUID.randomUUID();
        try (TenantSql sql = TenantSql.in(bench.companyId())) {
            for (int i = 0; i <= 102; i++) {
                String state = i == 0 ? "APPLIED" : i == 1 ? "PROPOSED" : "DISCARDED";
                sql.accepted("""
                        INSERT INTO setup_draft (id, company_id, conversation_id, principal_id, run_id, request_id,
                                                 kind, operation, title, body, depends_on, state, object_id,
                                                 created_at, decided_at)
                        VALUES (?, ?, ?, ?, ?, ?, 'AGENT', 'createAgent', ?, '{}'::jsonb, ?::uuid[], ?, ?, ?, ?)""",
                        i == 0 ? needed : i == 1 ? waiting : UUID.randomUUID(), bench.companyId(), conversation.id(),
                        bench.personPrincipalId(), conversation.runId(), UUID.randomUUID(), "Draft " + i,
                        i == 1 ? "{" + needed + "}" : "{}", state, i == 0 ? setupId : null,
                        Timestamp.from(start.plusSeconds(i)), i == 1 ? null : Timestamp.from(start.plusSeconds(i)));
            }
            sql.commit();
        }
        catch (SQLException ex) {
            throw new IllegalStateException(ex);
        }
        JsonNode items = bench.person().get(bench.path("/conversations/" + conversation.id() + "/drafts")).json()
            .get("items");
        assertThat(items).hasSize(102);
        assertThat(items.get(0).get("id").asString()).isEqualTo(needed.toString());
        assertThat(items.get(0).get("objectId").asString()).isEqualTo(setupId.toString());
        assertThat(items.get(1).get("id").asString()).isEqualTo(waiting.toString());
        assertThat(items.get(2).get("title").asString()).isEqualTo("Draft 3");
        assertThat(items.get(101).get("title").asString()).isEqualTo("Draft 102");
    }

    @Test
    void itWorksOneTurnAtATimeForEachMember() throws Exception {
        Bench bench = bench();
        UUID setupId = setup(bench);
        Conversation busy = conversation(bench, setupId, bench.personPrincipalId());
        update(bench.companyId(), "UPDATE conversation SET active_run_id = ? WHERE id = ?", busy.runId(), busy.id());
        Conversation idle = conversation(bench, setupId, bench.personPrincipalId());
        endTurn(idle);
        update(bench.companyId(), "UPDATE conversation SET turn_status = 'FAILED' WHERE id = ?", idle.id());

        // While one of the member's conversations with it has a turn running, another neither starts, nor takes a
        // message, nor is retried, so that parallel turns cannot pass the cap, which counts finished turns.
        ApiResponse started = bench.person().post(bench.path("/conversations"), Map.of("agentId", setupId.toString(),
                "message", "Help me connect GitHub."));
        assertThat(started.problemCode()).as("%s", started).isEqualTo("ASSISTANT_BUSY");
        assertThat(started.json().get("details").get("conversationId").asString()).isEqualTo(busy.id().toString());
        assertThat(rows(bench.companyId(), "SELECT id FROM conversation WHERE agent_id = ?", setupId)).hasSize(2);
        String idlePath = bench.path("/conversations/" + idle.id());
        ApiResponse message = bench.person().post(idlePath + "/messages", Map.of("body", "And Jira?"));
        assertThat(message.problemCode()).as("%s", message).isEqualTo("ASSISTANT_BUSY");
        ApiResponse retried = bench.person().post(idlePath + "/retry", Map.of());
        assertThat(retried.problemCode()).as("%s", retried).isEqualTo("ASSISTANT_BUSY");
        // OWNER, who retries a member's turn with another agent, does not retry one with it: it works as the member.
        ApiResponse ownersRetry = bench.owner().post(idlePath + "/retry", Map.of());
        assertThat(ownersRetry.problemCode()).as("%s", ownersRetry).isEqualTo("CONVERSATION_BOUND");
        assertThat(rows(bench.companyId(), "SELECT id FROM run WHERE conversation_id = ?", idle.id())).hasSize(1);

        // The busy conversation itself takes a message, for its turn or the next; another member is not held.
        ApiResponse steered = bench.person().post(bench.path("/conversations/" + busy.id()) + "/messages",
                Map.of("body", "Also Slack."));
        assertThat(steered.status()).as("%s", steered).isEqualTo(201);
        ApiResponse others = bench.owner().post(bench.path("/conversations"), Map.of("agentId", setupId.toString(),
                "message", "Help me connect GitHub."));
        assertThat(others.problemCode()).as("%s", others).isNotEqualTo("ASSISTANT_BUSY");

        // Its turn ended, messages to several of the member's idle conversations at once start one turn.
        endTurn(busy);
        update(bench.companyId(), "UPDATE conversation SET active_run_id = NULL WHERE id = ?", busy.id());
        List<UUID> idles = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            Conversation another = conversation(bench, setupId, bench.personPrincipalId());
            endTurn(another);
            idles.add(another.id());
        }
        ExecutorService pool = Executors.newFixedThreadPool(idles.size());
        try {
            List<Future<ApiResponse>> sent = new ArrayList<>();
            for (UUID id : idles) {
                sent.add(pool.submit(() -> bench.person().post(bench.path("/conversations/" + id + "/messages"),
                        Map.of("body", "What can you do?"))));
            }
            List<Integer> statuses = new ArrayList<>();
            List<String> codes = new ArrayList<>();
            for (Future<ApiResponse> answer : sent) {
                ApiResponse response = answer.get(60, TimeUnit.SECONDS);
                statuses.add(response.status());
                codes.add(response.problemCode());
            }
            assertThat(statuses).as("%s", codes).containsOnlyOnce(201).hasSize(idles.size());
            assertThat(codes).filteredOn("ASSISTANT_BUSY"::equals).hasSize(idles.size() - 1);
        }
        finally {
            pool.shutdownNow();
        }
        assertThat(rows(bench.companyId(), """
                SELECT id FROM conversation
                 WHERE agent_id = ? AND person_principal_id = ? AND active_run_id IS NOT NULL""", setupId,
                bench.personPrincipalId())).hasSize(1);
    }

    @Test
    void itsSearchReadsPastAPageAndParallelDraftsNeverPassTheCap() throws Exception {
        Bench bench = bench();
        UUID setupId = setup(bench);
        Conversation conversation = conversation(bench, setupId, bench.personPrincipalId());

        // More agents than one page holds: the one sorted after them all is still found.
        for (int i = 0; i < FIND_PAGE; i++) {
            assertThat(bench.person().post(bench.path("/agents"), Map.of("name", String.format("Filler %03d", i),
                    "runtimes", List.of("CLAUDE_CODE"))).status()).isEqualTo(201);
        }
        String last = "Zebra " + UUID.randomUUID().toString().substring(0, 8);
        ApiResponse made = bench.person().post(bench.path("/agents"), Map.of("name", last, "runtimes",
                List.of("CLAUDE_CODE")));
        assertThat(made.status()).as("%s", made).isEqualTo(201);
        assertThat(resultText(call(conversation, "find", Map.of("kind", "agent", "query", last.toLowerCase()))))
            .contains(made.json().get("id").asString());

        // With 99 drafts proposed, six proposed at once: one is taken, five are refused.
        try (TenantSql sql = TenantSql.in(bench.companyId())) {
            for (int i = 0; i < MAX_PROPOSED - 1; i++) {
                sql.accepted("""
                        INSERT INTO setup_draft (id, company_id, conversation_id, principal_id, run_id, request_id,
                                                 kind, operation, title, body, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, 'AGENT', 'createAgent', 'Waiting', '{}'::jsonb, now())""",
                        UUID.randomUUID(), bench.companyId(), conversation.id(), bench.personPrincipalId(),
                        conversation.runId(), UUID.randomUUID());
            }
            sql.commit();
        }
        ExecutorService pool = Executors.newFixedThreadPool(6);
        try {
            List<Future<RunnerMessages.RunRequestAck>> calls = new ArrayList<>();
            for (int i = 0; i < 6; i++) {
                Map<String, Object> draft = Map.of("kind", "AGENT", "title", "Parallel " + i, "body", Map.of("name",
                        unique("Parallel"), "runtimes", List.of("CLAUDE_CODE")));
                calls.add(pool.submit(() -> call(conversation, "draft", draft)));
            }
            List<String> outcomes = new ArrayList<>();
            for (Future<RunnerMessages.RunRequestAck> answer : calls) {
                outcomes.add(outcome(answer.get(60, TimeUnit.SECONDS)));
            }
            assertThat(outcomes).containsOnly("DONE", "INVALID_REQUEST");
            assertThat(outcomes).filteredOn("DONE"::equals).hasSize(1);
        }
        finally {
            pool.shutdownNow();
        }
        assertThat(rows(bench.companyId(),
                "SELECT id FROM setup_draft WHERE conversation_id = ? AND state = 'PROPOSED'", conversation.id()))
            .hasSize(MAX_PROPOSED);
    }

    @Test
    void itsSettingsSwitchItAndCapAMembersDayAndAMessageNeverCarriesACredential() {
        Bench bench = bench();
        UUID setupId = setup(bench);
        String path = bench.path("/assistant");

        JsonNode state = bench.person().get(path).json();
        assertThat(state.get("enabled").asBoolean()).isTrue();
        assertThat(state.get("state").asString()).isEqualTo("READY");
        assertThat(state.get("agentId").asString()).isEqualTo(setupId.toString());
        assertThat(state.get("dailyCapUsd").asDouble()).isEqualTo(2.0);
        assertThat(state.get("spentTodayUsd").asDouble()).isZero();
        assertThat(bench.person().put(path, Map.of("enabled", false, "dailyCapUsd", 2)).status()).isEqualTo(403);

        // Switched off: no conversation starts with it.
        ApiResponse off = bench.owner().put(path, Map.of("enabled", false, "dailyCapUsd", 5));
        assertThat(off.status()).as("%s", off).isEqualTo(200);
        assertThat(off.json().get("state").asString()).isEqualTo("OFF");
        assertThat(auditEvents(bench.owner(), bench.company(), "assistant_settings.changed")).singleElement()
            .satisfies(event -> assertThat(event.get("details").get("changed").toString()).contains("enabled",
                    "dailyCapUsd"));
        assertThat(bench.owner().put(path, Map.of("enabled", false, "dailyCapUsd", 5)).status()).isEqualTo(200);
        assertThat(auditEvents(bench.owner(), bench.company(), "assistant_settings.changed")).hasSize(1);
        Map<String, Object> start = Map.of("agentId", setupId.toString(), "message", "Help me set up a trigger.");
        assertThat(bench.person().post(bench.path("/conversations"), start).problemCode()).isEqualTo("ASSISTANT_OFF");
        // Off, no list holds it, while it still answers by its id.
        assertThat(ids(bench.person().get(bench.path("/agents?usable=true")).json())).doesNotContain(
                setupId.toString());
        assertThat(ids(bench.owner().get(bench.path("/agents")).json())).doesNotContain(setupId.toString());
        assertThat(bench.person().get(bench.path("/agents/" + setupId)).status()).isEqualTo(200);

        // A cap of 0 offers it to nobody, and no list holds it either.
        assertThat(bench.owner().put(path, Map.of("enabled", true, "dailyCapUsd", 0)).status()).isEqualTo(200);
        assertThat(ids(bench.person().get(bench.path("/agents?usable=true")).json())).doesNotContain(
                setupId.toString());
        ApiResponse capped = bench.person().post(bench.path("/conversations"), start);
        assertThat(capped.problemCode()).as("%s", capped).isEqualTo("ASSISTANT_CAP_REACHED");

        // A message with what looks like a credential is refused, and names the format, never the value.
        assertThat(bench.owner().put(path, Map.of("enabled", true, "dailyCapUsd", 2)).status()).isEqualTo(200);
        assertThat(ids(bench.person().get(bench.path("/agents?usable=true")).json())).contains(setupId.toString());
        ApiResponse leaked = bench.person().post(bench.path("/conversations"), Map.of("agentId", setupId.toString(),
                "message", "My token is " + TOKEN));
        assertThat(leaked.problemCode()).as("%s", leaked).isEqualTo("CREDENTIAL_IN_MESSAGE");
        assertThat(leaked.body()).contains("GitHub token").doesNotContain(TOKEN);
        assertThat(rows(bench.companyId(), "SELECT id FROM conversation WHERE agent_id = ?", setupId)).isEmpty();

        // Another agent's message passes the assistant's check.
        ApiResponse other = bench.person().post(bench.path("/conversations"), Map.of("agentId",
                bench.agentId().toString(), "message", "Hello"));
        assertThat(other.problemCode()).isNotIn("ASSISTANT_OFF", "ASSISTANT_CAP_REACHED", "CREDENTIAL_IN_MESSAGE");

        // The member's settled spend with it today reaches the cap: no further message; a higher cap lets it on.
        Conversation earlier = conversation(bench, setupId, bench.personPrincipalId());
        spent(earlier, "2.10");
        assertThat(bench.person().get(path).json().get("spentTodayUsd").asDouble()).isEqualTo(2.10);
        assertThat(bench.owner().get(path).json().get("spentTodayUsd").asDouble()).isZero();
        ApiResponse reached = bench.person().post(bench.path("/conversations"), start);
        assertThat(reached.problemCode()).as("%s", reached).isEqualTo("ASSISTANT_CAP_REACHED");
        assertThat(reached.json().get("details").get("spentUsd").asDouble()).isEqualTo(2.10);
        assertThat(reached.json().get("details").get("capUsd").asDouble()).isEqualTo(2.0);
        assertThat(bench.owner().put(path, Map.of("enabled", true, "dailyCapUsd", 3)).status()).isEqualTo(200);
        assertThat(bench.person().post(bench.path("/conversations"), start).problemCode())
            .isNotEqualTo("ASSISTANT_CAP_REACHED");
    }

    @Test
    void itsToolsReadAsThePersonAndDraftWhatThePersonAppliesOrDiscards() {
        Bench bench = bench();
        UUID setupId = setup(bench);
        Conversation conversation = conversation(bench, setupId, bench.personPrincipalId());

        // What the person has, as they see it.
        String overview = resultText(call(conversation, "overview", Map.of()));
        assertThat(overview).contains(bench.personPrincipalId().toString(), bench.agentName(), "Setup assistant");
        assertThat(resultText(call(conversation, "find", Map.of("kind", "agent", "query",
                bench.agentName().substring(0, 6))))).contains(bench.agentId().toString());
        assertThat(resultText(call(conversation, "inspect", Map.of("kind", "system", "id",
                bench.jiraId().toString())))).contains("\"tools\"");
        assertThat(resultText(call(conversation, "readiness", Map.of("agentId", bench.agentId().toString()))))
            .isNotBlank();
        assertThat(resultText(call(conversation, "inspect", Map.of("kind", "agent", "id",
                UUID.randomUUID().toString())))).isNotBlank();
        assertThat(resultText(call(conversation, "docs", Map.of("query", "trigger schedule"))))
            .contains("https://docs.tinfirm.com/");

        // A draft of an agent: stored once per request, audited without its body.
        UUID request = UUID.randomUUID();
        Map<String, Object> agentDraft = Map.of("kind", "AGENT", "title", "A release notes writer", "note",
                "Writes the notes from the merged pull requests.", "body", Map.of("name", unique("Notes"),
                        "runtimes", List.of("CLAUDE_CODE"), "instructions", "Write the release notes."));
        UUID agentDraftId = draftId(call(conversation, request, "draft", agentDraft));
        assertThat(draftId(call(conversation, request, "draft", agentDraft))).isEqualTo(agentDraftId);
        assertThat(rows(bench.companyId(), "SELECT id FROM setup_draft WHERE conversation_id = ?",
                conversation.id())).hasSize(1);
        assertThat(auditEvents(bench.owner(), bench.company(), "draft.created")).singleElement().satisfies(event -> {
            assertThat(event.get("actor").get("type").asString()).isEqualTo("AGENT");
            assertThat(event.get("details").get("operation").asString()).isEqualTo("createAgent");
            assertThat(event.get("details").toString()).doesNotContain("release notes").doesNotContain("A release");
        });

        // A body the API would not read, or with a credential, proposes nothing.
        assertThat(outcome(call(conversation, "draft", Map.of("kind", "AGENT", "title", "Wrong", "body",
                Map.of("name", "X", "runtimes", List.of("CLAUDE_CODE"), "colour", "blue"))))).isEqualTo(
                        "INVALID_REQUEST");
        assertThat(outcome(call(conversation, "draft", Map.of("kind", "AGENT", "title", "Wrong", "body",
                Map.of("name", "X"))))).isEqualTo("INVALID_REQUEST");
        RunnerMessages.RunRequestAck secret = call(conversation, "draft", Map.of("kind", "AGENT", "title", "Leaky",
                "body", Map.of("name", "X", "runtimes", List.of("CLAUDE_CODE"), "instructions", "Use " + TOKEN)));
        assertThat(outcome(secret)).isEqualTo("INVALID_REQUEST");
        assertThat(secret.toString()).doesNotContain(TOKEN);
        // Nor with one in its title or note, which it stores and shows too.
        for (Map<String, Object> leaky : List.of(
                Map.<String, Object>of("kind", "AGENT", "title", "Use " + TOKEN, "body", Map.of("name", "X",
                        "runtimes", List.of("CLAUDE_CODE"))),
                Map.<String, Object>of("kind", "AGENT", "title", "Leaky", "note", "Use " + TOKEN, "body",
                        Map.of("name", "X", "runtimes", List.of("CLAUDE_CODE"))))) {
            RunnerMessages.RunRequestAck refused = call(conversation, "draft", leaky);
            assertThat(outcome(refused)).isEqualTo("INVALID_REQUEST");
            assertThat(refused.toString()).doesNotContain(TOKEN);
        }
        // Nor one that fits 64 KiB as compact JSON but not as the jsonb text it is stored as, which spaces its
        // separators: refused as too large, never a failed insert.
        String compact = "{\"name\":\"X\",\"runtimes\":[\"CLAUDE_CODE\"],\"instructions\":\"\"}";
        Map<String, Object> nearCap = Map.of("name", "X", "runtimes", List.of("CLAUDE_CODE"), "instructions",
                "a".repeat(65_534 - compact.length()));
        RunnerMessages.RunRequestAck large = call(conversation, "draft", Map.of("kind", "AGENT", "title", "Large",
                "body", nearCap));
        assertThat(outcome(large)).isEqualTo("INVALID_REQUEST");
        assertThat(large.toString()).contains("larger than 64 KiB");
        // Nor one that names a repository, a group or a member the company does not have.
        for (Map<String, Object> unknown : List.of(
                Map.<String, Object>of("repositories", List.of(Map.of("repositoryId", UUID.randomUUID().toString(),
                        "access", "READ"))),
                Map.<String, Object>of("shareGroupIds", List.of(UUID.randomUUID().toString())),
                Map.<String, Object>of("sharePrincipalIds", List.of(UUID.randomUUID().toString())))) {
            Map<String, Object> body = new LinkedHashMap<>(Map.of("name", "X", "runtimes", List.of("CLAUDE_CODE")));
            body.putAll(unknown);
            assertThat(outcome(call(conversation, "draft", Map.of("kind", "AGENT", "title", "Unknown", "body",
                    body)))).as("%s", unknown).isEqualTo("INVALID_REQUEST");
        }
        assertThat(outcome(call(conversation, "draft", Map.of("kind", "PERSONAL_SERVER", "title", "Company's",
                "body", Map.of("name", "X", "kind", "MCP", "baseUrl", "https://mcp.example.com/mcp"))))).isEqualTo(
                        "INVALID_REQUEST");
        assertThat(outcome(call(conversation, "draft", Map.of("kind", "CONNECT_ACCOUNT", "title", "Jira",
                "body", Map.of("systemId", bench.jiraId().toString(), "token", "x"))))).isEqualTo("INVALID_REQUEST");
        assertThat(outcome(call(conversation, "draft", Map.of("kind", "CONNECT_ACCOUNT", "title", "Jira",
                "body", Map.of("systemId", Map.of("id", bench.jiraId().toString())))))).isEqualTo("INVALID_REQUEST");
        assertThat(rows(bench.companyId(), "SELECT id FROM setup_draft WHERE conversation_id = ?",
                conversation.id())).hasSize(1);

        // A draft of the person's account on Jira, after the agent's.
        UUID accountDraftId = draftId(call(conversation, "draft", Map.of("kind", "CONNECT_ACCOUNT", "title",
                "Connect your Jira", "body", Map.of("systemId", bench.jiraId().toString()), "dependsOn",
                List.of(agentDraftId.toString()))));

        // A trigger of the agent drafted before it: its agentId names that draft, which it then depends on.
        UUID triggerDraftId = draftId(call(conversation, "draft", Map.of("kind", "TRIGGER", "title",
                "A monthly report", "body", schedule("draft:" + agentDraftId, bench.personPrincipalId()))));
        assertThat(outcome(call(conversation, "draft", Map.of("kind", "TRIGGER", "title", "Not an agent's", "body",
                schedule("draft:" + accountDraftId, bench.personPrincipalId()))))).isEqualTo("INVALID_REQUEST");
        Map<String, Object> laterVersion = schedule("draft:" + agentDraftId, bench.personPrincipalId());
        laterVersion.put("agentVersion", 2);
        assertThat(outcome(call(conversation, "draft", Map.of("kind", "TRIGGER", "title", "Version 2",
                "body", laterVersion)))).isEqualTo("INVALID_REQUEST");
        Map<String, Object> acknowledged = schedule("draft:" + agentDraftId, bench.personPrincipalId());
        acknowledged.put("acknowledgeOpenEvents", true);
        assertThat(outcome(call(conversation, "draft", Map.of("kind", "TRIGGER", "title", "Acknowledged",
                "body", acknowledged)))).isEqualTo("INVALID_REQUEST");
        assertThat(outcome(call(conversation, "discard", Map.of("draftId", triggerDraftId.toString()))))
            .isEqualTo("DONE");

        // The person reads them; nobody else does, OWNER included.
        String drafts = bench.path("/conversations/" + conversation.id() + "/drafts");
        JsonNode mine = bench.person().get(drafts).json();
        assertThat(mine.get("items")).hasSize(3);
        assertThat(mine.get("items").get(2).get("body").get("agentId").asString()).isEqualTo("draft:" + agentDraftId);
        assertThat(mine.get("items").get(2).get("dependsOn").toString()).contains(agentDraftId.toString());
        assertThat(mine.get("items").get(2).get("state").asString()).isEqualTo("DISCARDED");
        assertThat(mine.get("items").get(0).get("operation").asString()).isEqualTo("createAgent");
        assertThat(mine.get("items").get(0).get("body").get("instructions").asString())
            .isEqualTo("Write the release notes.");
        assertThat(mine.get("items").get(1).get("dependsOn").get(0).asString()).isEqualTo(agentDraftId.toString());
        assertThat(bench.owner().get(drafts).status()).isEqualTo(404);
        assertThat(bench.owner().get(bench.path("/drafts/" + agentDraftId)).status()).isEqualTo(404);
        assertThat(bench.person().get(bench.path("/conversations/" + conversation(bench).id() + "/drafts")).status())
            .isEqualTo(404);

        // The person applies the agent's draft through the API, then records it; the assistant reads the outcome.
        ApiResponse made = bench.person().post(bench.path("/agents"), mine.get("items").get(0).get("body"));
        assertThat(made.status()).as("%s", made).isEqualTo(201);
        UUID madeId = UUID.fromString(made.json().get("id").asString());
        String applied = bench.path("/drafts/" + agentDraftId + "/applied");
        assertThat(bench.owner().post(applied, Map.of("objectId", madeId.toString())).status()).isEqualTo(404);
        // Only an object of the draft's kind that is the person's own: no other id, no other member's agent.
        ApiResponse ownersAgent = bench.owner().post(bench.path("/agents"),
                Map.of("name", unique("Owner's"), "runtimes", List.of("CLAUDE_CODE")));
        assertThat(ownersAgent.status()).as("%s", ownersAgent).isEqualTo(201);
        for (String notMade : List.of(UUID.randomUUID().toString(), ownersAgent.json().get("id").asString())) {
            assertThat(bench.person().post(applied, Map.of("objectId", notMade)).problemCode())
                .isEqualTo("VALIDATION_FAILED");
        }
        assertThat(bench.person().post(bench.path("/drafts/" + accountDraftId + "/applied"),
                Map.of("objectId", madeId.toString())).problemCode()).isEqualTo("VALIDATION_FAILED");
        ApiResponse recorded = bench.person().post(applied, Map.of("objectId", madeId.toString()));
        assertThat(recorded.status()).as("%s", recorded).isEqualTo(200);
        assertThat(recorded.json().get("state").asString()).isEqualTo("APPLIED");
        assertThat(bench.person().post(applied, Map.of("objectId", madeId.toString())).status()).isEqualTo(200);
        assertThat(bench.person().post(applied, Map.of("objectId", UUID.randomUUID().toString())).problemCode())
            .isEqualTo("DRAFT_NOT_OPEN");
        assertThat(bench.person().post(bench.path("/drafts/" + agentDraftId + "/discard"), Map.of()).problemCode())
            .isEqualTo("DRAFT_NOT_OPEN");
        assertThat(resultText(call(conversation, "overview", Map.of()))).contains(madeId.toString());
        assertThat(resultText(call(conversation, "discard", Map.of("draftId", agentDraftId.toString()))))
            .contains("applied");

        // The assistant withdraws the other; the person's discard answers it as it is.
        assertThat(resultText(call(conversation, "discard", Map.of("draftId", accountDraftId.toString()))))
            .contains("discarded");
        ApiResponse discarded = bench.person().post(bench.path("/drafts/" + accountDraftId + "/discard"), Map.of());
        assertThat(discarded.json().get("state").asString()).isEqualTo("DISCARDED");
        assertThat(auditEvents(bench.owner(), bench.company(), "draft.applied")).singleElement()
            .satisfies(event -> assertThat(event.get("details").get("objectId").asString())
                .isEqualTo(madeId.toString()));
        assertThat(auditEvents(bench.owner(), bench.company(), "draft.discarded")).hasSize(2)
            .allSatisfy(event -> assertThat(event.get("details").get("by").asString()).isEqualTo("ASSISTANT"));

        // A run that ended after its request passed the gate writes nothing: its discard leaves the draft proposed.
        UUID late = draftId(call(conversation, "draft", Map.of("kind", "AGENT", "title", "Another writer", "body",
                Map.of("name", unique("Writer"), "runtimes", List.of("CLAUDE_CODE")))));
        endTurn(conversation);
        assertThat(outcome(call(conversation, "discard", Map.of("draftId", late.toString()))))
            .isEqualTo("RUN_NOT_ACTIVE");
        assertThat(rows(bench.companyId(), "SELECT state FROM setup_draft WHERE id = ?", late)).singleElement()
            .satisfies(row -> assertThat(row.get("state")).isEqualTo("PROPOSED"));
    }
}
