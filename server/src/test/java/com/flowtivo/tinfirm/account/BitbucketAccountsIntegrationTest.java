package com.flowtivo.tinfirm.account;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeBitbucket;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.OAuthStubs;

import tools.jackson.databind.JsonNode;

/**
 * Accounts on a Bitbucket system (ADR-0141), Cloud and Data Center: its test and its tools, a member's token and one
 * that is wrong, its repositories, and where a sign-in with the system's application sends the member. TEST FIXTURE
 * ONLY: every token and client is a test value.
 */
class BitbucketAccountsIntegrationTest extends IntegrationTest {

    private record Setup(TestCompany company, ApiClient admin, ApiClient member, FakeBitbucket.Site site,
            UUID systemId) {

        String system(String suffix) {
            return company.path("/systems/" + systemId + suffix);
        }
    }

    private Setup setup(String kind) {
        TestCompany company = companyWithRoles();
        ApiClient admin = loginAs(company.email("ADMIN"));
        FakeBitbucket.Site site = kind.equals("BITBUCKET_CLOUD") ? FakeBitbucket.cloud() : FakeBitbucket.dataCenter();
        UUID systemId = createSystem(admin, company, "Bitbucket", kind, site.url(), false);
        return new Setup(company, admin, loginAs(company.email("MEMBER")), site, systemId);
    }

    @ParameterizedTest
    @ValueSource(strings = {"BITBUCKET_CLOUD", "BITBUCKET_DC"})
    void aTokenIsItsAccountsAndTheSystemHasItsToolsAndRepositories(String kind) {
        Setup setup = setup(kind);
        ApiResponse tested = setup.admin().post(setup.system("/test"), null);
        assertThat(tested.status()).as("%s", tested).isEqualTo(200);
        assertThat(tested.json().toString()).contains("\"ok\":true");
        List<String> tools = new ArrayList<>();
        setup.admin().get(setup.system("/tools")).json().get("items").forEach(tool -> tools.add(tool.get("name")
            .asString()));
        assertThat(tools).containsExactly("close", "comment", "get", "open_change_request", "search");

        String path = setup.company().path("/me/accounts/" + setup.systemId() + "/token");
        assertThat(setup.member().put(path, Map.of("token", "test-bitbucket-nobody")).status()).isEqualTo(400);
        String token = "test-bitbucket-alice-" + setup.systemId();
        setup.site().account(token, "alice", "Alice Novak");
        ApiResponse connected = setup.member().put(path, Map.of("token", token));
        assertThat(connected.status()).as("%s", connected).isEqualTo(200);
        assertThat(connected.json().get("login").asString()).isEqualTo(kind.equals("BITBUCKET_CLOUD") ? "Alice Novak"
                : "alice");

        String host = "https://localhost/" + (kind.equals("BITBUCKET_CLOUD") ? "" : "scm/");
        ApiResponse added = setup.admin().post(setup.system("/repositories"), Map.of("url", host + "shop/web.git",
                "defaultBranch", "main"));
        assertThat(added.status()).as("%s", added).isEqualTo(201);
        assertThat(added.json().get("name").asString()).isEqualTo("shop/web");
        assertThat(setup.admin().post(setup.system("/repositories"), Map.of("url", "https://elsewhere.example/shop/web",
                "defaultBranch", "main")).status()).isEqualTo(400);
    }

    @ParameterizedTest
    @ValueSource(strings = {"BITBUCKET_CLOUD", "BITBUCKET_DC"})
    void aMemberSignsInAtTheEditionsOwnPage(String kind) {
        Setup setup = setup(kind);
        ApiResponse app = setup.admin().put(setup.system("/app"), Map.of("clientId", "test-bitbucket-client",
                "clientSecret", "test-bitbucket-secret"));
        assertThat(app.status()).as("%s", app).isEqualTo(200);

        ApiResponse started = setup.member().post(setup.company().path("/me/accounts/" + setup.systemId() + "/oauth"),
                Map.of("returnTo", "/accounts"));

        assertThat(started.status()).as("%s", started).isEqualTo(200);
        URI page = URI.create(started.json().get("authorizationUrl").asString());
        Map<String, String> asked = OAuthStubs.query(page.getRawQuery());
        assertThat(asked).containsEntry("client_id", "test-bitbucket-client").containsKey("state");
        if (kind.equals("BITBUCKET_CLOUD")) {
            // Cloud's application itself says what it may do.
            assertThat(page.getPath()).endsWith("/site/oauth2/authorize");
            assertThat(asked).doesNotContainKey("scope");
        }
        else {
            assertThat(page.toString()).startsWith(setup.site().url() + "/rest/oauth2/latest/authorize?");
            assertThat(asked).containsEntry("scope", "REPO_WRITE").containsEntry("code_challenge_method", "S256");
        }
    }

    @Test
    void theConnectionTestAsksCloudsApiAlsoWhenTheBaseUrlLeavesItsVersionOut() {
        TestCompany company = companyWithRoles();
        ApiClient admin = loginAs(company.email("ADMIN"));
        for (String version : List.of("", "/2.0")) {
            FakeBitbucket.Site site = FakeBitbucket.cloud();
            UUID systemId = createSystem(admin, company, "Bitbucket " + version, "BITBUCKET_CLOUD",
                    site.url().replace("/2.0", version), false);
            JsonNode test = admin.post(company.path("/systems/" + systemId + "/test"), Map.of()).json();
            assertThat(test.get("ok").asBoolean()).as("%s", test).isTrue();
            assertThat(test.get("credentialRequired").asBoolean()).as("%s", test).isTrue();
            assertThat(site.calls()).extracting(FakeBitbucket.Call::path).containsOnly("/2.0/user");
        }
    }
}
