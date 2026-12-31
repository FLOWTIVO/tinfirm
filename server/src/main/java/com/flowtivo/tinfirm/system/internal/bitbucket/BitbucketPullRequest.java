package com.flowtivo.tinfirm.system.internal.bitbucket;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.system.ChangeRequests;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.internal.tools.Subject;

/**
 * A pull request on Bitbucket, the same for both editions (ADR-0141): the only subject Bitbucket has, since its issue
 * tracker's API is gone. It has no labels; its reviewers are who it is assigned to.
 *
 * @param id         an id that a renamed or moved repository keeps: the repository's, {@code #} and the number
 * @param url        its page, when the answer names a plain https one
 * @param draft      whether it is an open draft
 * @param reviewers  who is asked to review it
 * @param comments   how many comments it has
 * @param headBranch the branch it merges
 * @param headSha    its head commit; abbreviated in Cloud's answers
 * @param version    Data Center's number of the change, which a write must name; 0 on Cloud
 */
record BitbucketPullRequest(String id, BitbucketRepository repository, long number, @Nullable String url,
        String title, @Nullable String description, ChangeRequests.State state, List<Person> reviewers,
        Instant created, Instant updated, int comments, @Nullable Person author, @Nullable String headBranch,
        @Nullable String headSha, long version) {

    /** A pull request's key: {@code owner/repo#12}. */
    private static final Pattern KEY = Pattern.compile("^([^#\\s]+)#([0-9]{1,10})$");

    BitbucketPullRequest {
        reviewers = List.copyOf(reviewers);
    }

    /** A pull request of a repository, by its number there. */
    record Ref(BitbucketRepository repository, long number) {
    }

    /**
     * An account of Bitbucket.
     *
     * @param id    Cloud: the Atlassian account id, else the UUID; Data Center: the numeric id
     * @param login Data Center's user name; null on Cloud, where a nickname is neither fixed nor one person's
     */
    record Person(@Nullable String id, @Nullable String login, @Nullable String name) {

        SystemPolls.User polled() {
            return new SystemPolls.User(id, login, name);
        }

        Subject.@Nullable User shown() {
            String account = login != null ? login : id;
            return account != null ? new Subject.User(account, name) : name != null ? new Subject.User(name, null)
                    : null;
        }
    }

    /**
     * A comment on a pull request or on a line of its diff.
     *
     * @param text     as written, in Markdown
     * @param place    the file and line it is on, or null for the whole pull request
     * @param mentions whom it mentions, lower case
     */
    record Comment(long id, @Nullable Person author, String text, @Nullable String place, Instant created,
            Set<String> mentions) {

        /** The comment as an agent reads it: with the place in front, which the text alone does not say. */
        String markdown() {
            return place != null ? "On `" + place + "`:\n\n" + text : text;
        }

        /** The place of a comment in a diff. */
        static @Nullable String place(@Nullable String path, @Nullable Integer line) {
            if (path == null || path.isBlank()) {
                return null;
            }
            String shown = path.replace('`', '\'').replaceAll("\\s+", " ");
            return line != null && line > 0 ? shown + ":" + line : shown;
        }
    }

    /** {@code owner/repo#number}, or null. */
    static @Nullable Ref ref(String key) {
        Matcher matcher = KEY.matcher(key.strip());
        if (!matcher.matches()) {
            return null;
        }
        long number = Long.parseLong(matcher.group(2));
        return number < 1 || number > Integer.MAX_VALUE ? null : BitbucketRepository.parse(matcher.group(1))
            .map(repository -> new Ref(repository, number))
            .orElse(null);
    }

    /** Whether the text is a pull request's key. */
    static boolean isKey(String key) {
        return ref(key) != null;
    }

    boolean open() {
        return state == ChangeRequests.State.OPEN || state == ChangeRequests.State.DRAFT;
    }

    String key() {
        return repository.key(number);
    }

    /** As changed when the last of these comments was written, if that is later: Data Center does not count it. */
    BitbucketPullRequest commented(List<Comment> read) {
        Instant at = read.isEmpty() ? updated : read.getLast().created();
        return !at.isAfter(updated) ? this : new BitbucketPullRequest(id, repository, number, url, title, description, state, reviewers, created,
                at, comments, author, headBranch, headSha, version);
    }

    /** A page's address, when it is a plain https URL of at most 500 characters. */
    static @Nullable String page(@Nullable String url) {
        return url != null && url.length() <= 500 && url.matches("^https://\\S+$") ? url : null;
    }

    // ---- For a tool, for a poll ------------------------------------------------------------------------------------

    Subject subject(List<Comment> read) {
        List<Subject.User> assignees = new ArrayList<>();
        for (Person reviewer : reviewers) {
            Subject.User user = reviewer.shown();
            if (user != null) {
                assignees.add(user);
            }
        }
        Subject subject = new Subject(true, key(), url, title, description, null, null, !open(), assignees, List.of(),
                created, updated, List.of(), comments, author != null ? author.shown() : null);
        return read.isEmpty() ? subject : subject.withComments(read.stream()
            .map(comment -> new Subject.Comment(Long.toString(comment.id()), comment.author() != null
                    ? comment.author().shown() : null, comment.markdown(), comment.created()))
            .toList());
    }

    SystemPolls.Subject polled() {
        return new SystemPolls.Subject(id, key(), SystemPolls.SubjectKind.CHANGE_REQUEST, repository.toString(), url,
                title, description, null, null, open(), reviewers.stream().map(Person::polled).toList(), List.of(),
                created, updated, List.of(), comments, author != null ? author.polled() : null,
                ChangeRequests.commit(headSha));
    }

    static List<SystemPolls.Comment> polled(List<Comment> read) {
        return read.stream()
            .map(comment -> new SystemPolls.Comment(Long.toString(comment.id()), comment.id(), comment.author() != null
                    ? comment.author().polled() : null, comment.markdown(), comment.created(), comment.mentions()))
            .toList();
    }

    /** As opened, or found open for its branch. */
    ChangeRequests.Opened opened(boolean created) {
        return new ChangeRequests.Opened(Objects.requireNonNull(url), Math.toIntExact(number), created, state);
    }
}
