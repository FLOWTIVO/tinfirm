package com.flowtivo.tinfirm.system.internal.linear;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.FakeLinear;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.SystemPolls.Listing;

/**
 * What a poll reads of Linear (ADR-0137): the changed issues and the new comments oldest first, page after page while
 * issues go on changing, only of the teams it asks for and only those of its account; a team the account does not see;
 * an issue's comments with whom they mention; the nearer of Linear's two limits. TEST FIXTURE ONLY.
 */
class LinearPollsTest {

    private static final Instant MONDAY = Instant.parse("2026-12-07T09:00:00Z");

    private final FakeLinear.Workspace workspace = FakeLinear.newWorkspace();

    private final String key = "test-linear-key-" + workspace.name();

    private final Map<String, Object> bot = workspace.user(key, "Tin Bot", "Tin Bot");

    private final Map<String, Object> engineering = workspace.team("ENG", null);

    private final Map<String, Object> design = workspace.team("DES", null);

    private final LinearPolls polls = new LinearPolls(LinearTrackerTest.http(), workspace.url(), key, false);

    private static Listing issues(String... teams) {
        return new Listing(Listing.Kind.LINEAR, List.of(teams), false, false);
    }

    private static Listing comments(String... teams) {
        return new Listing(Listing.Kind.LINEAR_COMMENTS, List.of(teams), false, false);
    }

    private SystemPolls.Page page(Listing listing, SystemPolls.Position from, int limit) {
        CallResult<SystemPolls.Page> page = polls.list(listing, MONDAY, from, limit, null);
        assertThat(page.failure()).as("%s", page.failureMessage()).isNull();
        return page.value();
    }

    /** Every page from the start, as a pass reads them. */
    private List<String> all(Listing listing, int limit, @Nullable Runnable between) {
        List<String> keys = new ArrayList<>();
        SystemPolls.Position from = SystemPolls.Position.START;
        for (int i = 0; i < 20; i++) {
            SystemPolls.Page page = page(listing, from, limit);
            page.subjects().forEach(subject -> keys.add(subject.key()));
            if (!page.more()) {
                return keys;
            }
            from = page.next();
            if (between != null) {
                between.run();
            }
        }
        throw new AssertionError("The listing does not end: " + keys);
    }

    @Test
    void issuesAreListedOldestChangeFirstPageAfterPage() {
        workspace.issue(engineering, 1, "Before", MONDAY.minusSeconds(1));
        for (int number = 2; number <= 6; number++) {
            workspace.issue(engineering, number, "Issue " + number, MONDAY.plusSeconds(number));
        }
        // Three issues of one instant, across pages of two.
        for (int number = 7; number <= 9; number++) {
            workspace.issue(engineering, number, "Issue " + number, MONDAY.plusSeconds(60));
        }

        List<String> keys = all(issues(), 2, null);

        assertThat(keys).startsWith("ENG-2", "ENG-3", "ENG-4", "ENG-5", "ENG-6")
            .hasSize(8)
            .containsOnlyOnce("ENG-7", "ENG-8", "ENG-9");
    }

    @Test
    void anIssueThatChangesBetweenTwoPagesIsListedAgainAndNoOtherIsMissed() {
        List<Map<String, Object>> made = new ArrayList<>();
        for (int number = 1; number <= 5; number++) {
            made.add(workspace.issue(engineering, number, "Issue " + number, MONDAY.plusSeconds(number)));
        }
        // After the first page the first issue changes, so it goes to the end of the listing.
        List<String> keys = all(issues(), 2, () -> workspace.enter(made.getFirst(), "Done",
                MONDAY.plusSeconds(100)));

        assertThat(keys).containsExactly("ENG-1", "ENG-2", "ENG-3", "ENG-4", "ENG-5", "ENG-1");
    }

    @Test
    void aListingIsOfItsTeamsAndOfItsAccountsIssues() {
        Map<String, Object> assigned = workspace.issue(engineering, 1, "Assigned", MONDAY.plusSeconds(1));
        assigned.put("assignee", bot);
        Map<String, Object> delegated = workspace.issue(design, 1, "Delegated", MONDAY.plusSeconds(2));
        delegated.put("delegate", bot);
        workspace.issue(design, 2, "Nobody's", MONDAY.plusSeconds(3));

        assertThat(all(issues("ENG"), 10, null)).containsExactly("ENG-1");
        assertThat(all(issues("eng", "DES"), 10, null)).containsExactly("ENG-1", "DES-1", "DES-2");
        assertThat(all(new Listing(Listing.Kind.LINEAR, List.of(), true, false), 10, null))
            .containsExactly("ENG-1", "DES-1");

        CallResult<SystemPolls.Page> hidden = polls.list(issues("ENG", "SEC"), MONDAY, SystemPolls.Position.START, 10,
                null);
        assertThat(hidden.failure().kind()).isEqualTo(CallResult.Kind.NOT_FOUND);
        assertThat(hidden.failureMessage()).contains("SEC");
        assertThat(polls.list(issues("acme/shop"), MONDAY, SystemPolls.Position.START, 10, null).failure().kind())
            .isEqualTo(CallResult.Kind.INVALID);
    }

    @Test
    void aNewCommentListsItsIssueAsChangedWhenTheCommentWasWritten() {
        Map<String, Object> old = workspace.issue(engineering, 1, "Old", MONDAY.minusSeconds(9_000));
        Map<String, Object> other = workspace.issue(design, 1, "Other", MONDAY.minusSeconds(9_000));
        workspace.comment(old, bot, "Before", MONDAY.minusSeconds(5));
        workspace.comment(old, bot, "First", MONDAY.plusSeconds(5));
        workspace.comment(old, bot, "Second", MONDAY.plusSeconds(6));
        workspace.comment(old, bot, "Third", MONDAY.plusSeconds(7));
        workspace.comment(other, bot, "Elsewhere", MONDAY.plusSeconds(8));

        // The issue itself did not change, so the first listing has nothing.
        assertThat(all(issues("ENG"), 10, null)).isEmpty();
        List<SystemPolls.Subject> listed = page(comments("ENG"), SystemPolls.Position.START, 10).subjects();
        assertThat(listed).extracting(SystemPolls.Subject::key).containsExactly("ENG-1", "ENG-1");
        assertThat(listed).extracting(SystemPolls.Subject::updated)
            .containsExactly(MONDAY.plusSeconds(5), MONDAY.plusSeconds(7));
        assertThat(all(comments(), 2, null)).contains("ENG-1", "DES-1");
    }

    @Test
    void anIssuesCommentsAreReadWithTheirAuthorsAndWhomTheyMention() {
        Map<String, Object> issue = workspace.issue(engineering, 4, "Totals", MONDAY);
        Map<String, Object> carol = FakeLinear.Workspace.person("carol", "Carol Dvorak");
        workspace.comment(issue, carol, "Before", MONDAY.plusSeconds(1));
        workspace.comment(issue, carol, "@tin bot please look, cc @dana.k and write to a@b.example", MONDAY
            .plusSeconds(10));
        workspace.comment(issue, carol, "See https://linear.app/acme/profiles/erik about it", MONDAY.plusSeconds(20));

        CallResult<SystemPolls.Subject> read = polls.read("eng-4");
        assertThat(read.failure()).isNull();
        assertThat(read.value().comments()).hasSize(3);
        CallResult<SystemPolls.Subject> since = polls.complete(read.value(), MONDAY.plusSeconds(10));

        List<SystemPolls.Comment> comments = since.value().comments();
        assertThat(comments).hasSize(2);
        assertThat(comments.getFirst().author().id()).isEqualTo(carol.get("id"));
        // The account's own display name has a space: it is mentioned by its id.
        assertThat(comments.getFirst().mentions()).contains(String.valueOf(bot.get("id")), "dana.k")
            .doesNotContain("b.example", "b");
        assertThat(comments.getLast().mentions()).containsExactly("erik");
        assertThat(comments.getFirst().order()).isLessThan(comments.getLast().order());
    }

    @Test
    void theNearerOfLinearsTwoLimitsCounts() {
        workspace.issue(engineering, 1, "Totals", MONDAY);
        workspace.answersWith("x-ratelimit-requests-limit", "2500");
        workspace.answersWith("x-ratelimit-requests-remaining", "2400");
        workspace.answersWith("x-ratelimit-requests-reset", "1796634000000");
        workspace.answersWith("x-ratelimit-complexity-limit", "3000000");
        workspace.answersWith("x-ratelimit-complexity-remaining", "1500");
        workspace.answersWith("x-ratelimit-complexity-reset", "1796634060000");

        page(issues(), SystemPolls.Position.START, 10);

        assertThat(polls.rate()).isEqualTo(new SystemPolls.RateLimit(3_000_000, 1500,
                Instant.ofEpochMilli(1_796_634_060_000L)));
    }

    @Test
    void issuesAreFoundByWordsOfTheirTitleOrTheirIdentifier() {
        workspace.issue(engineering, 1, "Login fails on Safari", MONDAY);
        workspace.issue(engineering, 2, "Login is slow", MONDAY.plusSeconds(1));
        workspace.issue(design, 1, "Login page", MONDAY.plusSeconds(2));

        assertThat(found(null, "login")).containsExactly("DES-1", "ENG-2", "ENG-1");
        assertThat(found("ENG", "safari login")).containsExactly("ENG-1");
        assertThat(found("ENG", "eng-2")).containsExactly("ENG-2");
        assertThat(found("DES", "ENG-2")).isEmpty();
        assertThat(found(null, "ENG-99")).isEmpty();
        assertThat(found("ENG", null)).containsExactly("ENG-2", "ENG-1");
    }

    private List<String> found(@Nullable String team, @Nullable String query) {
        CallResult<List<SystemPolls.Subject>> found = polls.search(team, query, 10);
        assertThat(found.failure()).as("%s", found.failureMessage()).isNull();
        return found.value().stream().map(SystemPolls.Subject::key).toList();
    }

    @Test
    void aPlaceNamesTheEntriesOfItsInstant() {
        LinearPolls.Place place = LinearPolls.Place.of("1796634000000|0a1b2c3d,99999999", MONDAY);
        assertThat(place.at()).isEqualTo(Instant.ofEpochMilli(1_796_634_000_000L));
        assertThat(place.seen()).isEqualTo(Set.of("0a1b2c3d", "99999999"));
        assertThat(place.saw("0a1b2c3d-0000-4000-8000-000000000000", place.at())).isTrue();
        assertThat(place.saw("0a1b2c3d-0000-4000-8000-000000000000", place.at().plusMillis(1))).isFalse();
        // A cursor of another tracker, or none, starts at the window.
        assertThat(LinearPolls.Place.of("next-page-token==", MONDAY)).isEqualTo(LinearPolls.Place.of(null, MONDAY));
    }
}
