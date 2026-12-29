package com.flowtivo.tinfirm.assistant.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.agent.BuiltInAgents;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestConversations;

/**
 * The sweep of the Setup assistant's drafts (ADR-0127): a draft goes 30 days after its proposal, whatever became of
 * it, unless a newer proposed draft that stays needs it (through older proposed ones too), and at once when its
 * conversation's content is purged; a newer one of a conversation that keeps its content stays. A draft of a person's AI
 * client, which has no conversation (ADR-0132), goes by its age alone, and the table takes none that names both an AI
 * client and a conversation, or neither.
 */
class DraftSweepTest extends IntegrationTest {

    @Autowired
    DraftSweep sweep;

    @Autowired
    DraftStore store;

    @Autowired
    BuiltInAgents builtIns;

    @Autowired
    SystemTransactions transactions;

    @Test
    void draftsGoAfterThirtyDaysOrWithTheirConversationsContent() throws Exception {
        TestCompany company = companyWithRoles();
        UUID setupId = transactions.inCompany(company.id(), () -> builtIns.ensure(company.id()));
        UUID person = memberPrincipal(company, company.userId("MEMBER"));
        UUID kept = UUID.randomUUID();
        UUID purged = UUID.randomUUID();
        TestConversations.bare(company.id(), kept, "kept-" + kept.toString().substring(0, 8), setupId, person,
                "CLAUDE_CODE");
        TestConversations.bare(company.id(), purged, "purged-" + purged.toString().substring(0, 8), setupId, person,
                "CLAUDE_CODE");
        UUID fresh = UUID.randomUUID();
        UUID old = UUID.randomUUID();
        UUID ofPurged = UUID.randomUUID();
        UUID needed = UUID.randomUUID();
        UUID waiting = UUID.randomUUID();
        UUID neededByOld = UUID.randomUUID();
        UUID oldWaiting = UUID.randomUUID();
        UUID neededPurged = UUID.randomUUID();
        UUID waitingPurged = UUID.randomUUID();
        UUID chainRoot = UUID.randomUUID();
        UUID chainMiddle = UUID.randomUUID();
        UUID chainTop = UUID.randomUUID();
        try (TenantSql sql = TenantSql.in(company.id())) {
            String insert = """
                    INSERT INTO setup_draft (id, company_id, conversation_id, principal_id, run_id, request_id, kind,
                                             operation, title, body, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'AGENT', 'createAgent', 'A draft', '{}', now() - CAST(? AS interval))""";
            sql.update(insert, fresh, company.id(), kept, person, UUID.randomUUID(), UUID.randomUUID(), "29 days");
            sql.update(insert, old, company.id(), kept, person, UUID.randomUUID(), UUID.randomUUID(), "31 days");
            sql.update(insert, ofPurged, company.id(), purged, person, UUID.randomUUID(), UUID.randomUUID(), "1 day");
            // An applied agent that a trigger proposed since needs stays with it; one that a draft as old needs goes.
            String needs = """
                    INSERT INTO setup_draft (id, company_id, conversation_id, principal_id, run_id, request_id, kind,
                                             operation, title, body, state, object_id, decided_at, depends_on,
                                             created_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'AGENT', 'createAgent', 'A draft', '{}', ?, ?, ?, ?::uuid[],
                            now() - CAST(? AS interval))""";
            for (Object[] row : List.of(new Object[] { needed, kept, "APPLIED", "{}", "31 days" },
                    new Object[] { waiting, kept, "PROPOSED", "{" + needed + "}", "2 days" },
                    new Object[] { neededByOld, kept, "APPLIED", "{}", "40 days" },
                    new Object[] { oldWaiting, kept, "PROPOSED", "{" + neededByOld + "}", "31 days" },
                    new Object[] { neededPurged, purged, "APPLIED", "{}", "31 days" },
                    new Object[] { waitingPurged, purged, "PROPOSED", "{" + neededPurged + "}", "2 days" },
                    // A chain: what a kept draft needs through an old proposed one stays too.
                    new Object[] { chainRoot, kept, "APPLIED", "{}", "50 days" },
                    new Object[] { chainMiddle, kept, "PROPOSED", "{" + chainRoot + "}", "35 days" },
                    new Object[] { chainTop, kept, "PROPOSED", "{" + chainMiddle + "}", "3 days" })) {
                boolean applied = "APPLIED".equals(row[2]);
                sql.update(needs, row[0], company.id(), row[1], person, UUID.randomUUID(), UUID.randomUUID(), row[2],
                        applied ? setupId : null, applied ? java.sql.Timestamp.from(java.time.Instant.now()) : null,
                        row[3], row[4]);
            }
            sql.update("""
                    UPDATE conversation SET title = NULL, title_purged_at = now(), content_purged_at = now(), result_summary = NULL,
                                            subject_title = NULL, result_next_steps = NULL,
                                            result_open_questions = NULL
                     WHERE id = ?""", purged);
            sql.commit();
        }

        assertThat(transactions.unscoped(store::companies)).contains(company.id());
        assertThat(sweep.sweep()).isGreaterThanOrEqualTo(6);

        List<UUID> left = new ArrayList<>();
        try (TenantSql sql = TenantSql.in(company.id())) {
            sql.column("SELECT id FROM setup_draft WHERE company_id = ?", company.id())
                .forEach(id -> left.add((UUID) id));
        }
        assertThat(left).containsExactlyInAnyOrder(fresh, needed, waiting, chainRoot, chainMiddle, chainTop);
    }

    @Test
    void aDraftOfAnAiClientGoesByItsAgeAlone() throws Exception {
        TestCompany company = companyWithRoles();
        UUID person = memberPrincipal(company, company.userId("MEMBER"));
        UUID fresh = UUID.randomUUID();
        UUID needed = UUID.randomUUID();
        String insert = """
                INSERT INTO setup_draft (id, company_id, conversation_id, run_id, request_id, client_name, principal_id,
                                         kind, operation, title, body, depends_on, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'AGENT', 'createAgent', 'A draft', '{}', ?::uuid[],
                        now() - CAST(? AS interval))""";
        try (TenantSql sql = TenantSql.in(company.id())) {
            sql.update(insert, needed, company.id(), null, null, null, "Claude Code", person, "{}", "31 days");
            sql.update(insert, fresh, company.id(), null, null, null, "Claude Code", person, "{" + needed + "}",
                    "29 days");
            sql.update(insert, UUID.randomUUID(), company.id(), null, null, null, "Claude Code", person, "{}",
                    "31 days");
            assertThat(sql.refused(insert, UUID.randomUUID(), company.id(), null, null, null, null, person, "{}",
                    "1 day")).isEqualTo("setup_draft_source_ck");
            assertThat(sql.refused(insert, UUID.randomUUID(), company.id(), null, null, null, " ", person, "{}",
                    "1 day")).isEqualTo("setup_draft_source_ck");
            assertThat(sql.refused(insert, UUID.randomUUID(), company.id(), null, UUID.randomUUID(),
                    UUID.randomUUID(), "Claude Code", person, "{}", "1 day")).isEqualTo("setup_draft_source_ck");
            sql.commit();
        }

        assertThat(sweep.sweep()).isPositive();

        List<UUID> left = new ArrayList<>();
        try (TenantSql sql = TenantSql.in(company.id())) {
            sql.column("SELECT id FROM setup_draft WHERE company_id = ?", company.id())
                .forEach(id -> left.add((UUID) id));
        }
        assertThat(left).containsExactlyInAnyOrder(fresh, needed);
    }
}
