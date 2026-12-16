package com.flowtivo.tinfirm.assistant.internal;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.agent.BuiltInAgents;
import com.flowtivo.tinfirm.agent.BuiltInModel;
import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.governance.Spend;
import com.flowtivo.tinfirm.model.PlatformModel;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.AssistantSettings;
import com.flowtivo.tinfirm.shared.api.model.AssistantSettingsRequest;
import com.flowtivo.tinfirm.shared.api.model.AssistantState;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;

/**
 * The company's Setup assistant settings (ADR-0127): whether it is offered, the model every member's turns with it
 * use, which OWNER and ADMIN choose among the models the company's own key allows ({@code MANAGE_MODEL_ACCESS}, as
 * for the memory settings), and what each member may spend on it per day (UTC). Every member reads them, with what
 * they spent today. Audited as {@code assistant_settings.changed}. Also the agent module's {@link BuiltInModel}.
 */
@Service
class AssistantSettingsService implements BuiltInModel {

    static final String TARGET = "assistant_settings";

    private final AssistantSettingsStore store;

    private final Agents agents;

    private final Principals principals;

    private final Spend spend;

    private final PlatformModel platform;

    private final CompanyAccessGuard companyAccess;

    private final AuditLog auditLog;

    private final TimeSource time;

    AssistantSettingsService(AssistantSettingsStore store, Agents agents, Principals principals, Spend spend,
            PlatformModel platform, CompanyAccessGuard companyAccess, AuditLog auditLog, TimeSource time) {
        this.store = store;
        this.agents = agents;
        this.principals = principals;
        this.spend = spend;
        this.platform = platform;
        this.companyAccess = companyAccess;
        this.auditLog = auditLog;
        this.time = time;
    }

    @Transactional(readOnly = true)
    public AssistantSettings get(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        return view(companyId);
    }

    @Transactional
    public AssistantSettings put(UUID companyId, AssistantSettingsRequest request) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_MODEL_ACCESS);
        String model = request.getModel() != null && !request.getModel().isBlank() ? request.getModel().strip()
                : null;
        if (model != null && !platform.allows(companyId, model)) {
            throw ApiException.badRequest(ProblemCode.MODEL_NOT_ALLOWED, "The company's own key does not allow "
                    + model + ": choose one of its models, or widen them under Model access");
        }
        Double cap = request.getDailyCapUsd();
        if (cap == null || cap.isNaN() || cap < 0 || cap > 1000) {
            throw ApiException.invalid("dailyCapUsd must be 0 to 1000", "dailyCapUsd");
        }
        AssistantSettingsStore.Row before = store.find(companyId);
        AssistantSettingsStore.Row after = new AssistantSettingsStore.Row(Boolean.TRUE.equals(request.getEnabled()),
                model, BigDecimal.valueOf(cap).setScale(2, RoundingMode.HALF_UP));
        List<String> changed = new ArrayList<>();
        if (before.enabled() != after.enabled()) {
            changed.add("enabled");
        }
        if (!Objects.equals(before.model(), after.model())) {
            changed.add("model");
        }
        if (before.dailyCapUsd().compareTo(after.dailyCapUsd()) != 0) {
            changed.add("dailyCapUsd");
        }
        if (!changed.isEmpty()) {
            store.save(companyId, after, time.now(), CurrentActor.requireUser().id());
            auditLog.record(AuditRecord.company(companyId, AuditAction.ASSISTANT_SETTINGS_CHANGED,
                    CurrentActor.actor())
                .target(TARGET, companyId)
                .detail("changed", changed)
                .detail("enabled", after.enabled())
                .detail("model", after.model())
                .detail("dailyCapUsd", after.dailyCapUsd().toPlainString())
                .build());
        }
        return view(companyId);
    }

    /** The model every member's turns with the Setup assistant use, in the caller's transaction; empty for none. */
    @Override
    public Optional<String> model(UUID companyId, String builtinKey) {
        return BuiltInAgents.SETUP.equals(builtinKey) ? Optional.ofNullable(store.find(companyId).model())
                : Optional.empty();
    }

    /** Whether members are offered the Setup assistant: switched on, with a cap above 0. In the caller's transaction. */
    @Override
    public boolean offered(UUID companyId, String builtinKey) {
        if (!BuiltInAgents.SETUP.equals(builtinKey)) {
            return true;
        }
        AssistantSettingsStore.Row settings = store.find(companyId);
        return settings.enabled() && settings.dailyCapUsd().signum() > 0;
    }

    /** The settings in the caller's transaction (the admission's check). */
    AssistantSettingsStore.Row settings(UUID companyId) {
        return store.find(companyId);
    }

    /** What the principal's settled runs with the agent cost today (UTC), in the caller's transaction. */
    BigDecimal spentToday(UUID companyId, UUID principalId, UUID agentId) {
        Instant now = time.now();
        Instant midnight = now.atOffset(ZoneOffset.UTC).truncatedTo(ChronoUnit.DAYS).toInstant();
        return spend.paidFor(companyId, principalId, agentId, midnight, now.plusSeconds(1)).costUsd();
    }

    private AssistantSettings view(UUID companyId) {
        AssistantSettingsStore.Row row = store.find(companyId);
        @Nullable UUID agentId = agents.builtIn(companyId, BuiltInAgents.SETUP).map(AgentInfo::id).orElse(null);
        @Nullable UUID principalId = principals.ofMember(companyId, CurrentActor.requireUser().id())
            .map(PrincipalInfo::id)
            .orElse(null);
        BigDecimal spent = agentId != null && principalId != null ? spentToday(companyId, principalId, agentId)
                : BigDecimal.ZERO;
        AssistantState state = !row.enabled() ? AssistantState.OFF
                : agentId == null ? AssistantState.NO_AGENT : AssistantState.READY;
        return new AssistantSettings(row.enabled(), row.dailyCapUsd().doubleValue(), spent.doubleValue(), state)
            .model(row.model())
            .agentId(agentId);
    }
}
