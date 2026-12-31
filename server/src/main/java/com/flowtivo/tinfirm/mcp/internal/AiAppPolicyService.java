package com.flowtivo.tinfirm.mcp.internal;

import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.conversation.ClientLevels;
import com.flowtivo.tinfirm.identity.ConnectedApps;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.AiApp;
import com.flowtivo.tinfirm.shared.api.model.AiAppPolicy;
import com.flowtivo.tinfirm.shared.api.model.AiAppPolicyRequest;
import com.flowtivo.tinfirm.shared.api.model.AiAppsShown;
import com.flowtivo.tinfirm.shared.directory.UserDisplayNames;
import com.flowtivo.tinfirm.shared.level.SecurityLevel;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.security.ActorType;
import com.flowtivo.tinfirm.shared.security.BearerGrant;
import com.flowtivo.tinfirm.shared.security.BearerGrantHolder;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;

/**
 * Which of people's AI apps are shown conversations above {@code STANDARD} (ADR-0131, decision 8): none unless an admin
 * says otherwise. An OAuth grant's app is its client id. A personal access token names no app, so every token is one
 * entry of the choice, {@link #TOKENS}.
 */
@Service
class AiAppPolicyService implements ClientLevels {

    /** The choice's entry of every client that signs in with a personal access token. */
    static final String TOKENS = "personal-access-tokens";

    static final String TOKENS_NAME = "Personal access tokens";

    /** The most apps a choice names. */
    static final int MAX_APPS = 50;

    private static final String TARGET = "ai_app_policy";

    private final AiAppPolicyStore store;

    private final ConnectedApps apps;

    private final CompanyAccessGuard companyAccess;

    private final AuditLog auditLog;

    private final UserDisplayNames names;

    private final TimeSource time;

    AiAppPolicyService(AiAppPolicyStore store, ConnectedApps apps, CompanyAccessGuard companyAccess, AuditLog auditLog,
            UserDisplayNames names, TimeSource time) {
        this.store = store;
        this.apps = apps;
        this.companyAccess = companyAccess;
        this.auditLog = auditLog;
        this.names = names;
        this.time = time;
    }

    @Override
    @Transactional(readOnly = true)
    public SecurityLevel shownIn(UUID companyId) {
        String app = BearerGrantHolder.current().map(AiAppPolicyService::app).orElse(null);
        if (app == null) {
            return SecurityLevel.STANDARD;
        }
        companyAccess.require(companyId, CompanyPermission.VIEW_COMPANY);
        AiAppPolicyStore.Policy policy = store.of(companyId);
        boolean shown = switch (policy.shown()) {
            case NONE -> false;
            case CHOSEN -> policy.clientIds().contains(app);
            case ALL_BUT_CHOSEN -> !policy.clientIds().contains(app);
        };
        if (!shown) {
            return SecurityLevel.STANDARD;
        }
        return policy.restrictedToo() ? SecurityLevel.RESTRICTED : SecurityLevel.CONFIDENTIAL;
    }

    /** The choice's entry of a credential; null for one that is no AI app's (the Gmail add-on's link). */
    private static @Nullable String app(BearerGrant grant) {
        return switch (grant.kind()) {
            case PERSONAL_ACCESS_TOKEN -> TOKENS;
            case OAUTH_GRANT -> grant.clientId();
            case GMAIL_LINK -> null;
        };
    }

    /** The policy with every app members connected, every one it names, and the tokens (OWNER, ADMIN). */
    @Transactional(readOnly = true)
    public AiAppPolicy get(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_MODEL_ACCESS);
        return view(companyId, store.of(companyId));
    }

    /**
     * Sets the policy whole (OWNER, ADMIN) under optimistic locking: the change names the version it read, and one made
     * meanwhile is {@code 409 SETTINGS_CHANGED} with nothing written. Audited when it changes something.
     */
    @Transactional
    public AiAppPolicy put(UUID companyId, AiAppPolicyRequest request) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_MODEL_ACCESS);
        Actor actor = CurrentActor.actor();
        int version = request.getVersion();
        AiAppPolicyStore.Policy next = new AiAppPolicyStore.Policy(AiAppPolicyStore.Shown.valueOf(request.getShown()
            .getValue()), Boolean.TRUE.equals(request.getRestrictedToo()), chosen(request), version + 1, time.now(),
                actor.type() == ActorType.USER ? actor.id() : null);
        AiAppPolicyStore.Policy previous = store.lock(companyId);
        if (previous.version() == version && next.same(previous)) {
            return view(companyId, previous);
        }
        if (previous.version() != version || !store.put(companyId, next)) {
            throw ApiException.conflict(ProblemCode.SETTINGS_CHANGED, "The policy on AI apps changed since version "
                    + version + " was read: read it again and make the change on it");
        }
        auditLog.record(AuditRecord.company(companyId, AuditAction.AI_APP_POLICY_CHANGED, actor)
            .target(TARGET, companyId)
            .detail("shown", next.shown().name())
            .detail("restrictedToo", next.restrictedToo())
            .detail("apps", next.clientIds())
            .detail("previousShown", previous.shown().name())
            .detail("previousRestrictedToo", previous.restrictedToo())
            .detail("previousApps", previous.clientIds())
            .build());
        return view(companyId, next);
    }

    /** The chosen apps, sorted, each once: none for {@code NONE}, at least one for {@code CHOSEN}. */
    private List<String> chosen(AiAppPolicyRequest request) {
        List<String> requested = Objects.requireNonNullElse(request.getClientIds(), List.of());
        if (requested.stream().anyMatch(Objects::isNull)) {
            throw ApiException.invalid("Every app needs its client id", "clientIds");
        }
        List<String> clientIds = List.copyOf(new TreeSet<>(requested));
        if (request.getShown() == AiAppsShown.NONE) {
            if (!clientIds.isEmpty() || Boolean.TRUE.equals(request.getRestrictedToo())) {
                throw ApiException.invalid("With NONE there is nothing to choose: no apps, and restrictedToo false",
                        "clientIds");
            }
            return clientIds;
        }
        if (request.getShown() == AiAppsShown.CHOSEN && clientIds.isEmpty()) {
            throw ApiException.invalid("Choose at least one app, or NONE", "clientIds");
        }
        if (clientIds.size() > MAX_APPS) {
            throw ApiException.invalid("At most " + MAX_APPS + " apps", "clientIds");
        }
        for (String clientId : clientIds) {
            if (!clientId.equals(TOKENS) && !apps.valid(clientId)) {
                throw ApiException.invalid("\"" + clientId + "\" is no app: give the https address of its client "
                        + "metadata document, which is its client id", "clientIds");
            }
        }
        return clientIds;
    }

    private AiAppPolicy view(UUID companyId, AiAppPolicyStore.Policy policy) {
        Map<String, AiApp> listed = new LinkedHashMap<>();
        for (ConnectedApps.App app : apps.connectedTo(companyId)) {
            listed.put(app.clientId(), app(app, policy).members(app.members()));
        }
        for (String clientId : policy.clientIds()) {
            if (!clientId.equals(TOKENS) && !listed.containsKey(clientId)) {
                listed.put(clientId, app(apps.describe(clientId), policy).members(0));
            }
        }
        listed.put(TOKENS, new AiApp(TOKENS, TOKENS_NAME, policy.clientIds().contains(TOKENS)));
        UUID by = policy.updatedBy();
        return new AiAppPolicy(AiAppsShown.fromValue(policy.shown().name()), policy.restrictedToo(),
                new ArrayList<>(listed.values()), policy.version())
            .updatedAt(policy.updatedAt() != null ? policy.updatedAt().atOffset(ZoneOffset.UTC) : null)
            .updatedByName(by != null ? names.displayNames(List.of(by)).get(by) : null);
    }

    private static AiApp app(ConnectedApps.App app, AiAppPolicyStore.Policy policy) {
        return new AiApp(app.clientId(), app.name(), policy.clientIds().contains(app.clientId())).domain(app.domain());
    }
}
