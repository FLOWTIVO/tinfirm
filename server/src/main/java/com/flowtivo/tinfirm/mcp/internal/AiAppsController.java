package com.flowtivo.tinfirm.mcp.internal;

import java.util.UUID;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

import com.flowtivo.tinfirm.shared.api.AiAppsApi;
import com.flowtivo.tinfirm.shared.api.model.AiAppPolicy;
import com.flowtivo.tinfirm.shared.api.model.AiAppPolicyRequest;

/** Which AI apps are shown conversations above Standard ({@link AiAppPolicyService}), in the REST API. */
@RestController
@RequiredArgsConstructor
class AiAppsController implements AiAppsApi {

    private final AiAppPolicyService policies;

    @Override
    public ResponseEntity<AiAppPolicy> getAiAppPolicy(UUID companyId) {
        return ResponseEntity.ok(policies.get(companyId));
    }

    @Override
    public ResponseEntity<AiAppPolicy> putAiAppPolicy(UUID companyId, AiAppPolicyRequest request) {
        return ResponseEntity.ok(policies.put(companyId, request));
    }
}
