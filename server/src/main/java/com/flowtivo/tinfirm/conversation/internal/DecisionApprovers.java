package com.flowtivo.tinfirm.conversation.internal;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.time.TimeSource;

/**
 * Which approvals of a decision that needs two approvers count (ADR-0124, decisions 5, 8 and 9). An approval counts
 * while it is live, given within the window, and its giver is still an approver of the decision: an active member, not
 * suspended, not a Viewer, and still among those the decision is routed to (an Owner or Admin, a member of the
 * trigger's team), never the conversation's person. One that stopped counting is marked lapsed and audited
 * ({@code decision.approval_lapsed} with its {@code cause}), so that the database's count of live approvals is the
 * count of those that count.
 */
@Component
class DecisionApprovers {

    /** Why an approval lapsed, as {@code decision.approval_lapsed} names it. */
    enum Cause {
        /** It waited longer than the window for the second approval. */
        WINDOW,
        /** Its giver is no longer an approver of the decision: suspended, left, another role, out of the team. */
        NOT_AN_APPROVER
    }

    private final DecisionApprovalStore approvals;

    private final DecisionPresenter presenter;

    private final Principals principals;

    private final AuditLog auditLog;

    private final TimeSource time;

    DecisionApprovers(DecisionApprovalStore approvals, DecisionPresenter presenter, Principals principals,
            AuditLog auditLog, TimeSource time) {
        this.approvals = approvals;
        this.presenter = presenter;
        this.principals = principals;
        this.auditLog = auditLog;
        this.time = time;
    }

    /** Whether the principal is an approver of the decision now, as its routing, the roles and the groups are now. */
    boolean eligible(DecisionStore.DecisionRow decision, ConversationInfo conversation, UUID principalId) {
        UUID userId = principals.find(decision.companyId(), principalId)
            .filter(PrincipalInfo::active)
            .map(PrincipalInfo::userId)
            .orElse(null);
        if (userId == null) {
            return false;
        }
        DecisionPresenter.Decider decider = presenter.decider(decision.companyId(), userId);
        return principalId.equals(decider.principalId()) && decider.approves(decision, conversation);
    }

    /**
     * The approvals that count now, oldest first, without changing anything: the release reads them again
     * ({@code ApprovedCalls}).
     */
    List<DecisionApprovalStore.Approval> counting(DecisionStore.DecisionRow decision, ConversationInfo conversation) {
        return approvals.live(decision.id(), time.now())
            .stream()
            .filter(approval -> eligible(decision, conversation, approval.principalId()))
            .toList();
    }

    /**
     * Under the decision's lock, before an approval is counted: the approvals that waited longer than the window, and
     * those whose giver is no longer an approver, lapse and are audited.
     *
     * @return the approvals that count now, oldest first
     */
    List<DecisionApprovalStore.Approval> settle(DecisionStore.DecisionRow decision, ConversationInfo conversation) {
        Instant now = time.now();
        lapseStale(decision);
        List<UUID> gone = approvals.live(decision.id(), now)
            .stream()
            .map(DecisionApprovalStore.Approval::principalId)
            .filter(principalId -> !eligible(decision, conversation, principalId))
            .toList();
        approvals.lapse(decision.id(), gone, now).forEach(principalId -> audit(decision, principalId,
                Cause.NOT_AN_APPROVER));
        return approvals.live(decision.id(), now);
    }

    /**
     * Marks the approvals that waited longer than the window as lapsed: before an approval is counted, and when the
     * decision closes without one (a denial, a cancel), so that the lapse is on record.
     */
    void lapseStale(DecisionStore.DecisionRow decision) {
        approvals.lapse(decision.id(), time.now()).forEach(principalId -> audit(decision, principalId, Cause.WINDOW));
    }

    private void audit(DecisionStore.DecisionRow decision, UUID principalId, Cause cause) {
        auditLog.record(AuditRecord.company(decision.companyId(), AuditAction.DECISION_APPROVAL_LAPSED, Actor.SYSTEM)
            .target(DecisionOps.TARGET, decision.id())
            .detail("conversationId", decision.conversationId().toString())
            .detail("approverPrincipalId", principalId.toString())
            .detail("cause", cause.name())
            .build());
    }
}
