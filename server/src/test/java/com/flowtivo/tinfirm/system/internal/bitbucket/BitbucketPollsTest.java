package com.flowtivo.tinfirm.system.internal.bitbucket;

import static com.flowtivo.tinfirm.system.internal.bitbucket.BitbucketTrackerTest.value;
import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.Parameter;
import org.junit.jupiter.params.ParameterizedClass;
import org.junit.jupiter.params.provider.EnumSource;

import com.flowtivo.tinfirm.support.FakeBitbucket;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.SystemPolls.Listing;

/**
 * What a poll reads of Bitbucket (ADR-0141), on both editions: the changed and the commented pull requests of one
 * repository, oldest first and page after page; on Data Center, which moves no time with a comment, by the counts it
 * remembers; a pull request with its comments, whom they mention and its commit in full. TEST FIXTURE ONLY.
 */
@ParameterizedClass
@EnumSource(value = SystemKind.class, names = {"BITBUCKET_CLOUD", "BITBUCKET_DC"})
class BitbucketPollsTest {

    private static final Instant MONDAY = Instant.parse("2026-12-07T09:00:00Z");

    private static final String TOKEN = "test-bitbucket-token";

    @Parameter
    private SystemKind kind;

    private FakeBitbucket.Site site;

    private FakeBitbucket.Account alice;

    private FakeBitbucket.Account carol;

    private FakeBitbucket.Repository web;

    private Listing listing;

    /** What the last pass remembered. */
    private @Nullable String memo;

    @BeforeEach
    void aSite() {
        boolean cloud = kind == SystemKind.BITBUCKET_CLOUD;
        site = cloud ? FakeBitbucket.cloud() : FakeBitbucket.dataCenter();
        alice = site.account(TOKEN, "alice", "Alice Novak");
        carol = site.person("carol", "Carol Dvorak");
        web = site.repository("SHOP/web");
        listing = new Listing(cloud ? Listing.Kind.BITBUCKET_CLOUD : Listing.Kind.BITBUCKET_DC, List.of("SHOP/web"),
                false, false);
    }

    private BitbucketPolls polls() {
        return new BitbucketPolls(BitbucketTrackerTest.http(), kind, site.url(), TOKEN);
    }

    /** One pass from the bound, as the poller makes it: a session, its pages, and what it remembers for the next. */
    private List<String> pass(Instant since, int limit) {
        BitbucketPolls polls = polls();
        List<String> keys = new ArrayList<>();
        SystemPolls.Position from = SystemPolls.Position.START;
        String seen = null;
        for (int i = 0; i < 20; i++) {
            SystemPolls.Page page = value(polls.list(listing, since, from, limit, memo));
            page.subjects().forEach(subject -> keys.add(subject.key().substring("SHOP/web".length()) + "@"
                    + java.time.Duration.between(MONDAY, subject.updated()).toSeconds()));
            seen = page.etag();
            if (!page.more()) {
                memo = seen;
                return keys;
            }
            from = page.next();
        }
        throw new AssertionError("The listing does not end: " + keys);
    }

    @Test
    void aPassFindsWhatChangedAndWhatWasCommentedOnOldestFirst() {
        FakeBitbucket.Pull first = web.pull("First", "a", carol, MONDAY.minusSeconds(900));
        FakeBitbucket.Pull second = web.pull("Second", "b", carol, MONDAY.minusSeconds(900));
        FakeBitbucket.Pull third = web.pull("Third", "c", carol, MONDAY.minusSeconds(900));
        first.comment(carol, "An old one", MONDAY.minusSeconds(600));
        assertThat(pass(MONDAY, 100)).isEmpty();

        first.comment(carol, "A new one", MONDAY.plusSeconds(20));
        second.push(MONDAY.plusSeconds(10));
        web.pull("Fourth", "d", alice, MONDAY.plusSeconds(30));
        assertThat(pass(MONDAY, 2)).containsExactly("#2@10", "#1@20", "#4@30");

        // Merged, declined and commented on: each once, at its own time.
        third.merge(MONDAY.plusSeconds(50));
        second.comment(carol, "And now?", MONDAY.plusSeconds(60));
        assertThat(pass(MONDAY.plusSeconds(40), 100)).containsExactly("#3@50", "#2@60");
        assertThat(pass(MONDAY.plusSeconds(61), 100)).isEmpty();
    }

    @Test
    void aSubjectIsCompletedWithItsCommentsAndItsCommit() {
        FakeBitbucket.Pull pull = web.pull("Fix the totals", "fix/totals", carol, MONDAY)
            .review(alice, MONDAY.plusSeconds(1));
        String name = kind == SystemKind.BITBUCKET_CLOUD ? "@{" + alice.id() + "}" : "@alice";
        pull.comment(carol, name + " have a look", "src/Totals.java", 3, MONDAY.plusSeconds(5));

        SystemPolls.Subject listed = value(polls().list(listing, MONDAY, SystemPolls.Position.START, 10, null))
            .subjects()
            .getFirst();
        SystemPolls.Subject read = value(polls().complete(listed, MONDAY));

        assertThat(read.kind()).isEqualTo(SystemPolls.SubjectKind.CHANGE_REQUEST);
        assertThat(read.scope()).isEqualTo("SHOP/web");
        assertThat(read.open()).isTrue();
        assertThat(read.headSha()).isEqualTo(pull.sha());
        assertThat(read.assignees()).extracting(SystemPolls.User::id).containsExactly(alice.id());
        assertThat(read.comments()).singleElement().satisfies(comment -> {
            assertThat(comment.mentions()).containsExactly(kind == SystemKind.BITBUCKET_CLOUD ? alice.id() : "alice");
            assertThat(comment.markdown()).startsWith("On `src/Totals.java:3`:").contains("have a look");
        });
        assertThat(value(polls().read("SHOP/web#1"))).isEqualTo(read);
        assertThat(polls().read("SHOP/web#9").failure().kind()).isEqualTo(CallResult.Kind.NOT_FOUND);
        assertThat(value(polls().search("SHOP/web", "totals", 5))).extracting(SystemPolls.Subject::key)
            .containsExactly("SHOP/web#1");
        assertThat(value(polls().search(null, "SHOP/web#1", 5))).hasSize(1);
        assertThat(polls().search(null, "totals", 5).failure().kind()).isEqualTo(CallResult.Kind.INVALID);
    }

    @Test
    void aRepositoryTheAccountDoesNotSeeIsNotFound() {
        Listing other = new Listing(listing.kind(), List.of("SHOP/secret"), false, false);

        CallResult<SystemPolls.Page> page = polls().list(other, MONDAY, SystemPolls.Position.START, 10, null);

        assertThat(page.failure().kind()).isEqualTo(CallResult.Kind.NOT_FOUND);
    }
}
