package com.flowtivo.tinfirm.system.internal.bitbucket;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

/**
 * What an agent searches for on Bitbucket (ADR-0141), in Tinfirm's own few qualifiers, as Bitbucket lists pull requests
 * of one repository at a time and its two editions filter them differently: {@code repo:owner/name}, which every search
 * needs, {@code is:open} or {@code is:closed}, and words that the title or the description holds.
 *
 * @param open  only the open ones, only the closed ones, or null for both
 * @param words the words in their order, empty for none
 */
record BitbucketQuery(BitbucketRepository repository, @Nullable Boolean open, String words) {

    static final int MAX_WORDS = 255;

    private static final Pattern QUALIFIER = Pattern.compile("(?<!\\S)(repo|is):(\\S+)", Pattern.CASE_INSENSITIVE);

    /** The query, or {@link IllegalArgumentException} with what is wrong with it, for the agent. */
    static BitbucketQuery parse(String query) {
        BitbucketRepository repository = null;
        Boolean open = null;
        Matcher matcher = QUALIFIER.matcher(query);
        StringBuilder rest = new StringBuilder();
        while (matcher.find()) {
            matcher.appendReplacement(rest, " ");
            String value = matcher.group(2);
            if (matcher.group(1).equalsIgnoreCase("repo")) {
                if (repository != null) {
                    throw new IllegalArgumentException("Bitbucket is searched one repository at a time: name one "
                            + "`repo:`");
                }
                repository = BitbucketRepository.parse(value)
                    .orElseThrow(() -> new IllegalArgumentException("`repo:" + value + "` is not a repository "
                            + "`owner/name`"));
            }
            else {
                open = switch (value.toLowerCase(Locale.ROOT)) {
                    case "open" -> true;
                    case "closed" -> false;
                    default -> throw new IllegalArgumentException("`is:" + value + "` is neither `is:open` nor "
                            + "`is:closed`");
                };
            }
        }
        matcher.appendTail(rest);
        if (repository == null) {
            throw new IllegalArgumentException("Bitbucket is searched one repository at a time: name it as "
                    + "`repo:owner/name`");
        }
        String words = rest.toString().replaceAll("\\s+", " ").strip();
        if (words.length() > MAX_WORDS) {
            throw new IllegalArgumentException("Bitbucket is searched for at most " + MAX_WORDS + " characters of "
                    + "words");
        }
        return new BitbucketQuery(repository, open, words);
    }
}
