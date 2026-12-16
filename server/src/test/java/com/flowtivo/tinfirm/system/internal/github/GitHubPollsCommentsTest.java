package com.flowtivo.tinfirm.system.internal.github;

import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.mock.env.MockEnvironment;

import com.flowtivo.tinfirm.support.GitHubStub;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.http.OutboundProperties;
import com.flowtivo.tinfirm.system.internal.http.PersonalStubHosts;

/**
 * A poll's read of a GitHub subject's comments (the package 4 contract, §5.4): GitHub lists them oldest first, so on a
 * busy issue the newest {@value SystemPolls#COMMENTS} are on its last pages, which the read follows by the
 * {@code Link} header; a page that cannot be read fails the read.
 */
class GitHubPollsCommentsTest {

    private static final String REPOSITORY = "acme/busy";

    private static final int NUMBER = 7;

    private static GitHubPolls polls(GitHubStub.Issues github) {
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles("test");
        OutboundHttp http = new OutboundHttp(new OutboundProperties(true, false, Duration.ofSeconds(10),
                Duration.ofSeconds(10), Set.of("localhost"), Set.of()), environment,
                new DefaultListableBeanFactory().getBeanProvider(PersonalStubHosts.class));
        return new GitHubPolls(http, github.baseUrl(), "test-github-token-0002");
    }

    private static List<Map<String, Object>> comments(int from, int to) {
        List<Map<String, Object>> comments = new ArrayList<>();
        for (int id = from; id <= to; id++) {
            comments.add(GitHubStub.comment(id, "carol", id == 120 ? "@tinfirm-bot please look" : "Comment " + id,
                    Instant.parse("2026-12-01T00:00:00Z").plusSeconds(id).toString()));
        }
        return comments;
    }

    /** The issue, with 120 comments: the first page of the list has 100, the second and last the other 20. */
    private static void busyIssue(GitHubStub.Issues github, int lastPageStatus) {
        GitHubStub.server().stubFor(get(urlEqualTo(github.path() + "/repos/" + REPOSITORY + "/issues/" + NUMBER))
            .willReturn(GitHubStub.json(200, GitHubStub.issue(9100, NUMBER, REPOSITORY, "Busy", "", List.of(),
                    List.of(), "2026-12-01T01:00:00Z", 120))));
        String comments = github.path() + "/repos/" + REPOSITORY + "/issues/" + NUMBER + "/comments";
        String link = "<" + github.baseUrl() + "/repos/" + REPOSITORY + "/issues/" + NUMBER
                + "/comments?per_page=100&page=2>; rel=\"next\", <" + github.baseUrl() + "/repos/" + REPOSITORY
                + "/issues/" + NUMBER + "/comments?per_page=100&page=2>; rel=\"last\"";
        GitHubStub.server().stubFor(get(urlPathEqualTo(comments)).atPriority(5)
            .willReturn(GitHubStub.json(200, comments(1, 100)).withHeader("Link", link)));
        GitHubStub.server().stubFor(get(urlPathEqualTo(comments)).atPriority(1)
            .withQueryParam("page", equalTo("2"))
            .willReturn(lastPageStatus == 200 ? GitHubStub.json(200, comments(101, 120))
                    : GitHubStub.json(lastPageStatus, Map.of("message", "Server Error"))));
    }

    @Test
    void theNewestCommentsOfABusyIssueAreReadFromItsLastPage() {
        GitHubStub.Issues github = GitHubStub.newIssues();
        busyIssue(github, 200);

        CallResult<SystemPolls.Subject> read = polls(github).read(REPOSITORY + "#" + NUMBER);

        assertThat(read.failure()).as("%s", read.failureMessage()).isNull();
        List<SystemPolls.Comment> comments = read.value().comments();
        assertThat(comments).hasSize(SystemPolls.COMMENTS);
        assertThat(comments.getFirst().id()).isEqualTo("71");
        assertThat(comments.getLast().id()).isEqualTo("120");
        assertThat(comments.getLast().mentions()).contains("tinfirm-bot");
    }

    @Test
    void aLastPageThatCannotBeReadFailsTheRead() {
        GitHubStub.Issues github = GitHubStub.newIssues();
        busyIssue(github, 503);

        CallResult<SystemPolls.Subject> read = polls(github).read(REPOSITORY + "#" + NUMBER);

        assertThat(read.failure()).isNotNull();
    }
}
