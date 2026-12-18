package com.flowtivo.tinfirm.assistant.internal;

import java.util.UUID;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

import com.flowtivo.tinfirm.shared.api.AssistantApi;
import com.flowtivo.tinfirm.shared.api.model.AssistantSettings;
import com.flowtivo.tinfirm.shared.api.model.AssistantSettingsRequest;

@RestController
class AssistantController implements AssistantApi {

    private final AssistantSettingsService settings;

    AssistantController(AssistantSettingsService settings) {
        this.settings = settings;
    }

    @Override
    public ResponseEntity<AssistantSettings> getAssistant(UUID companyId) {
        return ResponseEntity.ok(settings.get(companyId));
    }

    @Override
    public ResponseEntity<AssistantSettings> putAssistant(UUID companyId, AssistantSettingsRequest request) {
        return ResponseEntity.ok(settings.put(companyId, request));
    }
}
