package com.flowtivo.tinfirm.system.internal.linear;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

/**
 * The query of the {@code search} tool on Linear: words, and qualifiers that narrow the search, each {@code name:value}
 * or {@code name:"a value of several words"}. Linear's API has a filter of its own and no query language, so Tinfirm
 * reads these and writes the filter:
 * <ul>
 * <li>{@code team:ENG}: the team's key;</li>
 * <li>{@code status:"In Progress"}: the status by its name;</li>
 * <li>{@code label:bug}: a label it has;</li>
 * <li>{@code project:"Website"}: its project by name;</li>
 * <li>{@code assignee:me}, {@code assignee:none} or {@code assignee:"Alice Novak"}: who it is assigned to or, for an
 * agent, delegated to;</li>
 * <li>{@code is:open} or {@code is:closed}.</li>
 * </ul>
 * Every qualifier must hold. A word with a colon that is none of these is a word ({@code http://…}).
 *
 * @param words  the words to search for, empty for none
 * @param filter an {@code IssueFilter}, or null for none
 */
record LinearQuery(String words, @Nullable Map<String, Object> filter) {

    /** {@code searchIssues} takes at most this many characters. */
    static final int MAX_WORDS = 1024;

    private static final Pattern QUALIFIER = Pattern.compile("(?<!\\S)(team|status|state|label|project|assignee|is):"
            + "(?:\"([^\"]*)\"|(\\S+))(?!\\S)", Pattern.CASE_INSENSITIVE);

    /** The query, or {@link IllegalArgumentException} with what is wrong with it, for the agent. */
    static LinearQuery parse(String query) {
        List<Object> clauses = new ArrayList<>();
        Matcher matcher = QUALIFIER.matcher(query);
        StringBuilder rest = new StringBuilder();
        while (matcher.find()) {
            matcher.appendReplacement(rest, " ");
            String value = (matcher.group(2) != null ? matcher.group(2) : matcher.group(3)).strip();
            if (value.isEmpty()) {
                throw new IllegalArgumentException("`" + matcher.group() + "` names no value");
            }
            clauses.add(clause(matcher.group(1).toLowerCase(Locale.ROOT), value));
        }
        matcher.appendTail(rest);
        String words = rest.toString().replaceAll("\\s+", " ").strip();
        if (words.length() > MAX_WORDS) {
            throw new IllegalArgumentException("Linear searches for at most " + MAX_WORDS + " characters of words");
        }
        return new LinearQuery(words, clauses.isEmpty() ? null : Map.of("and", clauses));
    }

    private static Map<String, Object> clause(String qualifier, String value) {
        return switch (qualifier) {
            case "team" -> Map.of("team", Map.of("key", Map.of("eqIgnoreCase", value)));
            case "status", "state" -> Map.of("state", Map.of("name", Map.of("eqIgnoreCase", value)));
            case "label" -> Map.of("labels", Map.of("some", Map.of("name", Map.of("eqIgnoreCase", value))));
            case "project" -> Map.of("project", Map.of("name", Map.of("eqIgnoreCase", value)));
            case "assignee" -> assignee(value);
            default -> switch (value.toLowerCase(Locale.ROOT)) {
                case "open" -> open(true);
                case "closed" -> open(false);
                default -> throw new IllegalArgumentException("`is:" + value + "` is neither `is:open` nor "
                        + "`is:closed`");
            };
        };
    }

    private static Map<String, Object> assignee(String value) {
        if (value.equalsIgnoreCase("me")) {
            return assignedToMe();
        }
        if (value.equalsIgnoreCase("none")) {
            return Map.of("assignee", Map.of("null", true), "delegate", Map.of("null", true));
        }
        String name = value.startsWith("@") ? value.substring(1) : value;
        Map<String, Object> person = Map.of("or", List.of(Map.of("displayName", Map.of("eqIgnoreCase", name)),
                Map.of("name", Map.of("eqIgnoreCase", name))));
        return Map.of("or", List.of(Map.of("assignee", person), Map.of("delegate", person)));
    }

    /** Assigned to the account of the credential, or delegated to it: an application is only ever delegated to. */
    static Map<String, Object> assignedToMe() {
        Map<String, Object> me = Map.of("isMe", Map.of("eq", true));
        return Map.of("or", List.of(Map.of("assignee", me), Map.of("delegate", me)));
    }

    private static Map<String, Object> open(boolean open) {
        return Map.of("state", Map.of("type", Map.of(open ? "nin" : "in", LinearIssue.CLOSED.stream().sorted()
            .toList())));
    }
}
