package com.flowtivo.tinfirm.identity.internal;

import java.net.URI;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.identity.ConnectedApps;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.time.Timestamps;

/**
 * {@link ConnectedApps}, from the authorization server's own tables, which are the instance's: the authorizations whose
 * {@code resource} is the company's endpoint and which hold a token that has not expired. A revoked grant has no
 * authorization ({@link OAuthGrantService}).
 */
@Component
class ConnectedAppsImpl implements ConnectedApps {

    private final JdbcClient jdbc;

    private final OAuthClients clients;

    private final OAuthResources resources;

    private final TimeSource time;

    ConnectedAppsImpl(JdbcClient jdbc, OAuthClients clients, OAuthResources resources, TimeSource time) {
        this.jdbc = jdbc;
        this.clients = clients;
        this.resources = resources;
        this.time = time;
    }

    private record Connected(String registeredClientId, int members) {
    }

    @Override
    @Transactional(readOnly = true)
    public List<App> connectedTo(UUID companyId) {
        List<Connected> rows = jdbc.sql("SELECT registered_client_id, count(DISTINCT principal_name) AS members"
                + " FROM oauth2_authorization WHERE " + OAuthGrantService.RESOURCE + " = :resource"
                + " AND greatest(refresh_token_expires_at, access_token_expires_at) > :now"
                + " GROUP BY registered_client_id")
            .param("resource", resources.resource(companyId))
            .param("now", Timestamps.ts(time.now()))
            .query((rs, n) -> new Connected(rs.getString("registered_client_id"), rs.getInt("members")))
            .list();
        List<App> apps = new ArrayList<>();
        for (Connected row : rows) {
            OAuthClients.ClientInfo info = clients.describeById(row.registeredClientId());
            if (info != null) {
                apps.add(new App(info.clientId(), info.name(), info.domain(), row.members()));
            }
        }
        apps.sort(Comparator.comparing(App::name, String.CASE_INSENSITIVE_ORDER).thenComparing(App::clientId));
        return apps;
    }

    @Override
    @Transactional(readOnly = true)
    public App describe(String clientId) {
        OAuthClients.ClientInfo info = clients.describeStored(clientId);
        return info != null ? new App(info.clientId(), info.name(), info.domain(), 0)
                : new App(clientId, clientId, host(clientId), 0);
    }

    @Override
    @Transactional(readOnly = true)
    public boolean valid(String clientId) {
        return clients.valid(clientId);
    }

    private static @Nullable String host(String clientId) {
        try {
            return URI.create(clientId).getHost();
        }
        catch (IllegalArgumentException ex) {
            return null;
        }
    }
}
