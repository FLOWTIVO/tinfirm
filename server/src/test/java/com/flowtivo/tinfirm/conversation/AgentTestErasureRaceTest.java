package com.flowtivo.tinfirm.conversation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeRunner;
import com.flowtivo.tinfirm.support.TenantSql;

import tools.jackson.databind.JsonNode;

/**
 * A test of an agent repeats a conversation's words (ADR-0138), and the erasure of that conversation takes its tests
 * along: a test's start locks the conversation it repeats, as the erasure does (CONVENTIONS §10), so the two run one
 * after the other. Each test holds the company's audit chain head, so that the side that goes first waits at its commit
 * with its work done, and releases it once the other side waits for the conversation.
 */
@Timeout(value = 300, threadMode = Timeout.ThreadMode.SEPARATE_THREAD)
class AgentTestErasureRaceTest extends ConversationTestBench {

    @Test
    void anErasureThatWaitsForAStartFindsTheTest() throws Exception {
        Race race = race();
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try (TenantSql holder = holding(race.bench())) {
            Future<ApiResponse> start = threads.submit(race::start);
            await().atMost(WAIT).until(() -> waiting(race.bench().id(), "%audit_chain_head%") == 1);
            Future<ApiResponse> erase = threads.submit(race::erase);
            await().atMost(WAIT).until(() -> waiting(race.bench().id(), "%FROM conversation WHERE%UPDATE%") == 1
                    || waiting(race.bench().id(), "%audit_chain_head%") == 2);
            holder.commit();

            ApiResponse started = start.get(60, TimeUnit.SECONDS);
            assertThat(started.status()).as("%s", started).isEqualTo(201);
            ApiResponse refused = erase.get(60, TimeUnit.SECONDS);
            assertThat(refused.problemCode()).as("%s", refused).isEqualTo("ERASURE_NOT_ALLOWED");
        }
        finally {
            threads.shutdownNow();
        }
    }

    @Test
    void aStartThatWaitsForAnErasureFindsNoWords() throws Exception {
        Race race = race();
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try (TenantSql holder = holding(race.bench())) {
            Future<ApiResponse> erase = threads.submit(race::erase);
            await().atMost(WAIT).until(() -> waiting(race.bench().id(), "%audit_chain_head%") == 1);
            Future<ApiResponse> start = threads.submit(race::start);
            await().atMost(WAIT).until(() -> waiting(race.bench().id(), "%FROM conversation WHERE%UPDATE%") == 1
                    || waiting(race.bench().id(), "%audit_chain_head%") == 2);
            holder.commit();

            ApiResponse erased = erase.get(60, TimeUnit.SECONDS);
            assertThat(erased.status()).as("%s", erased).isEqualTo(200);
            ApiResponse refused = start.get(60, TimeUnit.SECONDS);
            assertThat(refused.status()).as("%s", refused).isEqualTo(400);
            assertThat(refused.json().get("detail").asString()).contains("were removed");
        }
        finally {
            threads.shutdownNow();
        }
        assertThat(race.bench().member().get(race.path("/tests")).json().get("items")).isEmpty();
    }

    /** An ended conversation of the member's, and the test case of their agent that repeats how it began. */
    private record Race(Bench bench, UUID agentId, String conversationId, String caseId) {

        String path(String suffix) {
            return bench.path("/agents/" + agentId + suffix);
        }

        ApiResponse start() {
            return bench.member().post(path("/tests"), Map.of("caseIds", List.of(caseId)));
        }

        ApiResponse erase() {
            return bench.owner().post(bench.path("/principals/" + bench.memberPrincipal() + "/erase"),
                    Map.of("conversationIds", List.of(conversationId)));
        }
    }

    private Race race() {
        Bench bench = bench(true);
        UUID agentId = agent(bench.member(), bench, "Helper", "You help.", List.of(), "WRITE", List.of());
        try (FakeRunner runner = companyHost(bench, 4)) {
            String past = start(bench.member(), bench, agentId, "My street is Long Lane 5").get("id").asString();
            JsonNode assign = runner.expect("run.assign");
            String runId = assign.get("runId").asString();
            long epoch = assign.get("epoch").asLong();
            runner.accepted(UUID.fromString(runId), epoch);
            runner.send(finished(runId, epoch, "SUCCEEDED", "Noted."));
            awaitConversation(bench.member(), bench, past, now -> "SUCCEEDED".equals(now.path("turnStatus")
                .asString()));
            ApiResponse saved = bench.member().post(bench.path("/agents/" + agentId + "/test-cases"),
                    Map.of("name", "Street", "conversationId", past));
            assertThat(saved.status()).as("%s", saved).isEqualTo(201);
            ApiResponse ended = bench.member().post(bench.path("/conversations/" + past + "/end"), Map.of());
            assertThat(ended.status()).as("%s", ended).isEqualTo(200);
            return new Race(bench, agentId, past, saved.json().get("id").asString());
        }
    }

    /** Holds the company's audit chain head: who records something waits at their commit. */
    private static TenantSql holding(Bench bench) throws SQLException {
        TenantSql holder = TenantSql.in(bench.id());
        holder.rows("SELECT last_seq FROM audit_chain_head WHERE company_id = ? FOR UPDATE", bench.id());
        return holder;
    }

    private static long waiting(UUID companyId, String like) throws SQLException {
        try (TenantSql sql = TenantSql.in(companyId)) {
            return sql.count("""
                    SELECT count(*) FROM pg_stat_activity
                     WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ?""", like);
        }
    }
}
