package com.flowtivo.tinfirm.governance.internal;

import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

import com.flowtivo.tinfirm.shared.api.RunReviewApi;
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

@RestController
class RunReviewController implements RunReviewApi {

    private final RunReviewService reviews;

    RunReviewController(RunReviewService reviews) {
        this.reviews = reviews;
    }

    @Override
    public ResponseEntity<RunFindingPage> listRunFindings(UUID companyId, Integer limit, @Nullable String cursor,
            @Nullable RunFindingStatus status, @Nullable RunFindingSeverity severity, @Nullable UUID agentId,
            @Nullable String ruleId) {
        return ResponseEntity.ok(reviews.findings(companyId, status, severity, agentId, ruleId, limit, cursor));
    }

    @Override
    public ResponseEntity<RunFinding> getRunFinding(UUID companyId, UUID findingId) {
        return ResponseEntity.ok(reviews.finding(companyId, findingId));
    }

    @Override
    public ResponseEntity<RunFinding> setRunFindingStatus(UUID companyId, UUID findingId,
            RunFindingStatusChange change) {
        return ResponseEntity.ok(reviews.setStatus(companyId, findingId, change));
    }

    @Override
    public ResponseEntity<List<RunReviewRule>> listRunReviewRules(UUID companyId) {
        return ResponseEntity.ok(reviews.rules(companyId));
    }

    @Override
    public ResponseEntity<List<RunReviewJob>> listRunReviewJobs(UUID companyId) {
        return ResponseEntity.ok(reviews.jobs(companyId));
    }

    @Override
    public ResponseEntity<RunReviewJob> cancelRunReviewJob(UUID companyId, UUID jobId) {
        return ResponseEntity.ok(reviews.cancelJob(companyId, jobId));
    }

    @Override
    public ResponseEntity<RunReviewStatus> getRunReviewStatus(UUID companyId) {
        return ResponseEntity.ok(reviews.status(companyId));
    }

    @Override
    public ResponseEntity<RunReviewSettings> getRunReviewSettings(UUID companyId) {
        return ResponseEntity.ok(reviews.settings(companyId));
    }

    @Override
    public ResponseEntity<RunReviewSettings> putRunReviewSettings(UUID companyId, RunReviewSettingsRequest request) {
        return ResponseEntity.ok(reviews.choose(companyId, request));
    }

    @Override
    public ResponseEntity<RunReviewJob> startRunReviewJob(UUID companyId, RunReviewJobRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(reviews.startJob(companyId, request));
    }
}
