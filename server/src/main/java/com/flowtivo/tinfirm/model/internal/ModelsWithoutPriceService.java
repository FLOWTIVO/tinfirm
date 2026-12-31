package com.flowtivo.tinfirm.model.internal;

import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.AllowedModelWithoutPrice;
import com.flowtivo.tinfirm.shared.api.model.AllowedModelsWithoutPrice;
import com.flowtivo.tinfirm.shared.api.model.ModelWithoutPriceRequest;
import com.flowtivo.tinfirm.shared.directory.UserDisplayNames;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.security.ActorType;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;

/**
 * Which models without a price the company takes (ADR-0135, decision 8), each by its name: the relay
 * ({@link ModelRelayService}) and the company's own key ({@link PlatformModelService}) pass them, and no budget limits
 * them. A model's name is what a run asks the gateway for, a name that only a wildcard of the gateway serves included.
 */
@Service
class ModelsWithoutPriceService {

    /** The most models a company allows. */
    static final int MAX_ALLOWED = 200;

    private static final String TARGET = "model_without_price";

    private final CompanyAccessGuard companyAccess;

    private final ModelsWithoutPriceStore store;

    private final AuditLog auditLog;

    private final UserDisplayNames names;

    private final TimeSource time;

    ModelsWithoutPriceService(CompanyAccessGuard companyAccess, ModelsWithoutPriceStore store, AuditLog auditLog,
            UserDisplayNames names, TimeSource time) {
        this.companyAccess = companyAccess;
        this.store = store;
        this.auditLog = auditLog;
        this.names = names;
        this.time = time;
    }

    /** The allowed models, with who allowed each and when (OWNER, ADMIN). */
    @Transactional(readOnly = true)
    public AllowedModelsWithoutPrice list(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_MODEL_ACCESS);
        return view(companyId);
    }

    /** Allows a model, or refuses it again (OWNER, ADMIN): audited when it changes something. */
    @Transactional
    public AllowedModelsWithoutPrice put(UUID companyId, ModelWithoutPriceRequest request) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_MODEL_ACCESS);
        String model = request.getModel().strip();
        if (!ModelHostingService.validName(model) || model.endsWith("*")) {
            throw ApiException.invalid("A model is its whole name as agents ask the gateway for it: without "
                    + "whitespace, without `*`, and at most 200 characters", "model");
        }
        Actor actor = CurrentActor.actor();
        boolean allowed = request.getAllowed();
        boolean changed = allowed
                ? store.add(companyId, model, time.now(), actor.type() == ActorType.USER ? actor.id() : null)
                : store.remove(companyId, model);
        if (changed) {
            if (allowed && store.all(companyId).size() > MAX_ALLOWED) {
                throw ApiException.invalid("At most " + MAX_ALLOWED + " models without a price", "model");
            }
            auditLog.record(AuditRecord.company(companyId, AuditAction.MODEL_WITHOUT_PRICE_CHANGED, actor)
                .target(TARGET, companyId)
                .detail("model", model)
                .detail("allowed", allowed)
                .build());
        }
        return view(companyId);
    }

    private AllowedModelsWithoutPrice view(UUID companyId) {
        List<ModelsWithoutPriceStore.Allowed> rows = store.all(companyId);
        Map<UUID, String> people = names.displayNames(rows.stream()
            .map(ModelsWithoutPriceStore.Allowed::allowedBy)
            .filter(Objects::nonNull)
            .collect(Collectors.toSet()));
        return new AllowedModelsWithoutPrice(rows.stream()
            .map(row -> new AllowedModelWithoutPrice(row.model(), row.allowedAt().atOffset(ZoneOffset.UTC))
                .allowedByName(row.allowedBy() != null ? people.get(row.allowedBy()) : null))
            .toList());
    }
}
