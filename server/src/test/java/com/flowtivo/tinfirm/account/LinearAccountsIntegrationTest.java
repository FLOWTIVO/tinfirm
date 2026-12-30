package com.flowtivo.tinfirm.account;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeLinear;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.OAuthStubs;

import tools.jackson.databind.JsonNode;

/**
 * Accounts on a Linear system (ADR-0137): registered by its workspace, a member's API key, a key of another workspace
 * refused, a sign-in with the system's application, and an application's own client credentials as a credential.
 * TEST FIXTURE ONLY: every key, client and code is a test value.
 */
class LinearAccountsIntegrationTest extends IntegrationTest {

    private record Setup(TestCompany company, ApiClient admin, ApiClient member, FakeLinear.Workspace workspace,
            UUID systemId) {
    }

    private Setup setup() {
        TestCompany company = companyWithRoles();
        ApiClient admin = loginAs(company.email("ADMIN"));
        FakeLinear.Workspace workspace = FakeLinear.newWorkspace();
        UUID systemId = createSystem(admin, company, "Linear", "LINEAR", workspace.url(), false);
        return new Setup(company, admin, loginAs(company.email("MEMBER")), workspace, systemId);
    }

    @Test
    void aSystemIsAWorkspaceAndItsTestReachesTheApi() {
        Setup setup = setup();
        for (String wrong : List.of("https://linear.app", "https://linear.app/acme/team/ENG/active",
                "https://linear.example.com/acme")) {
            ApiResponse refused = setup.admin().post(setup.company().path("/systems"), Map.of("name", "Wrong", "kind",
                    "LINEAR", "baseUrl", wrong, "personal", false));
            assertThat(refused.status()).as(wrong).isEqualTo(400);
            assertThat(refused.problemCode()).as(wrong).isEqualTo("INVALID_BASE_URL");
        }
        ApiResponse tested = setup.admin().post(setup.company().path("/systems/" + setup.systemId() + "/test"), null);
        assertThat(tested.status()).as("%s", tested).isEqualTo(200);
        assertThat(tested.json().toString()).contains("\"ok\":true");
        List<String> tools = new java.util.ArrayList<>();
        setup.admin().get(setup.company().path("/systems/" + setup.systemId() + "/tools")).json().get("items")
            .forEach(tool -> tools.add(tool.get("name").asString()));
        assertThat(tools).containsExactly("comment", "get", "label", "search", "transition");
    }

    @Test
    void anApiKeyIsItsUsersAndOneOfAnotherWorkspaceIsRefused() {
        Setup setup = setup();
        String path = setup.company().path("/me/accounts/" + setup.systemId() + "/token");
        String other = "lin_api_test-other-" + setup.systemId();
        FakeLinear.Workspace elsewhere = FakeLinear.newWorkspace();
        elsewhere.user(other, "alice", "Alice Elsewhere");

        ApiResponse refused = setup.member().put(path, Map.of("token", other));
        assertThat(refused.status()).isEqualTo(400);
        assertThat(refused.json().get("detail").asString()).contains(elsewhere.name(), setup.workspace().name())
            .doesNotContain(other);
        assertThat(setup.member().put(path, Map.of("token", "lin_api_test-nobody")).status()).isEqualTo(400);

        String key = "lin_api_test-alice-" + setup.systemId();
        setup.workspace().user(key, "alice", "Alice Novak");
        ApiResponse connected = setup.member().put(path, Map.of("token", key));
        assertThat(connected.status()).as("%s", connected).isEqualTo(200);
        assertThat(connected.json().get("login").asString()).isEqualTo("alice");
    }

    @Test
    void aMemberSignsInWithTheSystemsApplication() {
        Setup setup = setup();
        String systemPath = setup.company().path("/systems/" + setup.systemId());
        ApiResponse app = setup.admin().put(systemPath + "/app", Map.of("clientId", "test-linear-client",
                "clientSecret", "test-linear-secret"));
        assertThat(app.status()).as("%s", app).isEqualTo(200);
        ApiResponse started = setup.member().post(setup.company().path("/me/accounts/" + setup.systemId() + "/oauth"),
                Map.of("returnTo", "/accounts"));
        assertThat(started.status()).as("%s", started).isEqualTo(200);
        URI page = URI.create(started.json().get("authorizationUrl").asString());
        // People sign in at the web app's host, not at the API's.
        assertThat(page.toString()).startsWith(FakeLinear.origin() + "/oauth/authorize?");
        Map<String, String> asked = OAuthStubs.query(page.getRawQuery());
        assertThat(asked).containsEntry("scope", "read,write").containsEntry("code_challenge_method", "S256");

        String code = "test-linear-code-" + setup.systemId();
        String token = "test-linear-access-" + setup.systemId();
        FakeLinear.tokens(code, token, "test-linear-refresh-" + setup.systemId());
        setup.workspace().oauthUser(token, "alice", "Alice Novak");
        ApiResponse callback = setup.member().get("/api/oauth/callback?code=" + code + "&state=" + asked.get("state"));
        assertThat(callback.header("Location")).startsWith("/accounts?account=connected");
        assertThat(FakeLinear.tokenForms(code)).singleElement()
            .satisfies(form -> assertThat(form).containsEntry("client_id", "test-linear-client")
                .containsEntry("client_secret", "test-linear-secret")
                .containsKey("code_verifier"));
        JsonNode mine = setup.member().get(setup.company().path("/me/accounts")).json().get("items").get(0);
        assertThat(mine.toString()).contains("\"alice\"").contains("OAUTH");
    }

    @Test
    void anApplicationsClientCredentialsAreACredentialOfTheSystem() {
        Setup setup = setup();
        String client = "test-linear-app-" + setup.systemId();
        String token = "test-linear-app-token-" + setup.systemId();
        FakeLinear.tokens(client, token, null);
        setup.workspace().oauthUser(token, "Tinfirm", "Tinfirm");
        Map<String, Object> body = new HashMap<>(Map.of("name", "Tinfirm in Linear", "clientId", client,
                "clientSecret", "test-linear-app-secret"));

        ApiResponse added = setup.admin().post(setup.company().path("/systems/" + setup.systemId()
                + "/credentials/client"), body);

        assertThat(added.status()).as("%s", added).isEqualTo(201);
        assertThat(added.json().get("kind").asString()).isEqualTo("CLIENT");
        assertThat(added.json().toString()).contains("Tinfirm").doesNotContain("test-linear-app-secret");
        // Linear issues no token without the scopes.
        assertThat(FakeLinear.tokenForms(client)).first()
            .satisfies(form -> assertThat(form).containsEntry("grant_type", "client_credentials")
                .containsEntry("scope", "read,write"));
    }
}
