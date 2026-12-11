package com.flowtivo.tinfirm.agent.internal;

import java.util.UUID;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

import com.flowtivo.tinfirm.shared.api.AccessReviewsApi;
import com.flowtivo.tinfirm.shared.api.model.AccessReview;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewMarkRequest;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewRemovalRequest;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewSettings;
import com.flowtivo.tinfirm.shared.api.model.DueAccessReviews;

@RestController
class AccessReviewsController implements AccessReviewsApi {

    private final AccessReviewService reviews;

    AccessReviewsController(AccessReviewService reviews) {
        this.reviews = reviews;
    }

    @Override
    public ResponseEntity<AccessReview> getAgentAccessReview(UUID companyId, UUID agentId) {
        return ResponseEntity.ok(reviews.get(companyId, agentId));
    }

    @Override
    public ResponseEntity<AccessReview> markAgentAccessReviewed(UUID companyId, UUID agentId,
            AccessReviewMarkRequest request) {
        return ResponseEntity.ok(reviews.markReviewed(companyId, agentId, request));
    }

    @Override
    public ResponseEntity<AccessReview> removeAgentAccess(UUID companyId, UUID agentId,
            AccessReviewRemovalRequest request) {
        return ResponseEntity.ok(reviews.remove(companyId, agentId, request));
    }

    @Override
    public ResponseEntity<DueAccessReviews> listDueAccessReviews(UUID companyId) {
        return ResponseEntity.ok(reviews.listDue(companyId));
    }

    @Override
    public ResponseEntity<AccessReviewSettings> getAccessReviewSettings(UUID companyId) {
        return ResponseEntity.ok(reviews.settings(companyId));
    }

    @Override
    public ResponseEntity<AccessReviewSettings> putAccessReviewSettings(UUID companyId, AccessReviewSettings request) {
        return ResponseEntity.ok(reviews.putSettings(companyId, request));
    }
}
