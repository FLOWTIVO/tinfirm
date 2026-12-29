package com.flowtivo.tinfirm.system.internal.http;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.List;
import java.util.Locale;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The push services of the browsers (ADR-0133): Google's (Chrome and those built on it), Mozilla's (Firefox), Apple's
 * (Safari) and Microsoft's (Edge). A member's browser names its endpoint, so nothing else may be one. Not configured in
 * production: the property exists so that the tests reach a stub on {@code localhost}
 * ({@code tinfirm.push.endpoints.*}, no variables), and the server refuses to start with it changed outside the
 * {@code test} and {@code e2e} profiles ({@link FixedEndpoints}).
 *
 * @param hosts the hosts, or suffixes starting with a dot
 */
@ConfigurationProperties("tinfirm.push.endpoints")
public record PushEndpoints(@DefaultValue({ "fcm.googleapis.com", ".push.services.mozilla.com", ".push.apple.com",
        ".notify.windows.com" }) List<String> hosts) {

    public PushEndpoints {
        hosts = List.copyOf(hosts);
    }

    /** Whether the URL is an endpoint of one of the services: https, without a port, credentials or a fragment. */
    public boolean allows(String url) {
        URI uri;
        try {
            uri = new URI(url);
        }
        catch (URISyntaxException ex) {
            return false;
        }
        String host = uri.getHost();
        if (host == null || uri.getRawUserInfo() != null || uri.getRawFragment() != null) {
            return false;
        }
        // The tests' stub speaks http on a port of its own.
        boolean stub = "localhost".equals(host);
        if (!stub && (!"https".equals(uri.getScheme()) || uri.getPort() != -1)) {
            return false;
        }
        String name = host.toLowerCase(Locale.ROOT);
        return hosts.stream().anyMatch(allowed -> allowed.startsWith(".") ? name.endsWith(allowed)
                : name.equals(allowed));
    }
}
