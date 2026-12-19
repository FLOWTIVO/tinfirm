package com.flowtivo.tinfirm.model.internal;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.model.ModelHostings;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.ModelHostingEntry;
import com.flowtivo.tinfirm.shared.api.model.ModelHostingList;
import com.flowtivo.tinfirm.shared.api.model.ModelHostingOf;
import com.flowtivo.tinfirm.shared.api.model.ModelHostingRequest;
import com.flowtivo.tinfirm.shared.directory.UserDisplayNames;
import com.flowtivo.tinfirm.shared.level.ModelHosting;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.security.ActorType;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.AfterTransaction;
import com.flowtivo.tinfirm.shared.web.ApiException;

/**
 * Where the company's models run (ADR-0131, decision 2): the hostings its admins confirm, the port other modules read
 * them through, and Tinfirm's suggestions from the gateway's deployments, which it never applies by itself.
 */
@Service
class ModelHostingService implements ModelHostings {

    private static final String TARGET = "model_hosting";

    /** The longest model name, as a key's models take it. */
    static final int MAX_MODEL_NAME = 200;

    private final TransactionTemplate transactions;

    /** The reads before a call to the gateway: bookkeeping, not the request's change. */
    private final TransactionTemplate lookups;

    private final CompanyAccessGuard companyAccess;

    private final ModelHostingStore store;

    private final ModelSettingsStore settings;

    private final Gateways gateways;

    private final GatewayAdapter adapter;

    private final AuditLog auditLog;

    private final UserDisplayNames names;

    private final TimeSource time;

    ModelHostingService(PlatformTransactionManager transactionManager, CompanyAccessGuard companyAccess,
            ModelHostingStore store, ModelSettingsStore settings, Gateways gateways, GatewayAdapter adapter,
            AuditLog auditLog, UserDisplayNames names, TimeSource time) {
        this.transactions = new TransactionTemplate(transactionManager);
        this.lookups = new TransactionTemplate(transactionManager);
        this.lookups.setName(AfterTransaction.BOOKKEEPING);
        this.companyAccess = companyAccess;
        this.store = store;
        this.settings = settings;
        this.gateways = gateways;
        this.adapter = adapter;
        this.auditLog = auditLog;
        this.names = names;
        this.time = time;
    }

    // ---- the port --------------------------------------------------------------------------------------------------

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public ModelHosting of(UUID companyId, @Nullable String model) {
        if (model == null || model.isBlank()) {
            return ModelHosting.CLOUD;
        }
        return ModelHostings.match(confirmed(companyId), model);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Map<String, ModelHosting> confirmed(UUID companyId) {
        Map<String, ModelHosting> rows = new LinkedHashMap<>();
        for (ModelHostingStore.HostingRow row : store.all(companyId)) {
            rows.put(row.model(), row.hosting());
        }
        return rows;
    }

    /**
     * The hosting of each model the gateway lists, and every confirmed one ({@code GatewayModelList.hosting}), in the
     * caller's transaction: the gateway's list read already.
     */
    List<ModelHostingOf> hostingOf(UUID companyId, List<String> listed) {
        Map<String, ModelHosting> rows = confirmed(companyId);
        Map<String, ModelHostingOf> answer = new TreeMap<>();
        for (String model : listed) {
            answer.put(model, new ModelHostingOf(model, ModelHostings.match(rows, model).api(),
                    rows.containsKey(model) || ModelHostings.matchedBy(rows, model) != null));
        }
        rows.forEach((model, hosting) -> answer.putIfAbsent(model, new ModelHostingOf(model, hosting.api(), true)));
        return new ArrayList<>(answer.values());
    }

    // ---- the API ---------------------------------------------------------------------------------------------------

    /**
     * Every model the gateway lists and every confirmed hosting, with Tinfirm's suggestions (OWNER, ADMIN). The gateway
     * is read outside any transaction; one that does not answer leaves the confirmed hostings listed.
     */
    ModelHostingList list(UUID companyId) {
        record Read(List<ModelHostingStore.HostingRow> rows, @Nullable Gateway gateway) {
        }
        Read read = Objects.requireNonNull(transactions.execute(status -> {
            companyAccess.require(companyId, CompanyPermission.MANAGE_MODEL_ACCESS);
            Gateway gateway = settings.find(companyId)
                .filter(ModelSettingsStore.SettingsRow::relayEnabled)
                .flatMap(gateways::of)
                .filter(Gateway::managed)
                .orElse(null);
            return new Read(store.all(companyId), gateway);
        }));
        ModelHostingList.SuggestionsEnum state = ModelHostingList.SuggestionsEnum.NONE;
        String error = null;
        List<String> served = List.of();
        Map<String, List<GatewayAdapter.Deployment>> deployments = new LinkedHashMap<>();
        if (read.gateway() != null) {
            try {
                served = adapter.models(read.gateway());
                for (GatewayAdapter.Deployment deployment : adapter.deployments(read.gateway())) {
                    deployments.computeIfAbsent(deployment.modelName(), name -> new ArrayList<>()).add(deployment);
                }
                state = ModelHostingList.SuggestionsEnum.READ;
            }
            catch (LiteLlmException ex) {
                state = ModelHostingList.SuggestionsEnum.FAILED;
                error = ex.getMessage();
            }
        }
        Map<String, ModelHosting> confirmed = new LinkedHashMap<>();
        Map<String, ModelHostingStore.HostingRow> byName = new LinkedHashMap<>();
        Set<UUID> setters = new HashSet<>();
        for (ModelHostingStore.HostingRow row : read.rows()) {
            confirmed.put(row.model(), row.hosting());
            byName.put(row.model(), row);
            if (row.updatedBy() != null) {
                setters.add(row.updatedBy());
            }
        }
        Map<UUID, String> setterNames = setters.isEmpty() ? Map.of()
                : Objects.requireNonNull(lookups.execute(status -> names.displayNames(setters)));
        Set<String> servedSet = new HashSet<>(served);
        TreeSet<String> all = new TreeSet<>(served);
        all.addAll(deployments.keySet());
        all.addAll(byName.keySet());
        List<ModelHostingEntry> items = new ArrayList<>();
        for (String model : all) {
            ModelHostingStore.HostingRow row = byName.get(model);
            ModelHostingSuggestions.Suggestion suggestion = ModelHostingSuggestions
                .suggest(deployments.getOrDefault(model, List.of()));
            ModelHostingEntry entry = new ModelHostingEntry(model, servedSet.contains(model),
                    ModelHostings.match(confirmed, model).api())
                .hosting(row != null ? row.hosting().api() : null)
                .matchedBy(ModelHostings.matchedBy(confirmed, model))
                .suggested(suggestion != null ? suggestion.hosting().api() : null)
                .suggestedFrom(suggestion != null ? new ArrayList<>(suggestion.from())
                        : describeAll(deployments.getOrDefault(model, List.of())))
                .updatedAt(row != null ? OffsetDateTime.ofInstant(row.updatedAt(), ZoneOffset.UTC) : null)
                .updatedByName(row != null && row.updatedBy() != null ? setterNames.get(row.updatedBy()) : null);
            items.add(entry);
        }
        return new ModelHostingList(items, state).suggestionsError(error);
    }

    /**
     * Confirms a model's hosting, or forgets it (OWNER, ADMIN), audited as {@code model_hosting.changed} when it
     * changes something.
     */
    ModelHostingOf put(UUID companyId, ModelHostingRequest request) {
        String model = request.getModel() == null ? "" : request.getModel().strip();
        if (!validName(model)) {
            throw ApiException.invalid("A model is a name as the gateway lists it, without whitespace, or a prefix of "
                    + "one followed by `*`; never `*` alone, and at most " + MAX_MODEL_NAME + " characters", "model");
        }
        ModelHosting hosting = request.getHosting() != null ? ModelHosting.valueOf(request.getHosting().getValue())
                : null;
        return Objects.requireNonNull(transactions.execute(status -> {
            companyAccess.require(companyId, CompanyPermission.MANAGE_MODEL_ACCESS);
            Optional<ModelHostingStore.HostingRow> current = store.lock(companyId, model);
            ModelHosting previous = current.map(ModelHostingStore.HostingRow::hosting).orElse(null);
            if (previous != hosting) {
                Instant now = time.now();
                Actor actor = CurrentActor.actor();
                if (hosting == null) {
                    store.delete(companyId, model);
                }
                else {
                    store.put(companyId, model, hosting, now, actor.type() == ActorType.USER ? actor.id() : null);
                }
                auditLog.record(AuditRecord.company(companyId, AuditAction.MODEL_HOSTING_CHANGED, actor)
                    .target(TARGET, companyId)
                    .detail("model", model)
                    .detail("hosting", hosting != null ? hosting.name() : null)
                    .detail("previousHosting", previous != null ? previous.name() : null)
                    .build());
            }
            Map<String, ModelHosting> rows = confirmed(companyId);
            return new ModelHostingOf(model, ModelHostings.match(rows, model).api(),
                    rows.containsKey(model) || ModelHostings.matchedBy(rows, model) != null);
        }));
    }

    /**
     * A name as a key's models take it, without a space of any kind or a control character (more than the table's
     * check, {@code \s}, refuses), with a {@code *} only at its end and never alone, at most {@value #MAX_MODEL_NAME}
     * characters with it.
     */
    static boolean validName(String model) {
        if (model.isEmpty() || model.length() > MAX_MODEL_NAME || model.equals("*")) {
            return false;
        }
        for (int i = 0; i < model.length(); i++) {
            char c = model.charAt(i);
            if (Character.isWhitespace(c) || Character.isSpaceChar(c) || Character.isISOControl(c)
                    || c == '*' && i != model.length() - 1) {
                return false;
            }
        }
        return true;
    }

    private static List<String> describeAll(List<GatewayAdapter.Deployment> deployments) {
        return new ArrayList<>(deployments.stream().map(ModelHostingSuggestions::line).toList());
    }

}
