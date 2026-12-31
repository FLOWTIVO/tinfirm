package com.flowtivo.tinfirm.system;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.JiraStub;
import com.flowtivo.tinfirm.support.McpStub;
import com.flowtivo.tinfirm.support.RecordedEvents;
import com.flowtivo.tinfirm.support.TestCredentials;

import tools.jackson.databind.JsonNode;

/**
 * Company MCP servers behind the operator's networks (ADR-0122): whoever manages them chooses among the networks the
 * deployment declares for the company; a server so reached is reached through the network's gateway only, on a host
 * the server itself cannot resolve; another network is another endpoint, which no token of before reaches; a personal
 * server and any other kind never go through one. The tests' networks are IntegrationTest's: {@code office} for every
 * company and {@code lab} for another company only, each with the MCP stub as its gateway.
 */
class SystemNetworkIntegrationTest extends IntegrationTest {

    /** A host that only the network knows: no DNS answers {@code .invalid}. */
    private static final String HOST = "wiki.office.invalid";

    /** The stub's endpoint as the network reaches it: on its host, through the gateway. */
    private static String throughOffice(McpStub.Instance mcp) {
        return mcp.url().replaceFirst("^http://localhost:\\d+", "http://" + HOST);
    }

    private static Map<String, Object> mcpServer(String name, String baseUrl, String network) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", name);
        body.put("kind", "MCP");
        body.put("baseUrl", baseUrl);
        body.put("network", network);
        return body;
    }

    @Test
    void ownersAndAdminsSeeTheNetworksDeclaredForTheCompany() {
        TestCompany company = companyWithRoles();

        for (String role : List.of("OWNER", "ADMIN")) {
            ApiResponse networks = loginAs(company.email(role)).get(company.path("/networks"));
            assertThat(networks.status()).as("%s: %s", role, networks).isEqualTo(200);
            // "lab" is another company's only.
            assertThat(networks.json().get("items")).as(role).singleElement().satisfies(network -> {
                assertThat(network.get("key").asString()).isEqualTo("office");
                assertThat(network.get("name").asString()).isEqualTo("Office (test)");
                assertThat(network.get("allowHttp").asBoolean()).isTrue();
            });
        }
        assertThat(loginAs(company.email("MEMBER")).get(company.path("/networks")).status()).isEqualTo(403);
        assertThat(client().get(company.path("/networks")).status()).isEqualTo(401);
    }

    @Test
    void aServerOnTheNetworkIsReachedThroughItsGatewayOnly() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        ApiClient member = loginAs(company.email("MEMBER"));
        McpStub.Instance mcp = McpStub.newInstance().serves(List.of(McpStub.tool("search", "Searches the wiki")));
        String endpoint = throughOffice(mcp);

        // Directly, the host is unknown: only the network reaches it.
        assertThat(admin.post(company.path("/systems"), Map.of("name", "Wiki", "kind", "MCP", "baseUrl", endpoint))
            .problemCode()).isEqualTo("INVALID_BASE_URL");
        ApiResponse created = admin.post(company.path("/systems"), mcpServer("Wiki", endpoint, "office"));
        assertThat(created.status()).as("%s", created).isEqualTo(201);
        JsonNode system = created.json();
        assertThat(system.get("baseUrl").asString()).isEqualTo(endpoint);
        assertThat(system.get("network").get("key").asString()).isEqualTo("office");
        assertThat(system.get("network").get("name").asString()).isEqualTo("Office (test)");
        assertThat(system.get("network").get("declared").asBoolean()).isTrue();
        assertThat(system.get("internalHost").asBoolean()).isFalse();
        String path = company.path("/systems/" + system.get("id").asString());
        // Every member who sees the server sees which network reaches it.
        assertThat(member.get(path).json().get("network").get("key").asString()).isEqualTo("office");
        assertThat(auditEvents(owner, company, "system.created")).singleElement()
            .satisfies(event -> assertThat(event.get("details").get("network").asString()).isEqualTo("office"));

        // Reached without a credential through the gateway, its catalogue read there, and again at a refresh.
        ApiResponse open = admin.patch(path, Map.of("accountsRequired", false));
        assertThat(open.status()).as("%s", open).isEqualTo(200);
        assertThat(member.get(path + "/tools").json().get("items")).extracting(item -> item.get("name").asString())
            .containsExactly("search");
        JsonNode refreshed = admin.post(path + "/tools/refresh", Map.of()).json();
        assertThat(refreshed.get("ok").asBoolean()).as("%s", refreshed).isTrue();
        assertThat(refreshed.get("added")).isEmpty();
        // Registered to need no account, a server is reached through its network too.
        Map<String, Object> second = mcpServer("Second wiki", endpoint, "office");
        second.put("accountsRequired", false);
        ApiResponse registered = admin.post(company.path("/systems"), second);
        assertThat(registered.status()).as("%s", registered).isEqualTo(201);
        assertThat(registered.json().get("accountsRequired").asBoolean()).isFalse();
        // The gateway took every request for the network's host, never the stub's own address.
        assertThat(mcp.requests()).isNotEmpty()
            .allSatisfy(request -> assertThat(request.getHeader("Host")).isEqualTo(HOST));
    }

    @Test
    void onlyACompanyMcpServerGoesThroughANetworkTheCompanyMayUse() {
        TestCompany company = companyWithRoles();
        ApiClient admin = loginAs(company.email("ADMIN"));
        ApiClient member = loginAs(company.email("MEMBER"));
        McpStub.Instance mcp = McpStub.newInstance().serves(List.of());
        String endpoint = throughOffice(mcp);

        assertThat(admin.post(company.path("/systems"), mcpServer("Nope", endpoint, "nope")).problemCode())
            .isEqualTo("NETWORK_INVALID");
        assertThat(admin.post(company.path("/systems"), mcpServer("Lab", endpoint, "lab")).problemCode())
            .isEqualTo("NETWORK_INVALID");
        Map<String, Object> personal = mcpServer("Mine", endpoint, "office");
        personal.put("personal", true);
        assertThat(member.post(company.path("/systems"), personal).problemCode()).isEqualTo("NETWORK_INVALID");
        assertThat(admin.post(company.path("/systems"), Map.of("name", "Jira", "kind", "JIRA_DC", "baseUrl",
                JiraStub.newInstance().baseUrl(), "network", "office")).problemCode())
            .isEqualTo("SYSTEM_KIND_INVALID");

        // A personal server never moves onto one either.
        UUID mine = createSystem(member, company, "Mine", "MCP", mcp.url(), true);
        assertThat(member.patch(company.path("/systems/" + mine), Map.of("network", "office")).problemCode())
            .isEqualTo("NETWORK_INVALID");
        UUID jira = createSystem(admin, company, "Jira", "JIRA_DC", JiraStub.newInstance().baseUrl(), false);
        assertThat(admin.patch(company.path("/systems/" + jira), Map.of("network", "office")).problemCode())
            .isEqualTo("SYSTEM_KIND_INVALID");
        // A blank network is none, for any kind.
        assertThat(admin.patch(company.path("/systems/" + jira), Map.of("network", "")).status()).isEqualTo(200);
    }

    @Test
    void anotherNetworkIsAnotherEndpointThatNoTokenOfBeforeReaches() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        McpStub.Instance mcp = McpStub.newInstance().serves(List.of(McpStub.tool("search", "Searches the wiki")));
        UUID systemId = createSystem(admin, company, "Wiki", "MCP", mcp.url(), false);
        String path = company.path("/systems/" + systemId);
        TestCredentials.add(admin, company.path(""), systemId, "Wiki service", "test-direct-token");

        // Onto the network, at the host it knows: a move, without the accounts and credentials of before.
        ApiResponse onto = admin.patch(path, Map.of("baseUrl", throughOffice(mcp), "network", "office"));
        assertThat(onto.status()).as("%s", onto).isEqualTo(200);
        assertThat(onto.json().get("network").get("key").asString()).isEqualTo("office");
        assertThat(onto.json().get("status").asString()).isEqualTo("NEW");
        assertThat(admin.get(path + "/credentials").json().get("items")).isEmpty();
        JsonNode audited = auditEvents(owner, company, "system.changed").getFirst().get("details");
        assertThat(audited.get("changed")).extracting(JsonNode::asString).containsExactly("baseUrl", "network");
        assertThat(audited.get("network").asString()).isEqualTo("office");
        assertThat(audited.hasNonNull("previousNetwork")).isFalse();
        assertThat(audited.get("accountsRemoved").asInt()).isEqualTo(1);
        assertThat(RecordedEvents.of(company.id(), SystemEvents.SystemMoved.class))
            .containsExactly(new SystemEvents.SystemMoved(company.id(), systemId));

        // The same network again changes nothing.
        assertThat(admin.patch(path, Map.of("network", "office")).status()).isEqualTo(200);
        assertThat(auditEvents(owner, company, "system.changed")).hasSize(1);

        // Off the network, its endpoint is checked as a direct request reaches it: the host is unknown there.
        assertThat(admin.patch(path, Map.of("network", "")).problemCode()).isEqualTo("INVALID_BASE_URL");

        // Back to a direct endpoint, and the network named as before.
        ApiResponse back = admin.patch(path, Map.of("baseUrl", mcp.url(), "network", ""));
        assertThat(back.status()).as("%s", back).isEqualTo(200);
        assertThat(back.json().has("network") && !back.json().get("network").isNull()).isFalse();
        JsonNode direct = auditEvents(owner, company, "system.changed").getFirst().get("details");
        assertThat(direct.get("changed")).extracting(JsonNode::asString).containsExactly("baseUrl", "network");
        assertThat(direct.hasNonNull("network")).isFalse();
        assertThat(direct.get("previousNetwork").asString()).isEqualTo("office");

        // Only the network: the same URL, through the gateway, is another endpoint too.
        ApiResponse rerouted = admin.patch(path, Map.of("network", "office"));
        assertThat(rerouted.status()).as("%s", rerouted).isEqualTo(200);
        assertThat(auditEvents(owner, company, "system.changed").getFirst().get("details").get("changed"))
            .extracting(JsonNode::asString).containsExactly("network");
    }
}
