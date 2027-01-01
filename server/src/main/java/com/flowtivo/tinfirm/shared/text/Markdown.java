package com.flowtivo.tinfirm.shared.text;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import org.commonmark.Extension;
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension;
import org.commonmark.ext.gfm.tables.TableBlock;
import org.commonmark.ext.gfm.tables.TableCell;
import org.commonmark.ext.gfm.tables.TableRow;
import org.commonmark.ext.gfm.tables.TablesExtension;
import org.commonmark.node.AbstractVisitor;
import org.commonmark.node.Block;
import org.commonmark.node.BlockQuote;
import org.commonmark.node.Code;
import org.commonmark.node.CustomNode;
import org.commonmark.node.FencedCodeBlock;
import org.commonmark.node.HardLineBreak;
import org.commonmark.node.Heading;
import org.commonmark.node.HtmlInline;
import org.commonmark.node.LinkReferenceDefinition;
import org.commonmark.node.ListBlock;
import org.commonmark.node.Node;
import org.commonmark.node.Paragraph;
import org.commonmark.node.SoftLineBreak;
import org.commonmark.node.Text;
import org.commonmark.node.ThematicBreak;
import org.commonmark.parser.IncludeSourceSpans;
import org.commonmark.parser.Parser;
import org.commonmark.parser.beta.InlineContentParser;
import org.commonmark.parser.beta.InlineContentParserFactory;
import org.commonmark.parser.beta.InlineParserState;
import org.commonmark.parser.beta.ParsedInline;
import org.commonmark.parser.beta.Position;
import org.commonmark.parser.beta.Scanner;
import org.jspecify.annotations.Nullable;

/**
 * The Markdown that agents and tools write, read with commonmark-java (ADR-0144) for the texts of other systems: Jira's
 * documents and wiki markup, Slack's and Teams' messages. It is CommonMark with GitHub's tables and strikethrough, and
 * some differences. So that no text is lost, HTML is text, indented lines are no code, a link definition stays where it
 * was written, and a table's row keeps the cells that the header has no column for. A line of dashes is always a rule.
 * A bare URL is a node of its own ({@link BareUrl}), so nothing inside it is read as emphasis.
 */
public final class Markdown {

    /** In the order they are tried: a line of dashes under a text is a rule, not the mark of a heading. */
    private static final Set<Class<? extends Block>> BLOCKS = new LinkedHashSet<>(List.of(ThematicBreak.class,
            BlockQuote.class, Heading.class, FencedCodeBlock.class, ListBlock.class));

    private static final Parser WITHOUT_TABLES = parser(List.of());

    /** Every row gets as many cells as the header has, so a small text could ask for millions of them. */
    private static final Parser WITH_TABLES = parser(List.of(TablesExtension.builder().maxCells(10_000).build()));

    /** The border between two cells of a table's row. */
    private static final Pattern CELL_BORDER = Pattern.compile("(?<!\\\\)\\|");

    private static final Pattern WEB_LINK = Pattern.compile("(?:https?|mailto):.*", Pattern.CASE_INSENSITIVE);

    private Markdown() {
    }

    private static Parser parser(List<Extension> tables) {
        return Parser.builder()
            .extensions(tables)
            .extensions(List.of(StrikethroughExtension.builder().requireTwoTildes(true).build()))
            .enabledBlockTypes(BLOCKS)
            .customInlineContentParserFactory(new BareUrlParser())
            .includeSourceSpans(IncludeSourceSpans.BLOCKS)
            .build();
    }

    public static Node parse(String markdown) {
        Node document;
        try {
            document = WITH_TABLES.parse(markdown);
        }
        catch (IllegalArgumentException tooManyCells) {
            document = WITHOUT_TABLES.parse(markdown);
        }
        document.accept(new AbstractVisitor() {

            @Override
            public void visit(HtmlInline html) {
                replace(html, new Text(html.getLiteral()));
            }

            @Override
            public void visit(LinkReferenceDefinition definition) {
                Paragraph paragraph = new Paragraph();
                paragraph.setSourceSpans(definition.getSourceSpans());
                paragraph.appendChild(new Text(source(definition, markdown)));
                replace(definition, paragraph);
            }

            @Override
            public void visit(CustomNode node) {
                visitChildren(node);
                if (node instanceof TableRow row) {
                    addCellsBeyondTheHeader(row, source(row, markdown).strip());
                }
            }
        });
        return document;
    }

    /** A row may have more cells than the header, such as one for each side of a {@code |} in a command. */
    private static void addCellsBeyondTheHeader(TableRow row, String written) {
        String cells = written.replaceFirst("^\\|", "").replaceFirst("(?<!\\\\)\\|$", "");
        CELL_BORDER.splitAsStream(cells).skip(children(row).size()).forEach(text -> {
            TableCell cell = new TableCell();
            cell.appendChild(new Text(text.isBlank() ? " " : text.strip()));
            row.appendChild(cell);
        });
    }

    private static void replace(Node node, Node replacement) {
        node.insertBefore(replacement);
        node.unlink();
    }

    public static List<Node> children(Node parent) {
        List<Node> children = new ArrayList<>();
        for (Node child = parent.getFirstChild(); child != null; child = child.getNext()) {
            children.add(child);
        }
        return children;
    }

    /** The cells of a table, row by row; the first row is its header. */
    public static List<List<TableCell>> rows(TableBlock table) {
        return children(table).stream().flatMap(part -> children(part).stream())
            .map(row -> children(row).stream().map(TableCell.class::cast).toList()).toList();
    }

    /** A block as it was written, without the markers of the blocks around it. */
    public static String source(Node block, String markdown) {
        return block.getSourceSpans().stream()
            .map(span -> markdown.substring(span.getInputIndex(), span.getInputIndex() + span.getLength()))
            .collect(Collectors.joining("\n"));
    }

    /** A code block's language in lower case; empty without one, or when what stands there is no language's name. */
    public static String language(FencedCodeBlock code) {
        String language = code.getInfo().strip().split("\\s+")[0];
        return language.matches("[\\w+#.-]{1,30}") ? language.toLowerCase(Locale.ROOT) : "";
    }

    /** The lines of a code block, without the line break that ends the last one. */
    public static String code(FencedCodeBlock code) {
        String literal = code.getLiteral();
        return literal.endsWith("\n") ? literal.substring(0, literal.length() - 1) : literal;
    }

    /** The first line of a block in the Markdown, counted from 0. */
    public static int firstLine(Node block) {
        return block.getSourceSpans().getFirst().getLineIndex();
    }

    /** The last line of a block in the Markdown, counted from 0. */
    public static int lastLine(Node block) {
        return block.getSourceSpans().getLast().getLineIndex();
    }

    /** The text of a node without its formatting, its line breaks as spaces. */
    public static String plainText(Node node) {
        return switch (node) {
            case Text text -> text.getLiteral();
            case Code code -> code.getLiteral();
            case BareUrl url -> url.url();
            case SoftLineBreak _, HardLineBreak _ -> " ";
            default -> children(node).stream().map(Markdown::plainText).collect(Collectors.joining());
        };
    }

    /**
     * A Markdown text in one line, for a list: its paragraphs and list items without their formatting. Headings, code
     * blocks and tables are left out while anything else says something; empty for a text with nothing to say.
     */
    public static String oneLine(String markdown) {
        Node document = parse(markdown);
        String prose = oneLine(document, false);
        return prose.isEmpty() ? oneLine(document, true) : prose;
    }

    private static String oneLine(Node block, boolean everything) {
        List<String> parts = new ArrayList<>();
        for (Node child : children(block)) {
            parts.add(switch (child) {
                case Paragraph paragraph -> plainText(paragraph);
                case Heading heading -> everything ? plainText(heading) : "";
                case FencedCodeBlock code -> everything ? code(code) : "";
                case TableCell cell -> everything ? plainText(cell) : "";
                default -> oneLine(child, everything);
            });
        }
        return String.join(" ", parts).replaceAll("\\s+", " ").strip();
    }

    /** Whether a link leads to the web or to a mailbox; other targets, such as a file's path, lead nowhere outside. */
    public static boolean isWebLink(String destination) {
        return WEB_LINK.matcher(destination).matches();
    }

    /** An {@code http}, {@code https} or {@code mailto} URL written without brackets. */
    public static final class BareUrl extends CustomNode {

        private final String url;

        BareUrl(String url) {
            this.url = url;
        }

        public String url() {
            return url;
        }
    }

    private static final class BareUrlParser implements InlineContentParserFactory, InlineContentParser {

        private static final String NOT_IN_A_URL = "<>[]{}|";

        /** A URL does not end in punctuation or in an emphasis marker that closes around it. */
        private static final String NOT_AT_ITS_END = "*_~.,;:!?)'\"";

        @Override
        public Set<Character> getTriggerCharacters() {
            return Set.of('h', 'm');
        }

        @Override
        public InlineContentParser create() {
            return this;
        }

        @Override
        public @Nullable ParsedInline tryParse(InlineParserState state) {
            Scanner scanner = state.scanner();
            Position start = scanner.position();
            if (Character.isLetterOrDigit(scanner.peekPreviousCodePoint())
                    || !(scanner.next("http:") || scanner.next("https:") || scanner.next("mailto:"))) {
                return ParsedInline.none();
            }
            Position rest = scanner.position();
            int length = scanner.match(c -> c > ' ' && !Character.isWhitespace(c) && NOT_IN_A_URL.indexOf(c) < 0);
            String written = scanner.getSource(rest, scanner.position()).getContent();
            while (length > 0 && NOT_AT_ITS_END.indexOf(written.charAt(length - 1)) >= 0) {
                length--;
            }
            if (length == 0) {
                return ParsedInline.none();
            }
            scanner.setPosition(rest);
            for (int i = 0; i < length; i++) {
                scanner.next();
            }
            return ParsedInline.of(new BareUrl(scanner.getSource(start, scanner.position()).getContent()),
                    scanner.position());
        }
    }
}
