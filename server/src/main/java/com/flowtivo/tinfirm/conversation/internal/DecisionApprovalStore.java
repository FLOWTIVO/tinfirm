package com.flowtivo.tinfirm.conversation.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.shared.id.Ids;

/**
 * SQL access to {@code decision_approval} (V094, V119, ADR-0124): the approvals of a decision that needs two approvers, one
 * live row per decision and member. An approval counts while it is live: not lapsed, and given within {@link #WINDOW}.
 * Row-level security limits every statement to the company of the tenant context; the database refuses an approval by
 * the conversation's person, by a service account, and a second live one of the same member.
 */
@Repository
class DecisionApprovalStore {

    /** How long the first approval waits for the second before it lapses: 3 days (ADR-0124, decision 8). */
    static final Duration WINDOW = Duration.ofHours(72);

    private final JdbcClient jdbc;

    DecisionApprovalStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** One approval that counts. */
    record Approval(UUID decisionId, UUID principalId, Instant approvedAt) {

        /** When it lapses unless the second approval came. */
        Instant lapsesAt() {
            return approvedAt.plus(WINDOW);
        }
    }

    /**
     * The decision's approvals that count at {@code now}, oldest first: of an open decision, those not lapsed and
     * given within {@link #WINDOW}; of a decided one, those it was decided with.
     */
    List<Approval> live(UUID decisionId, Instant now) {
        return live(List.of(decisionId), now).getOrDefault(decisionId, List.of());
    }

    /** The approvals that count at {@code now}, by decision, oldest first. */
    Map<UUID, List<Approval>> live(Collection<UUID> decisionIds, Instant now) {
        Map<UUID, List<Approval>> approvals = new LinkedHashMap<>();
        if (decisionIds.isEmpty()) {
            return approvals;
        }
        jdbc.sql("""
                SELECT a.decision_id, a.principal_id, a.approved_at
                  FROM decision_approval a
                  JOIN decision d ON d.id = a.decision_id AND d.company_id = a.company_id
                 WHERE a.decision_id = ANY (CAST(? AS uuid[])) AND a.lapsed_at IS NULL
                   AND (d.status <> 'OPEN' OR a.approved_at > ?)
                 ORDER BY a.approved_at, a.id""")
            .params(ConversationStore.ids(decisionIds), ts(now.minus(WINDOW)))
            .query(rs -> {
                UUID decisionId = rs.getObject("decision_id", UUID.class);
                approvals.computeIfAbsent(decisionId, id -> new java.util.ArrayList<>())
                    .add(new Approval(decisionId, rs.getObject("principal_id", UUID.class),
                            instant(rs, "approved_at")));
            });
        return approvals;
    }

    /**
     * Marks the decision's approvals that waited longer than {@link #WINDOW} as lapsed, under the decision's lock.
     *
     * @return the principals whose approval lapsed
     */
    List<UUID> lapse(UUID decisionId, Instant now) {
        return jdbc.sql("""
                UPDATE decision_approval SET lapsed_at = ?
                 WHERE decision_id = ? AND lapsed_at IS NULL AND approved_at <= ?
                RETURNING principal_id""")
            .params(ts(now), decisionId, ts(now.minus(WINDOW)))
            .query(UUID.class)
            .list();
    }

    /**
     * Marks the live approvals of these principals as lapsed, under the decision's lock: their givers are no longer
     * approvers of the decision.
     *
     * @return the principals whose approval lapsed
     */
    List<UUID> lapse(UUID decisionId, Collection<UUID> principalIds, Instant now) {
        if (principalIds.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("""
                UPDATE decision_approval SET lapsed_at = ?
                 WHERE decision_id = ? AND lapsed_at IS NULL AND principal_id = ANY (CAST(? AS uuid[]))
                RETURNING principal_id""")
            .params(ts(now), decisionId, ConversationStore.ids(principalIds))
            .query(UUID.class)
            .list();
    }

    /** Records the member's approval, under the decision's lock; the caller checked that they have no live one. */
    void insert(UUID companyId, UUID decisionId, UUID principalId, Instant at) {
        jdbc.sql("""
                INSERT INTO decision_approval (id, company_id, decision_id, principal_id, approved_at)
                VALUES (?, ?, ?, ?, ?)""")
            .params(Ids.newId(), companyId, decisionId, principalId, ts(at))
            .update();
    }
}
