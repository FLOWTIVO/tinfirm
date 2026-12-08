package com.flowtivo.tinfirm.agent;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

import com.flowtivo.tinfirm.shared.security.SystemContext;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.TenantSql;

/**
 * The lock order of an agent's usage rows (ADR-0122, CONVENTIONS §15.30). A row of {@code agent_access_usage} is
 * shared by every conversation of its agent and locked until the commit of whoever counts in it. Two transactions that
 * count the same two tools in opposite orders, as two conversations settling their parked calls do, each hold one row
 * and wait for the other when a count is written as it is made: {@code 40P01}, and one transaction, whose calls
 * already ran at their system, is lost. A transaction writes its counts at its commit instead, in one order, so
 * neither waits while it holds a row the other needs. Each round makes both transactions count their first tool
 * before either counts its second.
 */
class AccessUsageLockOrderTest extends IntegrationTest {

    private static final int ROUNDS = 15;

    @Autowired
    AgentAccessUsage usage;

    @Autowired
    TransactionTemplate transactions;

    @Test
    void twoTransactionsThatCountTheSameToolsInOppositeOrdersBothCommit() throws Exception {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID github = createSystem(owner, company, unique("GitHub"), "GITHUB", "https://api.github.com", false);
        UUID agentId = AgentIntegrationTest.createAgent(owner, company, unique("Developer"));

        try (ExecutorService threads = Executors.newFixedThreadPool(2)) {
            for (int round = 0; round < ROUNDS; round++) {
                CyclicBarrier bothCountedOne = new CyclicBarrier(2);
                List<Future<?>> counting = new ArrayList<>();
                for (List<String> order : List.of(List.of("get", "search"), List.of("search", "get"))) {
                    counting.add(threads.submit(() -> SystemContext.runInCompany(company.id(),
                            () -> transactions.executeWithoutResult(status -> {
                                usage.toolCalled(company.id(), agentId, github, order.get(0));
                                await(bothCountedOne);
                                usage.toolCalled(company.id(), agentId, github, order.get(1));
                            }))));
                }
                for (Future<?> counted : counting) {
                    // A deadlock ends one of them with PostgreSQL's 40P01, after its deadlock_timeout.
                    counted.get(30, TimeUnit.SECONDS);
                }
            }
        }

        assertThat(uses(company, agentId)).containsExactlyInAnyOrderEntriesOf(
                Map.of("get", 2L * ROUNDS, "search", 2L * ROUNDS));
    }

    @Test
    void aTransactionThatRollsBackCountsNothing() throws SQLException {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID github = createSystem(owner, company, unique("GitHub"), "GITHUB", "https://api.github.com", false);
        UUID agentId = AgentIntegrationTest.createAgent(owner, company, unique("Developer"));

        SystemContext.runInCompany(company.id(), () -> transactions.executeWithoutResult(status -> {
            usage.toolCalled(company.id(), agentId, github, "get");
            status.setRollbackOnly();
        }));
        // The thread's next transaction starts from nothing.
        SystemContext.runInCompany(company.id(), () -> transactions
            .executeWithoutResult(status -> usage.toolCalled(company.id(), agentId, github, "search")));

        assertThat(uses(company, agentId)).containsExactlyInAnyOrderEntriesOf(Map.of("search", 1L));
    }

    private static void await(CyclicBarrier barrier) {
        try {
            barrier.await(20, TimeUnit.SECONDS);
        }
        catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static Map<String, Long> uses(TestCompany company, UUID agentId) throws SQLException {
        Map<String, Long> uses = new java.util.HashMap<>();
        try (TenantSql sql = TenantSql.in(company.id())) {
            for (Map<String, Object> row : sql.rows(
                    "SELECT item, sum(uses) AS uses FROM agent_access_usage WHERE agent_id = ? GROUP BY item", agentId)) {
                uses.put((String) row.get("item"), ((Number) row.get("uses")).longValue());
            }
        }
        return uses;
    }
}
