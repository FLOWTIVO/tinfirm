package com.flowtivo.tinfirm.system.internal.linear;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.mock.env.MockEnvironment;

import com.flowtivo.tinfirm.support.FakeLinear;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.http.OutboundProperties;
import com.flowtivo.tinfirm.system.internal.http.PersonalStubHosts;
import com.flowtivo.tinfirm.system.internal.tools.Subject;

/**
 * Linear's tools (ADR-0137) against the tests' own Linear: an issue with its newest comments, the search with words and
 * qualifiers, the writes (a comment, a status of the team, labels that exist and those that do not, a link), who a
 * credential is, and what each of Linear's errors is for an agent. TEST FIXTURE ONLY: the keys are test values.
 */
class LinearTrackerTest {

    private static final Instant MONDAY = Instant.parse("2026-12-07T09:00:00Z");

    private final FakeLinear.Workspace workspace = FakeLinear.newWorkspace();

    private final String key = "test-linear-key-" + workspace.name();

    private final Map<String, Object> alice = workspace.user(key, "alice", "Alice Novak");

    private final Map<String, Object> platform = workspace.team("PLAT", null);

    private final Map<String, Object> engineering = workspace.team("ENG", platform);

    static OutboundHttp http() {
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles("test");
        return new OutboundHttp(new OutboundProperties(true, false, Duration.ofSeconds(10), Duration.ofSeconds(10),
                Set.of("localhost"), Set.of()), environment,
                new DefaultListableBeanFactory().getBeanProvider(PersonalStubHosts.class));
    }

    private LinearTracker tracker() {
        return new LinearTracker(http(), workspace.url(), key, false);
    }

    private static <T> T value(CallResult<T> result) {
        assertThat(result.failure()).as("%s", result.failureMessage()).isNull();
        return result.value();
    }

    @Test
    void anIssueIsReadWithItsStatusItsPeopleAndItsNewestComments() {
        Map<String, Object> issue = workspace.issue(engineering, 123, "Login fails", MONDAY);
        Map<String, Object> bot = FakeLinear.Workspace.person("fixer", "Fixer");
        issue.put("assignee", alice);
        issue.put("delegate", bot);
        issue.put("creator", alice);
        workspace.wear(issue, List.of(workspace.label("bug", null)), MONDAY.plusSeconds(60));
        for (int i = 1; i <= 7; i++) {
            workspace.comment(issue, alice, "Comment " + i, MONDAY.plusSeconds(100 + i));
        }

        Subject read = value(tracker().get("ENG-123", 5));

        assertThat(read.key()).isEqualTo("ENG-123");
        assertThat(read.title()).isEqualTo("Login fails");
        assertThat(read.status()).isEqualTo("Todo");
        assertThat(read.closed()).isFalse();
        assertThat(read.labels()).containsExactly("bug");
        assertThat(read.assignees()).extracting(Subject.User::shown).containsExactly("Alice Novak", "Fixer");
        assertThat(read.url()).isEqualTo("https://linear.app/" + workspace.name() + "/issue/ENG-123/title");
        assertThat(read.comments()).extracting(Subject.Comment::body)
            .containsExactly("Comment 3", "Comment 4", "Comment 5", "Comment 6", "Comment 7");
        // Linear does not say how many there are, only that there are more.
        assertThat(read.commentTotal()).isEqualTo(6);
        // A person's key goes in the header as it is, without "Bearer".
        assertThat(workspace.calls("Issue").getFirst().authorization()).isEqualTo(key);
    }

    @Test
    void aSearchTakesWordsQualifiersOrBoth() {
        Map<String, Object> login = workspace.issue(engineering, 1, "Login fails", MONDAY);
        login.put("assignee", alice);
        Map<String, Object> done = workspace.issue(engineering, 2, "Login is slow", MONDAY.plusSeconds(10));
        workspace.enter(done, "Done", MONDAY.plusSeconds(20));
        workspace.issue(platform, 1, "Login page", MONDAY.plusSeconds(30));

        assertThat(keys("login team:ENG is:open")).containsExactly("ENG-1");
        assertThat(keys("login")).containsExactly("PLAT-1", "ENG-2", "ENG-1");
        assertThat(keys("status:done")).containsExactly("ENG-2");
        assertThat(keys("team:eng status:\"To do\"")).isEmpty();
        assertThat(keys("assignee:me")).containsExactly("ENG-1");
        assertThat(keys("assignee:\"Alice Novak\"")).containsExactly("ENG-1");
        assertThat(keys("assignee:none is:closed")).containsExactly("ENG-2");
        // An issue delegated to an agent is assigned to it.
        done.put("delegate", FakeLinear.Workspace.person("fixer", "Fixer"));
        assertThat(keys("assignee:none")).containsExactly("PLAT-1");

        CallResult<List<Subject>> wrong = tracker().search("is:broken", 10);
        assertThat(wrong.failureMessage()).contains("`is:open`");
    }

    private List<String> keys(String query) {
        return value(tracker().search(query, 10)).stream().map(Subject::key).toList();
    }

    @Test
    void anIssueMovesToAStatusOfItsTeam() {
        Map<String, Object> issue = workspace.issue(engineering, 5, "Totals", MONDAY);

        List<Subject.Transition> offered = value(tracker().transitions("ENG-5"));
        // In the order of the team's workflow, whatever order Linear lists them in.
        assertThat(offered).extracting(Subject.Transition::name)
            .containsExactly("Todo", "In Progress", "Done", "Canceled");
        assertThat(value(tracker().transition("ENG-5", offered.get(1).id()))).isTrue();

        assertThat(value(tracker().get("ENG-5", 1)).status()).isEqualTo("In Progress");
        assertThat(issue.get("state")).asString().contains("In Progress");
    }

    @Test
    void aCommentStartsWithTheAgentsNameAndAnswersItsIdAndPage() {
        Map<String, Object> issue = workspace.issue(engineering, 6, "Totals", MONDAY);

        Subject.Posted posted = value(tracker().comment("ENG-6", "Fixed in **main**.", "Fixer (Tinfirm agent)"));

        Subject.Comment written = value(tracker().get("ENG-6", 5)).comments().getFirst();
        assertThat(written.id()).isEqualTo(posted.id());
        assertThat(written.body()).startsWith("**Fixer (Tinfirm agent)** ").endsWith("Fixed in **main**.");
        assertThat(posted.url()).startsWith(String.valueOf(issue.get("url")));
    }

    @Test
    void labelsAreThoseOfTheTeamItsParentsAndTheWorkspaceAndAnUnknownOneAddsNone() {
        workspace.issue(engineering, 7, "Totals", MONDAY);
        workspace.label("bug", platform);
        workspace.label("Bug", engineering);
        workspace.label("urgent", null);
        workspace.label("design", workspace.team("DES", null));

        assertThat(value(tracker().addLabels("ENG-7", List.of("bug", "URGENT")))).isTrue();
        // The issue's own team has a label of the name: it goes before the parent team's.
        assertThat(value(tracker().get("ENG-7", 1)).labels()).containsExactly("Bug", "urgent");

        CallResult<Boolean> unknown = tracker().addLabels("ENG-7", List.of("urgent", "design", "nobody"));
        assertThat(unknown.failureMessage()).contains("`design`, `nobody`").contains("creates none");

        assertThat(value(tracker().removeLabel("ENG-7", "BUG"))).isTrue();
        assertThat(value(tracker().removeLabel("ENG-7", "bug"))).isFalse();
        assertThat(value(tracker().get("ENG-7", 1)).labels()).containsExactly("urgent");
    }

    @Test
    void linearsErrorsAreFailuresAnAgentUnderstands() {
        assertThat(tracker().get("ENG-404", 1).failure().kind()).isEqualTo(CallResult.Kind.NOT_FOUND);

        CallResult<Subject> refused = new LinearTracker(http(), workspace.url(), "test-linear-other", false)
            .get("ENG-1", 1);
        assertThat(refused.failure().kind()).isEqualTo(CallResult.Kind.UNAUTHORIZED);
        assertThat(refused.failureMessage()).contains("You need to authenticate");

        // Linear's limit answers 400, with the kind of error in the body and when it is over in the headers.
        workspace.fails("Issue", 400, "Rate limit exceeded", Map.of("code", "RATELIMITED", "type", "ratelimited"),
                Map.of("x-ratelimit-requests-limit", "2500", "x-ratelimit-requests-remaining", "0",
                        "x-ratelimit-requests-reset", Long.toString(Instant.now().plusSeconds(600).toEpochMilli())));
        CallResult<Subject> limited = tracker().get("ENG-1", 1);
        assertThat(limited.failure().kind()).isEqualTo(CallResult.Kind.RATE_LIMITED);
        assertThat(limited.failure().retryAfter()).isBetween(Duration.ofSeconds(590), Duration.ofSeconds(600));

        workspace.fails("Issue", 200, "Internal server error", Map.of("type", "internal error"), Map.of());
        assertThat(tracker().get("ENG-1", 1).failure().kind()).isEqualTo(CallResult.Kind.UNAVAILABLE);
        workspace.fails("Issue", 200, "No", Map.of("type", "forbidden", "userPresentableMessage", "Ask an admin."),
                Map.of());
        CallResult<Subject> forbidden = tracker().get("ENG-1", 1);
        assertThat(forbidden.failure().kind()).isEqualTo(CallResult.Kind.FORBIDDEN);
        assertThat(forbidden.failureMessage()).isEqualTo("Linear answered: Ask an admin.");
    }

    @Test
    void theApiIsLinearsOwnHostAndAWorkspaceIsOneSegment() {
        assertThat(LinearApi.apiBase("https://linear.app/acme")).isEqualTo("https://api.linear.app");
        assertThat(LinearApi.workspaceUrl("https://linear.app/acme")).isTrue();
        assertThat(LinearApi.workspace("https://linear.app/acme/")).isEqualTo("acme");
        for (String no : List.of("https://linear.app", "https://linear.app/acme/team/ENG", "https://linear.app/a?b=c",
                "https://linear.example/acme", "https://api.linear.app/graphql", "https://linear.app:8443/acme",
                "https://linear.app@evil.example/acme")) {
            assertThat(LinearApi.workspaceUrl(no)).as(no).isFalse();
        }
    }

    @Test
    void aCredentialIsOfAUserAndAWorkspace() {
        LinearApi.Viewer viewer = value(LinearApi.of(http(), workspace.url(), key, false).viewer());
        assertThat(viewer).isEqualTo(new LinearApi.Viewer(String.valueOf(alice.get("id")), "alice",
                workspace.name()));
    }
}
