package com.flowtivo.tinfirm.system.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.company.CompanyDirectory;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.internal.http.NetworkProperties;

/**
 * The networks a company may choose for its MCP servers (ADR-0122): those the deployment declares for every company,
 * and those that name the company's key; never for a personal server, never for another kind, never one the
 * deployment does not declare for the company.
 */
class NetworksTest {

    private static final UUID ACME = UUID.randomUUID();

    private static final UUID BETA = UUID.randomUUID();

    private static final UUID KEYLESS = UUID.randomUUID();

    private final CompanyDirectory companies = mock(CompanyDirectory.class);

    private final SystemTransactions transactions = mock(SystemTransactions.class);

    private final Networks networks = new Networks(new NetworkProperties(Map.of(
            "office", new NetworkProperties.Declaration("Office (OpenVPN)", "http://egress-office:3128", List.of(),
                    false),
            "lab", new NetworkProperties.Declaration("Lab (NetBird)", "http://egress-lab:3128", List.of(" acme ", ""),
                    true))),
            companies, transactions);

    @SuppressWarnings("unchecked")
    NetworksTest() {
        when(transactions.lookupInCompany(any(), any())).thenAnswer(call -> ((Supplier<Object>) call.getArgument(1))
            .get());
        when(companies.keyOf(ACME)).thenReturn(Optional.of("acme"));
        when(companies.keyOf(BETA)).thenReturn(Optional.of("beta"));
        when(companies.keyOf(KEYLESS)).thenReturn(Optional.empty());
    }

    @Test
    void aCompanySeesTheNetworksDeclaredForEveryCompanyAndForItself() {
        assertThat(networks.of(ACME)).containsExactly(new Networks.Network("lab", "Lab (NetBird)", true),
                new Networks.Network("office", "Office (OpenVPN)", false));
        assertThat(networks.of(BETA)).containsExactly(new Networks.Network("office", "Office (OpenVPN)", false));
        // A company without a key only has the networks of every company.
        assertThat(networks.of(KEYLESS)).extracting(Networks.Network::key).containsExactly("office");
        assertThat(networks.usable(BETA, "lab")).isFalse();
        assertThat(networks.usable(ACME, "lab")).isTrue();
        assertThat(networks.usable(ACME, "nope")).isFalse();
        assertThat(networks.usable(ACME, null)).isFalse();
    }

    @Test
    void aCompanysKeyIsReadOnceWhenItHasOne() {
        networks.of(ACME);
        networks.of(ACME);
        networks.of(KEYLESS);
        networks.of(KEYLESS);

        verify(companies, times(1)).keyOf(ACME);
        verify(companies, times(2)).keyOf(KEYLESS);
        verify(transactions, times(3)).lookupInCompany(any(), any());
        verify(transactions, times(1)).lookupInCompany(eq(ACME), any());
    }

    @Test
    void aRegistrationOrAChangeNamesANetworkTheCompanyMayUse() {
        assertThat(networks.require(ACME, SystemKind.MCP, false, null)).isNull();
        assertThat(networks.require(ACME, SystemKind.MCP, false, "  ")).isNull();
        assertThat(networks.require(ACME, SystemKind.JIRA_DC, false, "")).isNull();
        assertThat(networks.require(ACME, SystemKind.MCP, false, " lab ")).isEqualTo("lab");

        assertThatThrownBy(() -> networks.require(BETA, SystemKind.MCP, false, "lab"))
            .isInstanceOfSatisfying(ApiException.class,
                    ex -> assertThat(ex.code()).isEqualTo(ProblemCode.NETWORK_INVALID))
            .hasMessage("The deployment declares no network lab for this company: choose one it declares, or none");
        assertThatThrownBy(() -> networks.require(ACME, SystemKind.MCP, true, "office"))
            .isInstanceOfSatisfying(ApiException.class,
                    ex -> assertThat(ex.code()).isEqualTo(ProblemCode.NETWORK_INVALID))
            .hasMessageContaining("personal");
        assertThatThrownBy(() -> networks.require(ACME, SystemKind.JIRA_DC, false, "office"))
            .isInstanceOfSatisfying(ApiException.class,
                    ex -> assertThat(ex.code()).isEqualTo(ProblemCode.SYSTEM_KIND_INVALID));
    }
}
