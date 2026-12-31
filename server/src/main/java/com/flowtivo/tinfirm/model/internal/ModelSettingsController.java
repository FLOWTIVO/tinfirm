package com.flowtivo.tinfirm.model.internal;

import java.util.UUID;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

import com.flowtivo.tinfirm.shared.api.ModelSettingsApi;
import com.flowtivo.tinfirm.shared.api.model.AllowedModelsWithoutPrice;
import com.flowtivo.tinfirm.shared.api.model.GatewayModelList;
import com.flowtivo.tinfirm.shared.api.model.ModelHostingList;
import com.flowtivo.tinfirm.shared.api.model.ModelHostingOf;
import com.flowtivo.tinfirm.shared.api.model.ModelHostingRequest;
import com.flowtivo.tinfirm.shared.api.model.ModelKeyRotationRequest;
import com.flowtivo.tinfirm.shared.api.model.ModelSettings;
import com.flowtivo.tinfirm.shared.api.model.ModelSettingsRequest;
import com.flowtivo.tinfirm.shared.api.model.ModelSettingsTestResult;
import com.flowtivo.tinfirm.shared.api.model.ModelWithoutPriceRequest;

@RestController
class ModelSettingsController implements ModelSettingsApi {

    private final ModelSettingsService settings;

    private final ModelKeyRotationService rotation;

    private final ModelHostingService hosting;

    private final ModelsWithoutPriceService withoutPrice;

    ModelSettingsController(ModelSettingsService settings, ModelKeyRotationService rotation,
            ModelHostingService hosting, ModelsWithoutPriceService withoutPrice) {
        this.settings = settings;
        this.rotation = rotation;
        this.hosting = hosting;
        this.withoutPrice = withoutPrice;
    }

    @Override
    public ResponseEntity<ModelSettings> getModelSettings(UUID companyId) {
        return ResponseEntity.ok(settings.get(companyId));
    }

    @Override
    public ResponseEntity<ModelSettings> putModelSettings(UUID companyId, ModelSettingsRequest request) {
        return ResponseEntity.ok(settings.put(companyId, request));
    }

    @Override
    public ResponseEntity<ModelSettingsTestResult> testModelSettings(UUID companyId) {
        return ResponseEntity.ok(settings.test(companyId));
    }

    @Override
    public ResponseEntity<GatewayModelList> listGatewayModels(UUID companyId) {
        return ResponseEntity.ok(settings.models(companyId));
    }

    @Override
    public ResponseEntity<ModelHostingList> listModelHosting(UUID companyId) {
        return ResponseEntity.ok(hosting.list(companyId));
    }

    @Override
    public ResponseEntity<ModelHostingOf> putModelHosting(UUID companyId, ModelHostingRequest request) {
        return ResponseEntity.ok(hosting.put(companyId, request));
    }

    @Override
    public ResponseEntity<AllowedModelsWithoutPrice> listAllowedModelsWithoutPrice(UUID companyId) {
        return ResponseEntity.ok(withoutPrice.list(companyId));
    }

    @Override
    public ResponseEntity<AllowedModelsWithoutPrice> putModelWithoutPrice(UUID companyId,
            ModelWithoutPriceRequest request) {
        return ResponseEntity.ok(withoutPrice.put(companyId, request));
    }

    @Override
    public ResponseEntity<ModelKeyRotationRequest> rotateCompanyModelKeys(UUID companyId) {
        return ResponseEntity.accepted().body(rotation.rotateAll(companyId));
    }
}
