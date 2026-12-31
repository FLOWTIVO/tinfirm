package com.flowtivo.tinfirm.assistant.internal;

import java.util.UUID;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

import com.flowtivo.tinfirm.shared.api.AssistantApi;
import com.flowtivo.tinfirm.shared.api.model.AssistantSettings;
import com.flowtivo.tinfirm.shared.api.model.AssistantSettingsRequest;

@RestController
@RequiredArgsConstructor
class AssistantController implements AssistantApi {

    private final AssistantSettingsService settings;

    @Override
    public ResponseEntity<AssistantSettings> getAssistant(UUID companyId) {
        return ResponseEntity.ok(settings.get(companyId));
    }

    @Override
    public ResponseEntity<AssistantSettings> putAssistant(UUID companyId, AssistantSettingsRequest request) {
        return ResponseEntity.ok(settings.put(companyId, request));
    }
}
