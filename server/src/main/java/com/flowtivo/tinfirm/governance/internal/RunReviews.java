package com.flowtivo.tinfirm.governance.internal;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.api.model.RunFinding;
import com.flowtivo.tinfirm.shared.api.model.RunFindingPage;
import com.flowtivo.tinfirm.shared.api.model.RunFindingSeverity;
import com.flowtivo.tinfirm.shared.api.model.RunFindingStatus;
import com.flowtivo.tinfirm.shared.api.model.RunFindingStatusChange;
import com.flowtivo.tinfirm.shared.api.model.RunReviewJob;
import com.flowtivo.tinfirm.shared.api.model.RunReviewJobRequest;
import com.flowtivo.tinfirm.shared.api.model.RunReviewRule;

/**
 * The security review of agent runs, Pro's and Enterprise's (ADR-0125, {@code RUN_REVIEW}): its rules, the findings
 * they raised and their triage, and a rule run over past runs. A paid feature's code, under {@code ee/} (ADR-0077,
 * decision 1), which checks the licence in force. The core finds it when used ({@link RunReviewService},
 * {@link ErasureService}) and never names its implementation: without {@code ee/} the server answers as Community,
 * {@code 403 EDITION_REQUIRED}, and nothing is evaluated.
 * <p>
 * Each method runs in the caller's transaction and tenant context, after its access check ({@code VIEW_AUDIT}).
 */
interface RunReviews {

    /** The company's findings that match the filters, newest first. */
    RunFindingPage findings(CompanyAccess access, @Nullable RunFindingStatus status,
            @Nullable RunFindingSeverity severity, @Nullable UUID agentId, @Nullable String ruleId,
            @Nullable Integer limit, @Nullable String cursor);

    /** One finding with the audit events it rests on; 404 for one that is not the company's. */
    RunFinding finding(CompanyAccess access, UUID findingId);

    /** Sets the finding's status and note, as the signed-in user, and audits a change. */
    RunFinding setStatus(CompanyAccess access, UUID findingId, RunFindingStatusChange change);

    List<RunReviewRule> rules();

    /** The company's latest jobs, newest first. */
    List<RunReviewJob> jobs(UUID companyId);

    /** Stores a job for the worker and audits it; {@code 409 RUN_REVIEW_JOB_ACTIVE} while the company has one. */
    RunReviewJob startJob(UUID companyId, RunReviewJobRequest request);

    /**
     * Clears the notes of the findings on these conversations, whose content is being erased: a note is free text and
     * may name the person. Runs in any edition's erasure, whatever the licence in force.
     *
     * @return how many notes were cleared
     */
    long eraseNotes(UUID companyId, Collection<UUID> conversationIds);

    /** How many notes {@link #eraseNotes} would clear now, changing nothing: the erasure's preview. */
    long countNotes(UUID companyId, Collection<UUID> conversationIds);
}
