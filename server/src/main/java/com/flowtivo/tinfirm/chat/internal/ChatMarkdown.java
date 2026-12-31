package com.flowtivo.tinfirm.chat.internal;

import java.util.ArrayList;
import java.util.List;
import java.util.PrimitiveIterator;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import org.commonmark.ext.gfm.tables.TableBlock;
import org.commonmark.node.AbstractVisitor;
import org.commonmark.node.CustomBlock;
import org.commonmark.node.FencedCodeBlock;
import org.commonmark.node.Heading;
import org.commonmark.node.Image;
import org.commonmark.node.Link;
import org.commonmark.node.ListBlock;
import org.commonmark.node.Node;
import org.commonmark.node.OrderedList;

import com.flowtivo.tinfirm.shared.text.Markdown;
import com.flowtivo.tinfirm.shared.text.MarkdownText;

/**
 * The agent's Markdown in each platform's text (the package 5 contract, §5.10, open point 12, C11; read by
 * {@link Markdown}).
 * <ul>
 * <li>Slack mrkdwn: {@code **b**} {@code *b*}, {@code *i*} and {@code _i_} {@code _i_}, {@code ~~s~~} {@code ~s~},
 * {@code [t](u)} {@code <u|t>} for http(s) only (an image as its link), a heading a bold line, a list item
 * {@code •}, quotes and code as written, a fence without its language, a table a fenced block; {@code &}, {@code <}
 * and {@code >} escaped everywhere, so that {@code <!channel>}, {@code <!here>}, {@code <@U…>} and {@code <#C…>}
 * stay text and ping nobody.</li>
 * <li>Teams Markdown: as written, a heading a bold line, a table a fenced block; {@code &} and {@code <} escaped, so
 * that {@code <at>} and HTML stay text.</li>
 * <li>{@link #split}: parts of at most a limit, cut at a blank line, else a line break, else hard; a fence open at a
 * cut is closed and opened again; parts marked {@code (1/3)}.</li>
 * </ul>
 */
final class ChatMarkdown {

    /** Slack's most characters of one message Tinfirm posts, and Teams'. */
    static final int SLACK_PART = 12_000;

    static final int TEAMS_PART = 20_000;

    /** More parts than this post the first and then the whole answer as a file (Slack) or a link (Teams). */
    static final int MAX_PARTS = 4;

    private static final Pattern FENCE = Pattern.compile("^\\s{0,3}(```|~~~)(.*)$");

    private static final Pattern HEADING = Pattern.compile("^\\s{0,3}#{1,6}\\s+(.*?)\\s*#*\\s*$");

    /** The break before a line that is not blank. */
    private static final Pattern LINE_WITH_TEXT = Pattern.compile("\n(?!\n)");

    private static final Pattern FENCE_LINE = Pattern.compile("(?:`{3,}|~{3,}).*$");

    private ChatMarkdown() {
    }

    // ---- Slack -----------------------------------------------------------------------------------------------------

    static String toSlack(String markdown) {
        return new SlackText(markdown).write();
    }

    private static final class SlackText extends MarkdownText {

        SlackText(String markdown) {
            super(markdown, new Marks("*", "_", "~", "---"));
        }

        @Override
        protected String heading(int level, String content) {
            return "*" + content + "*";
        }

        @Override
        protected String quote(String content) {
            return content.lines().map(line -> ("&gt; " + line).stripTrailing()).collect(Collectors.joining("\n"));
        }

        @Override
        protected String codeBlock(String language, String code) {
            return fenced(escapeSlack(code));
        }

        /** A table as it was written, without the line under its header. */
        @Override
        protected String table(TableBlock table) {
            List<String> rows = new ArrayList<>(Markdown.source(table, markdown).lines().map(String::strip).toList());
            rows.remove(1);
            return fenced(escapeSlack(String.join("\n", rows)));
        }

        @Override
        protected String list(ListBlock list) {
            if (list instanceof OrderedList numbered) {
                PrimitiveIterator.OfInt numbers = IntStream.iterate(numbered.getMarkerStartNumber(), n -> n + 1)
                    .iterator();
                return join(list, item -> item(numbers.next() + numbered.getMarkerDelimiter() + " ", item));
            }
            return join(list, item -> item("• ", item));
        }

        private String item(String marker, Node item) {
            return marker + LINE_WITH_TEXT.matcher(blocks(item)).replaceAll("\n" + " ".repeat(marker.length()));
        }

        @Override
        protected String text(String text) {
            return escapeSlack(text);
        }

        @Override
        protected String code(String code) {
            return "`" + escapeSlack(code) + "`";
        }

        @Override
        protected String link(Link link) {
            return link(link.getDestination(), Markdown.plainText(link));
        }

        @Override
        protected String image(Image image) {
            return link(image.getDestination(), Markdown.plainText(image));
        }

        /** Only http(s) links, and a URL without a label as itself: Slack makes it a link. */
        private static String link(String url, String label) {
            if (label.isBlank() || label.equals(url)) {
                return escapeSlack(url);
            }
            if (!url.startsWith("https://") && !url.startsWith("http://")) {
                return escapeSlack(label);
            }
            return "<" + url.replace("|", "%7C").replace(">", "%3E").replace("<", "%3C") + "|"
                    + escapeSlack(label).replace("|", "¦") + ">";
        }
    }

    private static String fenced(String text) {
        return "```\n" + text + "\n```";
    }

    /** Slack's three control characters as entities: nothing in the text can become a ping or a link (C11). */
    static String escapeSlack(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    // ---- Teams -----------------------------------------------------------------------------------------------------

    static String toTeams(String markdown) {
        String[] lines = escapeTeams(markdown).lines().toArray(String[]::new);
        Markdown.parse(markdown).accept(new AbstractVisitor() {

            @Override
            public void visit(Heading heading) {
                int line = Markdown.firstLine(heading);
                lines[line] = HEADING.matcher(lines[line]).replaceFirst("**$1**");
            }

            @Override
            public void visit(FencedCodeBlock code) {
                int first = Markdown.firstLine(code);
                int last = Markdown.lastLine(code);
                lines[first] = FENCE_LINE.matcher(lines[first]).replaceFirst("```");
                lines[last] = code.getClosingFenceLength() == null ? lines[last] + "\n```"
                        : FENCE_LINE.matcher(lines[last]).replaceFirst("```");
            }

            @Override
            public void visit(CustomBlock table) {
                lines[Markdown.firstLine(table)] = "```\n" + lines[Markdown.firstLine(table)];
                lines[Markdown.lastLine(table)] += "\n```";
            }
        });
        return String.join("\n", lines).stripTrailing();
    }

    /** {@code <at>} and HTML stay text on Teams. */
    static String escapeTeams(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;");
    }

    // ---- splitting -------------------------------------------------------------------------------------------------

    /**
     * The text in parts of at most {@code max} characters (with room for the part's mark), cut at a blank line, else
     * a line break, else hard; a fence open at a cut is closed at its end and opened again in the next part. A text
     * that fits is one part without a mark; parts are marked {@code (1/3)}.
     */
    static List<String> split(String text, int max) {
        if (text.length() <= max) {
            return List.of(text);
        }
        int budget = max - 16;
        List<String> parts = new ArrayList<>();
        String rest = text;
        boolean reopen = false;
        while (!rest.isEmpty()) {
            String prefix = reopen ? "```\n" : "";
            int room = budget - prefix.length() - 4;
            if (rest.length() <= room) {
                parts.add(prefix + rest);
                break;
            }
            int cut = rest.lastIndexOf("\n\n", room);
            if (cut < room / 2) {
                cut = rest.lastIndexOf('\n', room);
            }
            if (cut < room / 2) {
                cut = room;
            }
            String part = rest.substring(0, cut);
            rest = rest.substring(cut).replaceFirst("^\n+", "");
            boolean open = (prefix + part).lines().filter(line -> FENCE.matcher(line).matches()).count() % 2 == 1;
            parts.add(prefix + part + (open ? "\n```" : ""));
            reopen = open;
        }
        List<String> marked = new ArrayList<>();
        for (int i = 0; i < parts.size(); i++) {
            marked.add(parts.get(i) + "\n(" + (i + 1) + "/" + parts.size() + ")");
        }
        return marked;
    }
}
