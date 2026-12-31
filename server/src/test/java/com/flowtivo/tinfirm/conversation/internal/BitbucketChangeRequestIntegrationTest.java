package com.flowtivo.tinfirm.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeBitbucket;

/**
 * The pull request Tinfirm opens on Bitbucket for what an agent pushed (ADR-0141): with the person's account, one for
 * the branch however often it is pushed, and not again once it was declined. TEST FIXTURE ONLY.
 */
class BitbucketChangeRequestIntegrationTest extends ChangeRequestTestBench {

    @ParameterizedTest
    @ValueSource(strings = {"BITBUCKET_CLOUD", "BITBUCKET_DC"})
    void aPushOpensOnePullRequest(String kind) {
        FakeBitbucket.Site site = kind.equals("BITBUCKET_CLOUD") ? FakeBitbucket.cloud() : FakeBitbucket.dataCenter();
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        ApiClient person = loginAs(company.email("MEMBER"));
        UUID systemId = createSystem(admin, company, Map.of("name", unique("Bitbucket"), "kind", kind, "baseUrl",
                site.url()));
        UUID webId = repository(admin, company, systemId, kind.equals("BITBUCKET_CLOUD") ? "https://localhost/shop/web"
                : "https://localhost/scm/shop/web.git");
        String token = "test-bitbucket-person-" + systemId;
        site.account(token, "alice", "Alice Novak");
        FakeBitbucket.Repository web = site.repository("shop/web");
        ApiResponse account = person.put(company.path("/me/accounts/" + systemId + "/token"), Map.of("token", token));
        assertThat(account.status()).as("account: %s", account).isEqualTo(200);
        String agentName = unique("Builder");
        UUID agentId = agent(person, company, agentName, List.of(Map.of("systemId", systemId.toString(), "tools",
                List.of(Map.of("name", "open_change_request", "mode", "ALLOW")))));
        Host host = new Host(new Bench(company, owner, person, memberPrincipal(company, company.userId("MEMBER")),
                agentId, agentName), null, systemId, webId, webId, UUID.fromString(account.json().get("id")
                    .asString()));
        Bound bound = bound(host);

        pushed(host, bound, webId, "web", false, 2);
        awaitChangeRequests(host, bound, 1);
        pushed(host, bound, webId, "web", false, 1);

        assertThat(web.pulls()).singleElement().satisfies(pull -> {
            assertThat(pull.base()).isEqualTo("main");
            assertThat(pull.description()).contains("Fixed the totals.").doesNotContain("<!--");
        });
        assertThat(site.calls("POST", "/pull")).allSatisfy(call -> assertThat(call.authorization())
            .isEqualTo("Bearer " + token));
        assertThat(column(host.bench(), "SELECT url FROM output WHERE conversation_id = ? AND url IS NOT NULL",
                bound.conversation().id())).contains("https://bitbucket.example/shop/web/pull-requests/1");
    }
}
