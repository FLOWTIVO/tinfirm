package com.flowtivo.tinfirm.system.internal;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import com.flowtivo.tinfirm.company.CompanyDirectory;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.internal.http.NetworkProperties;

/**
 * The operator's networks as a company sees them (ADR-0122): those the deployment declares for it
 * ({@code TINFIRM_NETWORKS_<KEY>_COMPANIES}, every company when empty). A company's key, which a declaration names it
 * by, is read once from the company module and kept: a company's key never changes once it has one. A system whose
 * network the deployment no longer declares for its company is reached through none: its calls send nothing
 * ({@link SystemClients#http(SystemStore.SystemRow)}), and nothing falls back to a direct request.
 */
@Component
class Networks {

    /** A network a company may choose for its MCP servers. */
    record Network(String key, String name, boolean allowHttp) {
    }

    private final NetworkProperties properties;

    private final CompanyDirectory companies;

    private final SystemTransactions transactions;

    /** The companies' keys, read once each; a company without a key is not kept, and read again next time. */
    private final Map<UUID, String> keys = new ConcurrentHashMap<>();

    Networks(NetworkProperties properties, CompanyDirectory companies, SystemTransactions transactions) {
        this.properties = properties;
        this.companies = companies;
        this.transactions = transactions;
    }

    /** The networks the deployment declares for the company, in key order. */
    List<Network> of(UUID companyId) {
        return properties.networks().entrySet().stream()
            .filter(entry -> admits(entry.getValue(), companyId))
            .map(entry -> new Network(entry.getKey(), entry.getValue().name(), entry.getValue().allowHttp()))
            .toList();
    }

    /** The network with this key, when the deployment declares it for the company. */
    Optional<Network> find(UUID companyId, @Nullable String key) {
        return properties.find(key)
            .filter(declaration -> admits(declaration, companyId))
            .map(declaration -> new Network(Objects.requireNonNull(key), declaration.name(),
                    declaration.allowHttp()));
    }

    /** Whether the company's servers may be reached through the network: declared, and declared for the company. */
    boolean usable(UUID companyId, @Nullable String key) {
        return find(companyId, key).isPresent();
    }

    /**
     * The network a company MCP server is to be reached through, as a registration or a change names it: null for
     * none (absent or blank), else the key of a network the deployment declares for the company.
     *
     * @throws ApiException {@code 400 NETWORK_INVALID} for a personal server, which never goes through a network,
     *                      and for a key the deployment does not declare for the company; {@code 400
     *                      SYSTEM_KIND_INVALID} for any kind but an MCP server
     */
    @Nullable String require(UUID companyId, SystemKind kind, boolean personal,
            @Nullable String requested) {
        if (requested == null || requested.isBlank()) {
            return null;
        }
        if (kind != SystemKind.MCP) {
            throw ApiException.badRequest(ProblemCode.SYSTEM_KIND_INVALID, "Only an MCP server is reached through a "
                    + "network");
        }
        if (personal) {
            throw ApiException.badRequest(ProblemCode.NETWORK_INVALID, "A personal MCP server is never reached "
                    + "through a network");
        }
        String key = requested.strip();
        if (!usable(companyId, key)) {
            throw ApiException.badRequest(ProblemCode.NETWORK_INVALID, "The deployment declares no network "
                    + key + " for this company: choose one it declares, or none");
        }
        return key;
    }

    private boolean admits(NetworkProperties.Declaration declaration, UUID companyId) {
        return declaration.companies().isEmpty() || declaration.admits(keyOf(companyId));
    }

    /**
     * The company's key: in the caller's transaction and tenant context when it has one (which sees the company), else
     * in a lookup of its own in the company's context.
     */
    private @Nullable String keyOf(UUID companyId) {
        String kept = keys.get(companyId);
        if (kept != null) {
            return kept;
        }
        Optional<String> key = TransactionSynchronizationManager.isActualTransactionActive()
                ? companies.keyOf(companyId)
                : transactions.lookupInCompany(companyId, () -> companies.keyOf(companyId));
        key.ifPresent(value -> keys.put(companyId, value));
        return key.orElse(null);
    }
}
