package com.flowtivo.tinfirm.system.internal.http;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.BindException;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.env.SystemEnvironmentPropertySource;

/**
 * The operator's networks as the deployment declares them (ADR-0122): {@code TINFIRM_NETWORKS_<KEY>_*} variables, as
 * Spring's relaxed binding reads them; a key or a company key that would not survive a variable's name refuses to
 * start, and a declaration never prints its gateway.
 */
class NetworkPropertiesTest {

    private static NetworkProperties bind(Map<String, Object> variables) {
        StandardEnvironment environment = new StandardEnvironment();
        MutablePropertySources sources = environment.getPropertySources();
        sources.forEach(source -> sources.remove(source.getName()));
        sources.addFirst(new SystemEnvironmentPropertySource(
                StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME, variables));
        return new Binder(ConfigurationPropertySources.get(environment))
            .bindOrCreate("tinfirm", NetworkProperties.class);
    }

    @Test
    void theVariablesDeclareTheNetworks() {
        NetworkProperties properties = bind(Map.of(
                "TINFIRM_NETWORKS_OFFICE_NAME", "Office (OpenVPN)",
                "TINFIRM_NETWORKS_OFFICE_PROXY", "http://egress-office:3128",
                "TINFIRM_NETWORKS_LAB_NAME", "Lab (NetBird)",
                "TINFIRM_NETWORKS_LAB_PROXY", "http://egress-lab:3128",
                "TINFIRM_NETWORKS_LAB_COMPANIES", "acme, beta",
                "TINFIRM_NETWORKS_LAB_ALLOW_HTTP", "true"));

        assertThat(properties.networks()).containsOnlyKeys("lab", "office");
        assertThat(properties.networks().keySet()).containsExactly("lab", "office");
        NetworkProperties.Declaration lab = properties.find("lab").orElseThrow();
        assertThat(lab.name()).isEqualTo("Lab (NetBird)");
        assertThat(lab.proxy()).isEqualTo("http://egress-lab:3128");
        assertThat(lab.companies()).containsExactly("acme", "beta");
        assertThat(lab.allowHttp()).isTrue();
        assertThat(lab.admits("acme")).isTrue();
        assertThat(lab.admits("gamma")).isFalse();
        assertThat(lab.admits(null)).isFalse();
        NetworkProperties.Declaration office = properties.find("office").orElseThrow();
        assertThat(office.companies()).isEmpty();
        assertThat(office.allowHttp()).isFalse();
        assertThat(office.admits(null)).isTrue();
        assertThat(properties.find("nope")).isEmpty();
        assertThat(properties.find(null)).isEmpty();
        assertThat(bind(Map.of()).networks()).isEmpty();
    }

    @Test
    void aKeyOrACompanyThatIsNotAKeyRefusesToStart() {
        assertThatThrownBy(() -> new NetworkProperties(Map.of("my-net",
                new NetworkProperties.Declaration("Mine", "http://egress:3128", List.of(), false))))
            .hasMessageContaining("tinfirm.networks.my-net: a network's key is 1 to 40 lower-case letters");
        assertThatThrownBy(() -> bind(Map.of("TINFIRM_NETWORKS_OFFICE_NAME", "Office",
                "TINFIRM_NETWORKS_OFFICE_PROXY", "http://egress:3128",
                "TINFIRM_NETWORKS_OFFICE_COMPANIES", "acme,Beta Corp")))
            .isInstanceOf(BindException.class)
            .rootCause()
            .hasMessageContaining("TINFIRM_NETWORKS_OFFICE_COMPANIES names companies by their keys");
    }

    @Test
    void aVariableIsNamedAsTheOperatorSetsIt() {
        assertThat(NetworkProperties.variable("office", "PROXY")).isEqualTo("TINFIRM_NETWORKS_OFFICE_PROXY");
        assertThat(NetworkProperties.variable("lab2", "ALLOW_HTTP")).isEqualTo("TINFIRM_NETWORKS_LAB2_ALLOW_HTTP");
    }

    @Test
    void aDeclarationNeverPrintsItsGateway() {
        NetworkProperties.Declaration declaration = new NetworkProperties.Declaration("Office",
                "http://egress-office.internal:3128", List.of("acme"), false);
        assertThat(declaration.toString()).doesNotContain("egress-office").contains("Office").contains("acme");
    }
}
