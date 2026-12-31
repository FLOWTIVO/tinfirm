package com.flowtivo.tinfirm.conversation.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.nullableInstant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.ConversationInfo;

/**
 * The test cases of agents and their tests ({@code agent_test_case}, {@code agent_test}, V113; ADR-0138), under
 * row-level security. A case saved from a conversation holds a reference to its first turn and none of its words.
 */
@Component
class AgentTestStore {

    private static final String CASE_COLUMNS = "id, agent_id, name, source_conversation_id, source_run_id, request,"
            + " created_by, created_at";

    private static final String TEST_COLUMNS = "t.company_id, t.conversation_id, t.agent_id, t.candidate_id, t.case_id,"
            + " k.name AS case_name, t.source_conversation_id, t.source_run_id, t.request, t.mark, t.marked_at,"
            + " t.created_at, c.person_principal_id, c.state, c.waiting_on, c.turn_status, c.ended_at";

    private static final String TESTS = " FROM agent_test t"
            + " JOIN conversation c ON c.id = t.conversation_id AND c.company_id = t.company_id"
            + " LEFT JOIN agent_test_case k ON k.id = t.case_id AND k.company_id = t.company_id";

    private final JdbcClient jdbc;

    AgentTestStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** A person's judgement of a test beside the old result. */
    enum Mark {
        BETTER, SAME, WORSE
    }

    /** The first turn of a conversation. */
    record Source(UUID conversationId, UUID runId) {
    }

    /**
     * What starts a test: a conversation's first turn, or words written for it.
     *
     * @param request null for a conversation's, and for a test whose content is gone
     */
    record Start(@Nullable Source source, @Nullable String request) {
    }

    record CaseRow(UUID id, UUID agentId, String name, Start start, @Nullable UUID createdBy, Instant createdAt) {
    }

    /**
     * A test with what its list shows of its conversation.
     *
     * @param conversationId its id
     * @param caseId         null once the case was deleted, as {@code caseName}
     */
    record TestRow(UUID companyId, UUID conversationId, UUID agentId, UUID candidateId, @Nullable UUID caseId,
            @Nullable String caseName, Start start, @Nullable Mark mark, @Nullable Instant markedAt, Instant createdAt,
            UUID testerPrincipalId, State state, @Nullable Instant endedAt) {
    }

    /** Where a test is: until its turn ended, waiting for its tester, or how it ended. */
    enum State {
        RUNNING, WAITING, DONE, FAILED, CANCELLED;

        boolean over() {
            return this != RUNNING && this != WAITING;
        }

        static State of(ConversationInfo.State conversation, ConversationInfo.WaitingOn waitingOn,
                ConversationInfo.@Nullable TurnStatus turn) {
            if (turn == ConversationInfo.TurnStatus.FAILED) {
                return FAILED;
            }
            if (conversation == ConversationInfo.State.OPEN) {
                return waitingOn == ConversationInfo.WaitingOn.PERSON ? WAITING : RUNNING;
            }
            return turn == ConversationInfo.TurnStatus.SUCCEEDED ? DONE : CANCELLED;
        }
    }

    // ---- cases -----------------------------------------------------------------------------------------------------

    void insertCase(UUID companyId, CaseRow row) {
        Source source = row.start().source();
        jdbc.sql("""
                INSERT INTO agent_test_case (id, company_id, agent_id, name, source_conversation_id, source_run_id,
                                             request, created_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""")
            .params(row.id(), companyId, row.agentId(), row.name(), source != null ? source.conversationId() : null,
                    source != null ? source.runId() : null, row.start().request(), row.createdBy(),
                    ts(row.createdAt()), ts(row.createdAt()))
            .update();
    }

    /** The agent's cases, by name. */
    List<CaseRow> cases(UUID companyId, UUID agentId) {
        return jdbc.sql("SELECT " + CASE_COLUMNS + " FROM agent_test_case WHERE company_id = ? AND agent_id = ?"
                + " ORDER BY lower(name), id")
            .params(companyId, agentId)
            .query(AgentTestStore::caseRow)
            .list();
    }

    Optional<CaseRow> findCase(UUID companyId, UUID agentId, UUID caseId) {
        return jdbc.sql("SELECT " + CASE_COLUMNS + " FROM agent_test_case WHERE company_id = ? AND agent_id = ?"
                + " AND id = ?")
            .params(companyId, agentId, caseId)
            .query(AgentTestStore::caseRow)
            .optional();
    }

    /** Whether another case of the agent has the name, ignoring case, or comes from the conversation. */
    boolean taken(UUID companyId, UUID agentId, @Nullable String name, @Nullable UUID conversationId,
            @Nullable UUID except) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM agent_test_case
                                WHERE company_id = ? AND agent_id = ? AND id IS DISTINCT FROM ?
                                  AND (lower(name) = lower(?) OR source_conversation_id = ?))""")
            .params(companyId, agentId, except, name, conversationId)
            .query(Boolean.class)
            .single();
    }

    void updateCase(UUID companyId, UUID caseId, String name, @Nullable String request, Instant now) {
        jdbc.sql("UPDATE agent_test_case SET name = ?, request = ?, updated_at = ? WHERE company_id = ? AND id = ?")
            .params(name, request, ts(now), companyId, caseId)
            .update();
    }

    /** Deletes the case; its tests stay, without it. */
    void deleteCase(UUID companyId, UUID caseId) {
        jdbc.sql("DELETE FROM agent_test_case WHERE company_id = ? AND id = ?").params(companyId, caseId).update();
    }

    /** Deletes the cases of a deleted agent. */
    void deleteCasesOf(UUID companyId, UUID agentId) {
        jdbc.sql("DELETE FROM agent_test_case WHERE company_id = ? AND agent_id = ?")
            .params(companyId, agentId)
            .update();
    }

    // ---- tests -----------------------------------------------------------------------------------------------------

    void insertTest(UUID companyId, UUID conversationId, UUID candidateId, CaseRow row, Instant now) {
        Source source = row.start().source();
        jdbc.sql("""
                INSERT INTO agent_test (conversation_id, company_id, agent_id, candidate_id, case_id,
                                        source_conversation_id, source_run_id, request, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""")
            .params(conversationId, companyId, row.agentId(), candidateId, row.id(),
                    source != null ? source.conversationId() : null, source != null ? source.runId() : null,
                    row.start().request(), ts(now))
            .update();
    }

    /** The tests of the agent's cases, the newest first; those of one start with its candidate. */
    List<TestRow> tests(UUID companyId, UUID agentId, @Nullable UUID candidateId, int limit) {
        return jdbc.sql("SELECT " + TEST_COLUMNS + TESTS + " WHERE t.company_id = ? AND t.agent_id = ?"
                + " AND t.case_id IS NOT NULL AND (CAST(? AS uuid) IS NULL OR t.candidate_id = ?)"
                + " ORDER BY t.created_at DESC, t.conversation_id DESC LIMIT ?")
            .params(companyId, agentId, candidateId, candidateId, limit)
            .query(AgentTestStore::testRow)
            .list();
    }

    /** Each case's latest test. */
    Map<UUID, TestRow> latest(UUID companyId, UUID agentId) {
        Map<UUID, TestRow> latest = new HashMap<>();
        jdbc.sql("SELECT DISTINCT ON (t.case_id) " + TEST_COLUMNS + TESTS + " WHERE t.company_id = ?"
                + " AND t.agent_id = ? AND t.case_id IS NOT NULL"
                + " ORDER BY t.case_id, t.created_at DESC, t.conversation_id DESC")
            .params(companyId, agentId)
            .query(AgentTestStore::testRow)
            .list()
            .forEach(row -> latest.put(row.caseId(), row));
        return latest;
    }

    /** The test the conversation is; empty for any other conversation. */
    Optional<TestRow> find(UUID companyId, UUID conversationId) {
        return jdbc.sql("SELECT " + TEST_COLUMNS + TESTS + " WHERE t.company_id = ? AND t.conversation_id = ?")
            .params(companyId, conversationId)
            .query(AgentTestStore::testRow)
            .optional();
    }

    /** The tester's last test of the case before this one that ended, whose result stands beside it. */
    Optional<TestRow> before(TestRow test) {
        return jdbc.sql("SELECT " + TEST_COLUMNS + TESTS + " WHERE t.company_id = ? AND t.case_id = ?"
                + " AND c.person_principal_id = ? AND c.state = 'ENDED' AND c.turn_status = 'SUCCEEDED'"
                + " AND (t.created_at, t.conversation_id) < (?, ?)"
                + " ORDER BY t.created_at DESC, t.conversation_id DESC LIMIT 1")
            .params(test.companyId(), test.caseId(), test.testerPrincipalId(), ts(test.createdAt()), test.conversationId())
            .query(AgentTestStore::testRow)
            .optional();
    }

    /** The conversations of the case's tests that have not ended, by id, the lock order (CONVENTIONS §10). */
    List<UUID> open(UUID companyId, UUID caseId) {
        return jdbc.sql("SELECT t.conversation_id FROM agent_test t JOIN conversation c ON c.id = t.conversation_id"
                + " WHERE t.company_id = ? AND t.case_id = ? AND c.state = 'OPEN' ORDER BY t.conversation_id")
            .params(companyId, caseId)
            .query(UUID.class)
            .list();
    }

    void mark(UUID companyId, UUID conversationId, @Nullable Mark mark, Instant now) {
        jdbc.sql("UPDATE agent_test SET mark = ?, marked_at = ? WHERE company_id = ? AND conversation_id = ?")
            .params(mark != null ? mark.name() : null, mark != null ? ts(now) : null, companyId, conversationId)
            .update();
    }

    // ---- retention and erasure -------------------------------------------------------------------------------------

    /** The conversation's content went: its cases go with it, and as a test it forgets what it was asked. */
    void contentGone(UUID conversationId) {
        jdbc.sql("DELETE FROM agent_test_case WHERE source_conversation_id = ?").params(conversationId).update();
        jdbc.sql("UPDATE agent_test SET request = NULL WHERE conversation_id = ? AND request IS NOT NULL")
            .params(conversationId)
            .update();
    }

    /** The tests that ran how one of these conversations began: an id and whether it is open. */
    Map<UUID, Boolean> testsFrom(Collection<UUID> conversationIds) {
        Map<UUID, Boolean> tests = new HashMap<>();
        if (!conversationIds.isEmpty()) {
            jdbc.sql("SELECT c.id, c.state = 'OPEN' AS open FROM agent_test t"
                    + " JOIN conversation c ON c.id = t.conversation_id WHERE t.source_conversation_id = ANY (?)")
                .params((Object) conversationIds.toArray(UUID[]::new))
                .query((rs, n) -> tests.put(rs.getObject("id", UUID.class), rs.getBoolean("open")))
                .list();
        }
        return tests;
    }

    /** The runs of the tests that repeat one of these turns. */
    Set<UUID> runsOfTestsFrom(Collection<UUID> runIds) {
        return runIds.isEmpty() ? Set.of()
                : Set.copyOf(jdbc.sql("SELECT r.id FROM agent_test t JOIN run r ON r.conversation_id = t.conversation_id"
                        + " WHERE t.source_run_id = ANY (?)")
                    .params((Object) runIds.toArray(UUID[]::new))
                    .query(UUID.class)
                    .list());
    }

    // ---- rows ------------------------------------------------------------------------------------------------------

    private static Start start(ResultSet rs) throws SQLException {
        UUID conversation = rs.getObject("source_conversation_id", UUID.class);
        return new Start(conversation != null ? new Source(conversation, rs.getObject("source_run_id", UUID.class))
                : null, rs.getString("request"));
    }

    private static CaseRow caseRow(ResultSet rs, int rowNum) throws SQLException {
        return new CaseRow(rs.getObject("id", UUID.class), rs.getObject("agent_id", UUID.class),
                rs.getString("name"), start(rs), rs.getObject("created_by", UUID.class), instant(rs, "created_at"));
    }

    private static TestRow testRow(ResultSet rs, int rowNum) throws SQLException {
        String mark = rs.getString("mark");
        String turn = rs.getString("turn_status");
        return new TestRow(rs.getObject("company_id", UUID.class), rs.getObject("conversation_id", UUID.class),
                rs.getObject("agent_id", UUID.class),
                rs.getObject("candidate_id", UUID.class), rs.getObject("case_id", UUID.class),
                rs.getString("case_name"), start(rs), mark != null ? Mark.valueOf(mark) : null,
                nullableInstant(rs, "marked_at"), instant(rs, "created_at"),
                rs.getObject("person_principal_id", UUID.class),
                State.of(ConversationInfo.State.valueOf(rs.getString("state")),
                        ConversationInfo.WaitingOn.valueOf(rs.getString("waiting_on")),
                        turn != null ? ConversationInfo.TurnStatus.valueOf(turn) : null),
                nullableInstant(rs, "ended_at"));
    }
}
