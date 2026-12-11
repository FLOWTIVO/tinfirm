package com.flowtivo.tinfirm.system.internal.http;

import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.regex.Pattern;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import org.jspecify.annotations.Nullable;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * The networks the deployment declares (ADR-0122), keyed by their key: {@code TINFIRM_NETWORKS_<KEY>_NAME},
 * {@code _PROXY}, {@code _COMPANIES} and {@code _ALLOW_HTTP}, as Spring's relaxed binding reads them. A network is a
 * gateway the operator runs beside a VPN client (an OpenVPN, a NetBird or a Tailscale network, any other): an HTTP
 * proxy that reaches the MCP servers only that network reaches, and refuses every other destination. Whoever manages a
 * company MCP server chooses whether it is reached directly or through one of the networks declared for the company.
 * A key is lower-case letters and digits, starting with a letter, so that it survives an environment variable's name;
 * the server does not start with another, nor with a declaration that is not complete.
 *
 * @param networks the declarations by key, in key order
 */
@Validated
@ConfigurationProperties("tinfirm")
public record NetworkProperties(@DefaultValue Map<String, @Valid Declaration> networks) {

    /** A network's key, as a company's is (ADR-0075): it is a part of the variables' names. */
    public static final Pattern KEY = Pattern.compile("^[a-z][a-z0-9]{0,39}$");

    public NetworkProperties {
        for (Map.Entry<String, Declaration> entry : networks.entrySet()) {
            String key = entry.getKey();
            if (!KEY.matcher(key).matches()) {
                throw new IllegalArgumentException("tinfirm.networks." + key + ": a network's key is 1 to 40 "
                        + "lower-case letters and digits, starting with a letter");
            }
            for (String company : entry.getValue().companies()) {
                if (!KEY.matcher(company).matches()) {
                    throw new IllegalArgumentException(variable(key, "COMPANIES") + " names companies by their keys "
                            + "(TINFIRM_COMPANIES_<KEY>_*), lower-case letters and digits, separated by commas, not "
                            + company);
                }
            }
        }
        networks = Collections.unmodifiableMap(new TreeMap<>(networks));
    }

    /** The declaration of the network with this key; empty for a key the deployment does not declare. */
    public Optional<Declaration> find(@Nullable String key) {
        return key != null ? Optional.ofNullable(networks.get(key)) : Optional.empty();
    }

    /** The name of a network's variable, e.g. {@code TINFIRM_NETWORKS_OFFICE_PROXY}. */
    public static String variable(String key, String suffix) {
        return "TINFIRM_NETWORKS_" + key.toUpperCase(Locale.ROOT) + "_" + suffix;
    }

    /**
     * @param name      {@code TINFIRM_NETWORKS_<KEY>_NAME}: what the people who manage MCP servers choose it by
     * @param proxy     {@code TINFIRM_NETWORKS_<KEY>_PROXY}: the gateway, {@code http://host:port} without
     *                  credentials, a path or a query, which the server sends every request of the network's servers
     *                  to, https as a {@code CONNECT} tunnel and http in absolute form
     * @param companies {@code TINFIRM_NETWORKS_<KEY>_COMPANIES}: the keys of the companies whose MCP servers may use
     *                  it, separated by commas; empty for every company of the instance, whose operator vouches for
     *                  all their admins (ADR-0102)
     * @param allowHttp {@code TINFIRM_NETWORKS_<KEY>_ALLOW_HTTP}: accept http endpoints through it; off by default,
     *                  since a token would travel in clear text from the gateway on, where the VPN's encryption ends
     */
    public record Declaration(@NotBlank @Size(max = 100) String name, @NotBlank String proxy,
            @DefaultValue List<String> companies, @DefaultValue("false") boolean allowHttp) {

        public Declaration {
            companies = companies.stream().map(String::strip).filter(company -> !company.isEmpty()).toList();
        }

        /** Whether a company with this key may use the network; a company without a key only when all may. */
        public boolean admits(@Nullable String companyKey) {
            return companies.isEmpty() || companyKey != null && companies.contains(companyKey);
        }

        @Override
        public String toString() {
            return "Declaration[name=" + name + ", companies=" + companies + ", allowHttp=" + allowHttp + "]";
        }
    }
}
