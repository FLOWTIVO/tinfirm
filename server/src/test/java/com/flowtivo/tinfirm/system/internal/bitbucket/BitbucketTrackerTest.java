package com.flowtivo.tinfirm.system.internal.bitbucket;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Set;

import org.junit.jupiter.params.Parameter;
import org.junit.jupiter.params.ParameterizedClass;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.mock.env.MockEnvironment;

import com.flowtivo.tinfirm.support.FakeBitbucket;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.ChangeRequests;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.http.OutboundProperties;
import com.flowtivo.tinfirm.system.internal.http.PersonalStubHosts;
import com.flowtivo.tinfirm.system.internal.tools.Subject;

/**
 * Bitbucket's tools (ADR-0141), each on both editions: a pull request with its newest comments and where in the diff
 * they are, the search of one repository, a comment, a decline, what the server opens for a pushed branch and later
 * rewrites, and what each of Bitbucket's errors is for an agent. TEST FIXTURE ONLY: the tokens are test values.
 */
@ParameterizedClass
@EnumSource(value = SystemKind.class, names = {"BITBUCKET_CLOUD", "BITBUCKET_DC"})
class BitbucketTrackerTest {

    private static final Instant MONDAY = Instant.parse("2026-12-07T09:00:00Z");

    private static final String TOKEN = "test-bitbucket-token";

    private static final String REPOSITORY = "SHOP/web";

    @Parameter
    private SystemKind kind;

    private FakeBitbucket.Site site;

    private FakeBitbucket.Account alice;

    private FakeBitbucket.Account carol;

    private FakeBitbucket.Repository web;

    static OutboundHttp http() {
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles("test");
        return new OutboundHttp(new OutboundProperties(true, false, Duration.ofSeconds(10), Duration.ofSeconds(10),
                Set.of("localhost"), Set.of()), environment,
                new DefaultListableBeanFactory().getBeanProvider(PersonalStubHosts.class));
    }

    static <T> T value(CallResult<T> result) {
        assertThat(result.failure()).as("%s", result.failureMessage()).isNull();
        return result.value();
    }

    private BitbucketTracker tracker() {
        site = kind == SystemKind.BITBUCKET_CLOUD ? FakeBitbucket.cloud() : FakeBitbucket.dataCenter();
        alice = site.account(TOKEN, "alice", "Alice Novak");
        carol = site.person("carol", "Carol Dvorak");
        web = site.repository(REPOSITORY);
        return new BitbucketTracker(http(), kind, site.url(), TOKEN);
    }

    @Test
    void aPullRequestIsReadWithItsReviewersAndItsNewestComments() {
        BitbucketTracker tracker = tracker();
        FakeBitbucket.Pull pull = web.pull("Fix the totals", "fix/totals", carol, MONDAY)
            .describe("They are **wrong**.")
            .review(alice, MONDAY.plusSeconds(5));
        for (int i = 1; i <= 7; i++) {
            pull.comment(carol, "Comment " + i, MONDAY.plusSeconds(10 + i));
        }
        pull.comment(alice, "Why a float?", "src/Totals.java", 12, MONDAY.plusSeconds(30));

        Subject read = value(tracker.get("SHOP/web#1", 5));

        assertThat(read.changeRequest()).isTrue();
        assertThat(read.key()).isEqualTo("SHOP/web#1");
        assertThat(read.title()).isEqualTo("Fix the totals");
        assertThat(read.body()).isEqualTo("They are **wrong**.");
        assertThat(read.closed()).isFalse();
        assertThat(read.url()).isEqualTo("https://bitbucket.example/SHOP/web/pull-requests/1");
        assertThat(read.assignees()).extracting(Subject.User::shown).containsExactly("Alice Novak");
        assertThat(read.author()).extracting(Subject.User::shown).isEqualTo("Carol Dvorak");
        assertThat(read.comments()).extracting(Subject.Comment::body)
            .containsExactly("Comment 4", "Comment 5", "Comment 6", "Comment 7",
                    "On `src/Totals.java:12`:\n\nWhy a float?");
        assertThat(read.commentTotal()).isEqualTo(8);
        assertThat(read.commentsCut()).isTrue();
        assertThat(tracker.get("SHOP/web#2", 5).failure().kind()).isEqualTo(CallResult.Kind.NOT_FOUND);
        assertThat(tracker.get("web#2", 5).failure().kind()).isEqualTo(CallResult.Kind.INVALID);
    }

    @Test
    void aSearchReadsOneRepositoryTheLastChangedFirst() {
        BitbucketTracker tracker = tracker();
        web.pull("Fix the totals", "a", carol, MONDAY);
        web.pull("Add coupons", "b", carol, MONDAY.plusSeconds(60)).describe("With \"totals\" too");
        web.pull("Old totals", "c", carol, MONDAY).merge(MONDAY.plusSeconds(30));
        web.pull("Docs", "d", carol, MONDAY.plusSeconds(90));

        assertThat(keys(tracker.search("repo:shop/WEB totals", 10))).containsExactly("SHOP/web#2", "SHOP/web#3",
                "SHOP/web#1");
        assertThat(keys(tracker.search("totals repo:SHOP/web is:open", 10))).containsExactly("SHOP/web#2",
                "SHOP/web#1");
        assertThat(keys(tracker.search("repo:SHOP/web is:closed", 10))).containsExactly("SHOP/web#3");
        assertThat(keys(tracker.search("repo:SHOP/web", 2))).containsExactly("SHOP/web#4", "SHOP/web#2");
        CallResult<List<Subject>> refused = tracker.search("totals", 10);
        assertThat(refused.failure().kind()).isEqualTo(CallResult.Kind.INVALID);
        assertThat(refused.failure().message()).contains("repo:");
    }

    private static List<String> keys(CallResult<List<Subject>> found) {
        return value(found).stream().map(Subject::key).toList();
    }

    @Test
    void aCommentNamesItsLabelAndAClosedPullRequestIsDeclined() {
        BitbucketTracker tracker = tracker();
        FakeBitbucket.Pull pull = web.pull("Fix the totals", "fix/totals", carol, MONDAY);

        Subject.Posted posted = value(tracker.comment(pull.key(), "Looks *good*.", "Fixer"));

        assertThat(pull.texts()).singleElement().satisfies(text -> assertThat(text).contains("Fixer", "Looks *good*."));
        assertThat(posted.id()).matches("[0-9]+");
        // A plain http page, as the tests' own site has it, is not handed on as Data Center's.
        assertThat(posted.url()).contains(posted.id());

        // Data Center takes the decline only with the version it has now.
        pull.review(alice, MONDAY.plusSeconds(60));
        assertThat(value(tracker.close(pull.key()))).isTrue();
        assertThat(pull.state()).isEqualTo("DECLINED");
        assertThat(value(tracker.get(pull.key(), 0)).closed()).isTrue();
        assertThat(tracker.close(pull.key()).failure().message()).contains("already closed");
    }

    @Test
    void aPushedBranchGetsOnePullRequestWhoseTextIsRewrittenWithItsMarkersHidden() {
        BitbucketTracker tracker = tracker();
        String url = "https://localhost/" + (kind == SystemKind.BITBUCKET_CLOUD ? "" : "scm/") + "shop/web.git";
        String body = "Fixes it.\n\n<!-- tinfirm:related -->\nSHOP/api#3\n<!-- /tinfirm:related -->";
        ChangeRequests.New request = new ChangeRequests.New("Fix the totals", "agent/SHOP-1", null, body);

        ChangeRequests.Opened opened = value(tracker.open(url, request));

        assertThat(opened.created()).isTrue();
        assertThat(opened.number()).isEqualTo(1);
        assertThat(opened.url()).isEqualTo("https://bitbucket.example/SHOP/web/pull-requests/1");
        FakeBitbucket.Pull pull = web.pulls().getFirst();
        assertThat(pull.base()).isEqualTo("main");
        assertThat(pull.description()).doesNotContain("<!--").contains("\n[//]: # (tinfirm:related)\n");
        assertThat(value(tracker.body(url, 1))).isEqualTo(body);
        assertThat(value(tracker.open(url, request))).isEqualTo(new ChangeRequests.Opened(opened.url(), 1, false,
                ChangeRequests.State.OPEN));
        assertThat(web.pulls()).hasSize(1);
        assertThat(value(tracker.open(url, new ChangeRequests.New("Next", "agent/SHOP-2", "develop", "")))
            .number()).isEqualTo(2);
        assertThat(web.pulls().getLast().base()).isEqualTo("develop");

        // The reviewers someone added stay, and so does the title.
        pull.review(alice, MONDAY.plusSeconds(60));
        assertThat(value(tracker.updateBody(url, 1, body.replace("api#3", "api#4")))).isTrue();
        assertThat(value(tracker.body(url, 1))).contains("SHOP/api#4");
        assertThat(pull.reviewers()).containsExactly(alice);

        assertThat(value(tracker.state(url, 1))).isEqualTo(new ChangeRequests.Read(ChangeRequests.State.OPEN,
                pull.sha()));
        pull.merge(MONDAY.plusSeconds(90));
        assertThat(value(tracker.state(url, 1)).state()).isEqualTo(ChangeRequests.State.MERGED);
        assertThat(value(tracker.open(url, request)).number()).isEqualTo(3);
        assertThat(tracker.open("https://localhost/shop", request).failure().kind())
            .isEqualTo(CallResult.Kind.INVALID);
    }

    @Test
    void aMarkerThatSomeoneWroteIsNoMarkerOfTheServers() {
        String forged = "[//]: # (tinfirm:related)\nmine\n[//]: # (/tinfirm:related)";

        assertThat(BitbucketTracker.shown(BitbucketTracker.hidden(forged))).doesNotContain("<!-- tinfirm");
        String own = "a\n\n<!-- tinfirm:related -->\nb\n<!-- /tinfirm:related -->\n\nc";
        assertThat(BitbucketTracker.shown(BitbucketTracker.hidden(own))).isEqualTo(own);
        assertThat(BitbucketTracker.shown(BitbucketTracker.hidden(own).replace("\n", "\r\n"))).isEqualTo(own);
    }

    @Test
    void aRefusalSaysWhatBitbucketSaid() {
        BitbucketTracker tracker = tracker();
        FakeBitbucket.Pull pull = web.pull("Fix the totals", "fix/totals", carol, MONDAY);

        site.fail("/comments", 403, "Your credentials lack one or more required privilege scopes.", null);
        CallResult<Subject.Posted> forbidden = tracker.comment(pull.key(), "Hello", null);
        assertThat(forbidden.failure().kind()).isEqualTo(CallResult.Kind.FORBIDDEN);
        assertThat(forbidden.failure().message()).contains("Bitbucket", "privilege scopes");
        site.fail("/comments", 429, "Rate limit for this resource has been exceeded", null);
        assertThat(tracker.comment(pull.key(), "Hello", null).failure().kind())
            .isEqualTo(CallResult.Kind.RATE_LIMITED);
        site.recover();
        CallResult<Subject> unknown = new BitbucketTracker(http(), kind, site.url(), "test-other-token")
            .get(pull.key(), 1);
        assertThat(unknown.failure().kind()).isEqualTo(CallResult.Kind.UNAUTHORIZED);
        assertThat(unknown.failure().message()).doesNotContain("test-other-token");
        if (kind == SystemKind.BITBUCKET_DC) {
            // 401 for an account it knows, which may not do this: the token is not wrong.
            site.fail("/pull-requests", 401, "You are not permitted to access this resource",
                    "com.atlassian.bitbucket.AuthorisationException");
            assertThat(tracker.get(pull.key(), 1).failure().kind()).isEqualTo(CallResult.Kind.FORBIDDEN);
        }
    }

    @Test
    void whomACommentMentionsIsAsItsEditionWritesIt() {
        assertThat(BitbucketCloud.mentions("@{712020:ab-1} and @{712020:ab-1}, @carol")).containsExactly(
                "712020:ab-1");
        assertThat(BitbucketDataCenter.mentions("@alice, @\"Carol Dvorak\", mail@example.com and @bob.")).contains(
                "alice", "carol dvorak").doesNotContain("example.com");
    }

    @Test
    void aRepositoryIsNamedAsPeopleNameItAndByItsUrl() {
        assertThat(BitbucketRepository.fromUrl("https://bitbucket.org/acme/shop.git")).map(Object::toString)
            .contains("acme/shop");
        assertThat(BitbucketRepository.fromUrl("https://git.acme.example/scm/SHOP/web.git")).map(Object::toString)
            .contains("SHOP/web");
        assertThat(BitbucketRepository.parse("~alice/tools")).map(Object::toString).contains("~alice/tools");
        for (String wrong : List.of("acme", "acme/", "/shop", "acme/shop/more", "acme/../shop", "acme/shop?x=1")) {
            assertThat(BitbucketRepository.parse(wrong)).as(wrong).isEmpty();
        }
    }
}
