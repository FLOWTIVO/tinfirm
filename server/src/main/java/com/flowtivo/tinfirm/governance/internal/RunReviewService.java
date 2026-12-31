package com.flowtivo.tinfirm.governance.internal;

import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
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
import com.flowtivo.tinfirm.shared.licence.Feature;
import com.flowtivo.tinfirm.shared.licence.Licensing;

/**
 * The security review of runs as the API serves it (ADR-0125; CONVENTIONS §15.33): whoever may read the company's
 * audit log ({@code VIEW_AUDIT}) reads the findings and the rules, sets a finding's status and runs a rule over past
 * runs. The access check is the core's; everything after it is {@link RunReviews}', under {@code ee/}.
 */
@Service
class RunReviewService {

    private final CompanyAccessGuard companyAccess;

    private final ObjectProvider<RunReviews> reviews;

    RunReviewService(CompanyAccessGuard companyAccess, ObjectProvider<RunReviews> reviews) {
        this.companyAccess = companyAccess;
        this.reviews = reviews;
    }

    @Transactional(readOnly = true)
    public RunFindingPage findings(UUID companyId, @Nullable RunFindingStatus status,
            @Nullable RunFindingSeverity severity, @Nullable UUID agentId, @Nullable String ruleId,
            @Nullable Integer limit, @Nullable String cursor) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AUDIT);
        return reviews().findings(access, status, severity, agentId, ruleId, limit, cursor);
    }

    @Transactional(readOnly = true)
    public RunFinding finding(UUID companyId, UUID findingId) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AUDIT);
        return reviews().finding(access, findingId);
    }

    @Transactional
    public RunFinding setStatus(UUID companyId, UUID findingId, RunFindingStatusChange change) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AUDIT);
        return reviews().setStatus(access, findingId, change);
    }

    @Transactional(readOnly = true)
    public List<RunReviewRule> rules(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AUDIT);
        return reviews().rules();
    }

    @Transactional(readOnly = true)
    public List<RunReviewJob> jobs(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AUDIT);
        return reviews().jobs(companyId);
    }

    @Transactional
    public RunReviewJob startJob(UUID companyId, RunReviewJobRequest request) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AUDIT);
        return reviews().startJob(companyId, request);
    }

    @Transactional
    public RunReviewJob cancelJob(UUID companyId, UUID jobId) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AUDIT);
        return reviews().cancelJob(companyId, jobId);
    }

    @Transactional(readOnly = true)
    public RunReviewStatus status(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AUDIT);
        return reviews().status(companyId);
    }

    @Transactional(readOnly = true)
    public RunReviewSettings settings(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AUDIT);
        return reviews().settings(companyId);
    }

    /** The model costs the company's own budget: whoever sets that chooses it. */
    @Transactional
    public RunReviewSettings choose(UUID companyId, RunReviewSettingsRequest request) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_MODEL_ACCESS);
        return reviews().choose(companyId, request);
    }

    /**
     * The review, under {@code ee/} (ADR-0077); without it the server answers as Community,
     * {@code 403 EDITION_REQUIRED}, once the caller's access is checked.
     */
    private RunReviews reviews() {
        RunReviews found = reviews.getIfAvailable();
        if (found == null) {
            throw Licensing.editionRequired(Feature.RUN_REVIEW);
        }
        return found;
    }
}
