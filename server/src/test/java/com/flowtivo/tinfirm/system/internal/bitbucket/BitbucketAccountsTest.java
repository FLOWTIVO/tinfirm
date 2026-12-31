package com.flowtivo.tinfirm.system.internal.bitbucket;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.FakeBitbucket;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemKind;

/**
 * Whose a Bitbucket token is (ADR-0141): Cloud's account id and name, Data Center's name from its headers, and a token
 * that is wrong or no account's. TEST FIXTURE ONLY: the tokens are test values.
 */
class BitbucketAccountsTest {

    private static CallResult<BitbucketAccounts.Account> whose(FakeBitbucket.Site site, SystemKind kind,
            String token) {
        return BitbucketAccounts.of(BitbucketTrackerTest.http(), kind, site.url(), token);
    }

    @Test
    void cloudNamesTheAccountByItsId() {
        FakeBitbucket.Site site = FakeBitbucket.cloud();
        FakeBitbucket.Account alice = site.account("test-cloud-token", "alice", "Alice Novak");

        assertThat(whose(site, SystemKind.BITBUCKET_CLOUD, "test-cloud-token").value())
            .isEqualTo(new BitbucketAccounts.Account(alice.id(), "Alice Novak"));
        CallResult.Failure refused = whose(site, SystemKind.BITBUCKET_CLOUD, "test-repository-token").failure();
        assertThat(refused.kind()).isEqualTo(CallResult.Kind.UNAUTHORIZED);
        assertThat(refused.message()).contains("no account's", "API token").doesNotContain("test-repository-token");
    }

    @Test
    void dataCenterNamesItInItsHeaders() {
        FakeBitbucket.Site site = FakeBitbucket.dataCenter();
        FakeBitbucket.Account alice = site.account("test-dc-token", "alice", "Alice Novak");

        assertThat(whose(site, SystemKind.BITBUCKET_DC, "test-dc-token").value())
            .isEqualTo(new BitbucketAccounts.Account(alice.id(), "alice"));
        // It answers the question to anyone, so a wrong token is told by the header that is missing.
        assertThat(whose(site, SystemKind.BITBUCKET_DC, "test-wrong-token").failure().kind())
            .isEqualTo(CallResult.Kind.UNAUTHORIZED);
    }
}
