package com.flowtivo.tinfirm.governance.internal;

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
import com.flowtivo.tinfirm.shared.api.model.RunReviewSettings;
import com.flowtivo.tinfirm.shared.api.model.RunReviewSettingsRequest;
import com.flowtivo.tinfirm.shared.api.model.RunReviewStatus;

/**
 * The security review of agent runs, Pro's and Enterprise's (ADR-0125, {@code RUN_REVIEW}): its rules, the findings
 * they raised and their triage, and a rule run over past runs. A paid feature's code, under {@code ee/} (ADR-0077,
 * decision 1), which checks the licence in force. The core finds it when used ({@link RunReviewService}) and never
 * names its implementation: without {@code ee/} the server answers as Community,
 * {@code 403 EDITION_REQUIRED}, and nothing is evaluated.
 * <p>
 * Each method runs in the caller's transaction and tenant context, after its access check ({@code VIEW_AUDIT};
 * {@code MANAGE_MODEL_ACCESS} for {@link #choose}).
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

    /** Cancels a job that waits or runs, and audits it; a job that ended is answered as it is. 404 for none. */
    RunReviewJob cancelJob(UUID companyId, UUID jobId);

    /** How far the review of the company's runs is, and how many runs it gave up on. */
    RunReviewStatus status(UUID companyId);

    /** The model that checks unusual calls, and why its latest check gave no answer (ADR-0142). */
    RunReviewSettings settings(UUID companyId);

    /** Chooses that model, or none, as the signed-in user, and audits a change; {@code 400 MODEL_NOT_ALLOWED}. */
    RunReviewSettings choose(UUID companyId, RunReviewSettingsRequest request);
}
