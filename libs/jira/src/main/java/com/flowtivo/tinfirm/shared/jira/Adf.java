package com.flowtivo.tinfirm.shared.jira;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.commonmark.ext.gfm.strikethrough.Strikethrough;
import org.commonmark.ext.gfm.tables.TableBlock;
import org.commonmark.ext.gfm.tables.TableCell;
import org.commonmark.node.BlockQuote;
import org.commonmark.node.BulletList;
import org.commonmark.node.Code;
import org.commonmark.node.Emphasis;
import org.commonmark.node.FencedCodeBlock;
import org.commonmark.node.HardLineBreak;
import org.commonmark.node.Heading;
import org.commonmark.node.Image;
import org.commonmark.node.Link;
import org.commonmark.node.ListBlock;
import org.commonmark.node.ListItem;
import org.commonmark.node.Node;
import org.commonmark.node.OrderedList;
import org.commonmark.node.Paragraph;
import org.commonmark.node.SoftLineBreak;
import org.commonmark.node.StrongEmphasis;
import org.commonmark.node.Text;
import org.commonmark.node.ThematicBreak;
import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.text.Markdown;
import com.flowtivo.tinfirm.shared.text.Markdown.BareUrl;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Converts between the Atlassian Document Format (ADF), the JSON that Jira Cloud's REST API v3 returns and accepts
 * for descriptions and comments, and the Markdown that tools read and write (the package 3 contract, §5.4: a
 * {@code get} reads an issue as Markdown, a {@code comment} writes Markdown as ADF). A body in the system's markup is
 * the document as JSON text, as a Jira Data Center body is wiki markup. Both directions cover the common subset:
 * headings, bold, italic, strikethrough, code spans, code blocks, bullet, numbered and task lists, links, quotes,
 * rules and simple tables; reading also mentions, emoji, dates, statuses, panels, expands and the names of attached
 * media. What a direction cannot convert keeps its text, so nothing is lost; inside code
 * nothing is converted. A body that is not a document (plain text, or JSON of another shape) is read as text.
 */
public final class Adf {

    private static final JsonMapper MAPPER = JsonMapper.builder().build();

    /** A Jira Cloud mention in wiki markup, as the v2 API shows it: {@code [~accountid:5b10a...]}. */
    private static final String WIKI_MENTION = "[~accountid:";

    /** The state in front of a task: {@code [x] } or {@code [ ] }. */
    private static final Pattern TASK_STATE = Pattern.compile("^\\[([ xX])]\\s+");

    private Adf() {
    }

    // ---- Reading: ADF to Markdown ----------------------------------------------------------------------------------

    /**
     * A body of Jira Cloud as Markdown: an ADF document converted, anything else (plain text, JSON of another shape)
     * as it is; null and blank give null.
     */
    public static @Nullable String toMarkdown(@Nullable String body) {
        if (body == null || body.isBlank()) {
            return null;
        }
        JsonNode node = parse(body);
        if (node == null || !isDocument(node)) {
            String text = node != null && node.isString() ? node.stringValue() : body;
            return text.isBlank() ? null : text.strip();
        }
        String markdown = String.join("\n", blocks(node.get("content"))).strip();
        return markdown.isEmpty() ? null : markdown;
    }

    /** Whether the body is an ADF document: a JSON object of type {@code doc}. */
    public static boolean isDocument(@Nullable String body) {
        JsonNode node = body != null ? parse(body) : null;
        return node != null && isDocument(node);
    }

    /** Whether the body mentions the account: a {@code mention} node with its id, or {@code [~accountid:...]}. */
    public static boolean mentions(String body, String accountId) {
        JsonNode node = parse(body);
        if (node == null || !isDocument(node)) {
            return body.toLowerCase(Locale.ROOT).contains(WIKI_MENTION + accountId.toLowerCase(Locale.ROOT) + "]");
        }
        return any(node, candidate -> "mention".equals(type(candidate))
                && accountId.equalsIgnoreCase(attribute(candidate, "id")));
    }

    /** The account ids an ADF document mentions ({@code mention} nodes), lower case; none for another body. */
    public static java.util.Set<String> mentionIds(String body) {
        java.util.Set<String> ids = new java.util.LinkedHashSet<>();
        JsonNode node = parse(body);
        if (node != null && isDocument(node)) {
            any(node, candidate -> {
                String id = "mention".equals(type(candidate)) ? attribute(candidate, "id") : null;
                if (id != null && !id.isBlank()) {
                    ids.add(id.toLowerCase(Locale.ROOT));
                }
                return false;
            });
        }
        return ids;
    }

    private static boolean isDocument(JsonNode node) {
        return node.isObject() && "doc".equals(type(node));
    }

    /** The lines of the blocks, each block followed by a blank line. */
    private static List<String> blocks(@Nullable JsonNode content) {
        List<String> out = new ArrayList<>();
        if (content == null || !content.isArray()) {
            return out;
        }
        for (JsonNode node : content) {
            List<String> lines = block(node);
            if (lines.isEmpty()) {
                continue;
            }
            out.addAll(lines);
            out.add("");
        }
        while (!out.isEmpty() && out.getLast().isEmpty()) {
            out.removeLast();
        }
        return out;
    }

    /** One block as Markdown lines. Unknown nodes give their children, or their text. */
    private static List<String> block(JsonNode node) {
        String type = type(node);
        List<String> out = new ArrayList<>();
        switch (type) {
            case "paragraph" -> out.addAll(lines(inline(node.get("content"))));
            case "heading" -> {
                int level = Math.clamp(integer(node.path("attrs"), "level", 1), 1, 6);
                out.add("#".repeat(level) + " " + inline(node.get("content")).replace('\n', ' '));
            }
            case "bulletList", "orderedList", "taskList", "decisionList" -> out.addAll(list(node));
            case "codeBlock" -> {
                String code = inline(node.get("content"));
                String fence = code.contains("```") ? "~~~~" : "```";
                out.add(fence + safeLanguage(attribute(node, "language")));
                out.addAll(lines(code));
                out.add(fence);
            }
            case "blockquote", "panel" -> blocks(node.get("content")).forEach(line -> out.add(line.isEmpty() ? ">"
                    : "> " + line));
            case "rule" -> out.add("---");
            case "table" -> out.addAll(table(node));
            case "expand", "nestedExpand" -> {
                String title = attribute(node, "title");
                if (title != null && !title.isBlank()) {
                    out.add("**" + title.strip() + "**");
                    out.add("");
                }
                out.addAll(blocks(node.get("content")));
            }
            case "mediaSingle", "mediaGroup" -> {
                JsonNode media = node.get("content");
                if (media != null && media.isArray()) {
                    media.forEach(child -> out.add(mediaName(child)));
                }
            }
            case "media", "mediaInline" -> out.add(mediaName(node));
            case "blockCard", "embedCard" -> {
                String url = attribute(node, "url");
                out.add(url != null ? "<" + url + ">" : "[card]");
            }
            case "extension", "bodiedExtension", "multiBodiedExtension" -> {
                out.addAll(blocks(node.get("content")));
                if (out.isEmpty()) {
                    out.add("[extension]");
                }
            }
            default -> {
                JsonNode content = node.get("content");
                if (content != null && content.isArray() && !content.isEmpty()) {
                    out.addAll(content.get(0).has("content") || isBlockType(type(content.get(0)))
                            ? blocks(content) : lines(inline(content)));
                }
                else {
                    JsonNode text = node.get("text");
                    if (text != null && text.isString()) {
                        out.addAll(lines(text.stringValue()));
                    }
                }
            }
        }
        return out;
    }

    private static boolean isBlockType(String type) {
        return switch (type) {
            case "paragraph", "heading", "bulletList", "orderedList", "taskList", "decisionList", "codeBlock",
                    "blockquote", "panel", "rule", "table", "expand", "nestedExpand", "mediaSingle", "mediaGroup",
                    "blockCard", "embedCard", "layoutSection", "layoutColumn" -> true;
            default -> false;
        };
    }

    /** {@code [attachment: alt]}, or {@code [attachment]} without a name. */
    private static String mediaName(JsonNode media) {
        String alt = attribute(media, "alt");
        return alt != null && !alt.isBlank() ? "[attachment: " + alt.strip() + "]" : "[attachment]";
    }

    /** A list: each item with its marker, nested blocks indented by the marker's width. */
    private static List<String> list(JsonNode list) {
        List<String> out = new ArrayList<>();
        JsonNode items = list.get("content");
        if (items == null || !items.isArray()) {
            return out;
        }
        String type = type(list);
        boolean inlineItems = "taskList".equals(type) || "decisionList".equals(type);
        for (JsonNode item : items) {
            String itemType = type(item);
            if (inlineItems && ("taskList".equals(itemType) || "decisionList".equals(itemType))) {
                // A nested task list is a child of the list itself, not of an item.
                list(item).forEach(line -> out.add("  " + line));
                continue;
            }
            String marker = switch (type) {
                case "orderedList" -> "1. ";
                case "taskList" -> "DONE".equals(attribute(item, "state")) ? "- [x] " : "- [ ] ";
                default -> "- ";
            };
            // Task and decision items hold inline content; list items hold blocks.
            List<String> lines = inlineItems ? lines(inline(item.get("content"))) : itemBlocks(item.get("content"));
            if (lines.isEmpty()) {
                out.add(marker.strip());
                continue;
            }
            String indent = " ".repeat(marker.length());
            out.add(marker + lines.getFirst());
            for (int i = 1; i < lines.size(); i++) {
                out.add(lines.get(i).isEmpty() ? "" : indent + lines.get(i));
            }
        }
        return out;
    }

    /** The blocks of a list item: as {@link #blocks}, but a nested list follows its paragraph without a blank line. */
    private static List<String> itemBlocks(@Nullable JsonNode content) {
        List<String> out = new ArrayList<>();
        if (content == null || !content.isArray()) {
            return out;
        }
        boolean afterList = false;
        for (JsonNode node : content) {
            List<String> lines = block(node);
            if (lines.isEmpty()) {
                continue;
            }
            boolean list = switch (type(node)) {
                case "bulletList", "orderedList", "taskList", "decisionList" -> true;
                default -> false;
            };
            if (!out.isEmpty() && !list && !afterList) {
                out.add("");
            }
            out.addAll(lines);
            afterList = list;
        }
        return out;
    }

    /** A table with its first row as the header; a cell's blocks are joined by a space, {@code |} escaped. */
    private static List<String> table(JsonNode table) {
        List<String> out = new ArrayList<>();
        JsonNode rows = table.get("content");
        if (rows == null || !rows.isArray()) {
            return out;
        }
        boolean first = true;
        for (JsonNode row : rows) {
            JsonNode cells = row.get("content");
            if (cells == null || !cells.isArray()) {
                continue;
            }
            List<String> texts = new ArrayList<>();
            for (JsonNode cell : cells) {
                String text = String.join(" ", blocks(cell.get("content")).stream().filter(line -> !line.isEmpty())
                    .toList());
                texts.add(text.replace("|", "\\|"));
            }
            out.add("| " + String.join(" | ", texts) + " |");
            if (first) {
                out.add("|" + " --- |".repeat(texts.size()));
                first = false;
            }
        }
        return out;
    }

    /** The inline content as Markdown; hard breaks are newlines. */
    private static String inline(@Nullable JsonNode content) {
        if (content == null || !content.isArray()) {
            return "";
        }
        StringBuilder out = new StringBuilder();
        List<JsonNode> nodes = merged(content);
        for (JsonNode node : nodes) {
            switch (type(node)) {
                case "text" -> out.append(marked(text(node), node.get("marks")));
                case "hardBreak" -> out.append('\n');
                case "mention" -> {
                    String text = attribute(node, "text");
                    String id = attribute(node, "id");
                    out.append(text != null && !text.isBlank() ? (text.startsWith("@") ? text : "@" + text)
                            : "@" + Objects.requireNonNullElse(id, "someone"));
                }
                case "emoji" -> {
                    String text = attribute(node, "text");
                    out.append(text != null && !text.isBlank() ? text
                            : Objects.requireNonNullElse(attribute(node, "shortName"), ""));
                }
                case "inlineCard" -> {
                    String url = attribute(node, "url");
                    out.append(url != null ? "<" + url + ">" : "[card]");
                }
                case "date" -> out.append(date(attribute(node, "timestamp")));
                case "status" -> out.append("**").append(Objects.requireNonNullElse(attribute(node, "text"), ""))
                    .append("**");
                case "inlineExtension" -> out.append("[extension]");
                default -> {
                    JsonNode children = node.get("content");
                    if (children != null && children.isArray()) {
                        out.append(inline(children));
                    }
                    else {
                        out.append(text(node));
                    }
                }
            }
        }
        return out.toString();
    }

    /** Adjacent text nodes with the same marks as one, so a bold run is not opened and closed in the middle. */
    private static List<JsonNode> merged(JsonNode content) {
        List<JsonNode> nodes = new ArrayList<>();
        for (JsonNode node : content) {
            if ("text".equals(type(node)) && !nodes.isEmpty() && "text".equals(type(nodes.getLast()))
                    && Objects.equals(marks(nodes.getLast()), marks(node))) {
                ObjectNode joined = (ObjectNode) nodes.getLast().deepCopy();
                joined.put("text", text(nodes.getLast()) + text(node));
                nodes.set(nodes.size() - 1, joined);
            }
            else {
                nodes.add(node);
            }
        }
        return nodes;
    }

    private static @Nullable JsonNode marks(JsonNode node) {
        JsonNode marks = node.get("marks");
        return marks != null && marks.isArray() && !marks.isEmpty() ? marks : null;
    }

    /** The text with its marks as Markdown: code wins; else emphasis inside a link. */
    private static String marked(String text, @Nullable JsonNode marks) {
        if (text.isEmpty() || marks == null || !marks.isArray()) {
            return text;
        }
        String href = null;
        boolean code = false;
        boolean strong = false;
        boolean em = false;
        boolean strike = false;
        for (JsonNode mark : marks) {
            switch (type(mark)) {
                case "code" -> code = true;
                case "strong" -> strong = true;
                case "em" -> em = true;
                case "strike" -> strike = true;
                case "link" -> href = attribute(mark, "href");
                default -> {
                }
            }
        }
        String result = code ? codeSpan(text) : text;
        if (!code) {
            if (em) {
                result = wrap(result, "*");
            }
            if (strong) {
                result = wrap(result, "**");
            }
            if (strike) {
                result = wrap(result, "~~");
            }
        }
        if (href != null && !href.isBlank()) {
            result = result.equals(href) ? "<" + href + ">" : "[" + result + "](" + href + ")";
        }
        return result;
    }

    /** The marker around the text, outside its leading and trailing whitespace. */
    private static String wrap(String text, String marker) {
        int start = 0;
        int end = text.length();
        while (start < end && Character.isWhitespace(text.charAt(start))) {
            start++;
        }
        while (end > start && Character.isWhitespace(text.charAt(end - 1))) {
            end--;
        }
        if (start == end) {
            return text;
        }
        return text.substring(0, start) + marker + text.substring(start, end) + marker + text.substring(end);
    }

    /**
     * A Markdown code span that holds {@code text}: its fence is one backtick longer than the longest run of
     * backticks in the text, so no run inside can close it, and a space keeps a backtick at either end apart from it.
     */
    static String codeSpan(String text) {
        int longest = 0;
        int run = 0;
        for (int i = 0; i < text.length(); i++) {
            run = text.charAt(i) == '`' ? run + 1 : 0;
            longest = Math.max(longest, run);
        }
        String fence = "`".repeat(longest + 1);
        String padding = text.startsWith("`") || text.endsWith("`") ? " " : "";
        return fence + padding + text + padding + fence;
    }

    /** A {@code date} node's timestamp (milliseconds) as an ISO date; the text as it is when it is not one. */
    private static String date(@Nullable String timestamp) {
        if (timestamp == null) {
            return "";
        }
        try {
            return Instant.ofEpochMilli(Long.parseLong(timestamp.strip())).atOffset(ZoneOffset.UTC).toLocalDate()
                .toString();
        }
        catch (NumberFormatException ex) {
            return timestamp;
        }
    }

    // ---- Writing: Markdown to ADF ----------------------------------------------------------------------------------

    /** Markdown as an ADF document, as JSON text; null and blank give an empty document. */
    public static String fromMarkdown(@Nullable String markdown) {
        return document(markdown == null ? List.of() : blocksOf(Markdown.parse(markdown))).toString();
    }

    /**
     * The document a body is: the ADF it holds, or a document with the text as one paragraph when it is not ADF (a
     * plain text keeps its lines as hard breaks).
     */
    public static ObjectNode documentOf(String body) {
        JsonNode node = parse(body);
        if (node != null && isDocument(node)) {
            return (ObjectNode) node;
        }
        if (body.isBlank()) {
            return document(List.of());
        }
        ObjectNode paragraph = node("paragraph");
        for (String line : lines(body.strip())) {
            ArrayNode content = (ArrayNode) paragraph.get("content");
            if (!content.isEmpty()) {
                content.add(MAPPER.createObjectNode().put("type", "hardBreak"));
            }
            if (!line.isBlank()) {
                content.add(text(line.strip(), List.of()));
            }
        }
        return document(List.of(paragraph));
    }

    /**
     * A bold label in front of a document, e.g. {@code Tinfirm:} before a note: on the first line of a leading
     * paragraph, else as a paragraph of its own before the first block.
     */
    public static String withLabel(String label, String body) {
        ObjectNode document = documentOf(body);
        ArrayNode content = (ArrayNode) document.get("content");
        ObjectNode strong = text(label, List.of(mark("strong")));
        if (!content.isEmpty() && "paragraph".equals(type(content.get(0)))) {
            ObjectNode first = (ObjectNode) content.get(0);
            ArrayNode inline = first.has("content") && first.get("content").isArray()
                    ? (ArrayNode) first.get("content") : first.putArray("content");
            inline.insert(0, text(" ", List.of()));
            inline.insert(0, strong);
        }
        else {
            ObjectNode paragraph = MAPPER.createObjectNode().put("type", "paragraph");
            paragraph.putArray("content").add(strong);
            content.insert(0, paragraph);
        }
        return document.toString();
    }

    static ObjectNode document(List<ObjectNode> content) {
        ObjectNode document = MAPPER.createObjectNode();
        document.put("version", 1);
        document.put("type", "doc");
        ArrayNode blocks = document.putArray("content");
        content.forEach(blocks::add);
        return document;
    }

    /** The children of a Markdown block as ADF blocks. */
    private static List<ObjectNode> blocksOf(Node parent) {
        List<ObjectNode> out = new ArrayList<>();
        for (Node block : Markdown.children(parent)) {
            out.add(switch (block) {
                case Heading heading -> heading(heading);
                case FencedCodeBlock code -> codeBlock(code);
                case BlockQuote quote -> node("blockquote", contents(quote));
                case ListBlock list -> isTaskList(list) ? taskList(list) : list(list);
                case TableBlock table -> tableOf(table);
                case ThematicBreak _ -> MAPPER.createObjectNode().put("type", "rule");
                default -> paragraph(block, List.of());
            });
        }
        return out;
    }

    /**
     * The blocks of a quote or a list item, which hold paragraphs, lists and code only: a heading becomes a bold
     * paragraph, a rule and a table their text, a quote its blocks, a checklist bullets. One without text gets an empty
     * paragraph, as neither may be empty and an item may not start with a list.
     */
    private static List<ObjectNode> contents(Node container) {
        List<ObjectNode> out = new ArrayList<>();
        for (Node block : Markdown.children(container)) {
            switch (block) {
                case Heading heading -> out.add(paragraph(heading, List.of(mark("strong"))));
                case FencedCodeBlock code -> out.add(codeBlock(code));
                case BlockQuote quote -> out.addAll(contents(quote));
                case ListBlock list -> out.add(list(list));
                case TableBlock table -> out.add(textParagraph(String.join("\n", table(tableOf(table)))));
                case ThematicBreak _ -> out.add(textParagraph("---"));
                default -> out.add(paragraph(block, List.of()));
            }
        }
        if (out.isEmpty() || container instanceof ListItem && container.getFirstChild() instanceof ListBlock) {
            out.addFirst(node("paragraph"));
        }
        return out;
    }

    private static ObjectNode heading(Heading heading) {
        ObjectNode node = MAPPER.createObjectNode().put("type", "heading");
        node.putObject("attrs").put("level", heading.getLevel());
        inline(heading, List.of(), node.putArray("content"));
        return node;
    }

    /** A paragraph whose lines are separated by hard breaks. */
    private static ObjectNode paragraph(Node block, List<ObjectNode> marks) {
        ObjectNode node = node("paragraph");
        inline(block, marks, (ArrayNode) node.get("content"));
        return node;
    }

    private static ObjectNode textParagraph(String text) {
        return node("paragraph", List.of(text(text, List.of())));
    }

    private static ObjectNode codeBlock(FencedCodeBlock block) {
        ObjectNode node = MAPPER.createObjectNode().put("type", "codeBlock");
        String language = Markdown.language(block);
        if (!language.isEmpty()) {
            node.putObject("attrs").put("language", language);
        }
        ArrayNode content = node.putArray("content");
        String code = Markdown.code(block);
        if (!code.isEmpty()) {
            content.add(text(code, List.of()));
        }
        return node;
    }

    private static ObjectNode tableOf(TableBlock table) {
        ObjectNode node = MAPPER.createObjectNode().put("type", "table");
        node.putObject("attrs").put("isNumberColumnEnabled", false).put("layout", "default");
        ArrayNode rows = node.putArray("content");
        for (List<TableCell> row : Markdown.rows(table)) {
            ArrayNode cells = rows.addObject().put("type", "tableRow").putArray("content");
            for (TableCell cell : row) {
                ObjectNode cellNode = cells.addObject().put("type", cell.isHeader() ? "tableHeader" : "tableCell");
                cellNode.putObject("attrs");
                cellNode.putArray("content").add(paragraph(cell, List.of()));
            }
        }
        return node;
    }

    private static ObjectNode list(ListBlock list) {
        boolean ordered = list instanceof OrderedList;
        ObjectNode node = MAPPER.createObjectNode().put("type", ordered ? "orderedList" : "bulletList");
        if (ordered) {
            node.putObject("attrs").put("order", 1);
        }
        ArrayNode items = node.putArray("content");
        Markdown.children(list).forEach(item -> items.add(node("listItem", contents(item))));
        return node;
    }

    /** Whether every item, the nested ones too, is one line of text with a task's state in front. */
    private static boolean isTaskList(ListBlock list) {
        return list instanceof BulletList && Markdown.children(list).stream().allMatch(item -> {
            List<Node> blocks = Markdown.children(item);
            return !blocks.isEmpty() && blocks.getFirst() instanceof Paragraph task
                    && task.getFirstChild() instanceof Text text && TASK_STATE.matcher(text.getLiteral()).find()
                    && blocks.stream().skip(1)
                        .allMatch(block -> block instanceof ListBlock nested && isTaskList(nested));
        });
    }

    /** A checklist; a nested one is a child of the list itself, after the item it belongs to. */
    private static ObjectNode taskList(ListBlock list) {
        ObjectNode node = MAPPER.createObjectNode().put("type", "taskList");
        node.putObject("attrs").put("localId", UUID.randomUUID().toString());
        ArrayNode items = node.putArray("content");
        for (Node item : Markdown.children(list)) {
            Text text = (Text) item.getFirstChild().getFirstChild();
            Matcher state = TASK_STATE.matcher(text.getLiteral());
            boolean done = state.find() && !state.group(1).isBlank();
            text.setLiteral(state.replaceFirst(""));
            ObjectNode task = items.addObject().put("type", "taskItem");
            task.putObject("attrs").put("localId", UUID.randomUUID().toString()).put("state", done ? "DONE" : "TODO");
            inline(item.getFirstChild(), List.of(), task.putArray("content"));
            Markdown.children(item).stream().skip(1).forEach(nested -> items.add(taskList((ListBlock) nested)));
        }
        return node;
    }

    /** The inline nodes of a paragraph, a heading, a table's cell or an effect, with the marks around them. */
    private static void inline(Node parent, List<ObjectNode> marks, ArrayNode out) {
        for (Node node : Markdown.children(parent)) {
            switch (node) {
                case Text text when !text.getLiteral().isEmpty() -> out.add(text(text.getLiteral(), marks));
                case Code code -> out.add(text(code.getLiteral(), with(marks.stream().filter(Adf::isLink).toList(),
                        mark("code"))));
                case BareUrl url -> out.add(text(url.url(), marks.stream().anyMatch(Adf::isLink) ? marks
                        : with(marks, link(url.url()))));
                case Image image when !Markdown.isWebLink(image.getDestination()) -> out.add(text("!["
                        + Markdown.plainText(image) + "](" + image.getDestination() + ")", marks));
                case Image image -> out.add(text(label(image, image.getDestination()), with(marks,
                        link(image.getDestination()))));
                case Link link when !Markdown.isWebLink(link.getDestination()) -> {
                    out.add(text("[", marks));
                    inline(link, marks, out);
                    out.add(text("](" + link.getDestination() + ")", marks));
                }
                case Link link when link.getFirstChild() == null -> out.add(text(link.getDestination(),
                        with(marks, link(link.getDestination()))));
                case Link link -> inline(link, with(marks, link(link.getDestination())), out);
                case Emphasis emphasis -> inline(emphasis, with(marks, mark("em")), out);
                case StrongEmphasis strong -> inline(strong, with(marks, mark("strong")), out);
                case Strikethrough strikethrough -> inline(strikethrough, with(marks, mark("strike")), out);
                case SoftLineBreak _, HardLineBreak _ -> out.addObject().put("type", "hardBreak");
                default -> {
                }
            }
        }
    }

    private static String label(Node node, String fallback) {
        String label = Markdown.plainText(node);
        return label.isBlank() ? fallback : label;
    }

    private static ObjectNode node(String type) {
        return node(type, List.of());
    }

    private static ObjectNode node(String type, List<ObjectNode> content) {
        ObjectNode node = MAPPER.createObjectNode().put("type", type);
        node.putArray("content").addAll(content);
        return node;
    }

    /** The marks with another, each type once. */
    private static List<ObjectNode> with(List<ObjectNode> marks, ObjectNode mark) {
        List<ObjectNode> result = new ArrayList<>();
        for (ObjectNode existing : marks) {
            if (!type(existing).equals(type(mark))) {
                result.add(existing);
            }
        }
        result.add(mark);
        return List.copyOf(result);
    }

    private static ObjectNode mark(String type) {
        return MAPPER.createObjectNode().put("type", type);
    }

    private static boolean isLink(ObjectNode mark) {
        return "link".equals(type(mark));
    }

    private static ObjectNode link(String href) {
        ObjectNode mark = mark("link");
        mark.putObject("attrs").put("href", href);
        return mark;
    }

    private static ObjectNode text(String text, List<ObjectNode> marks) {
        ObjectNode node = MAPPER.createObjectNode().put("type", "text").put("text", text);
        if (!marks.isEmpty()) {
            ArrayNode array = node.putArray("marks");
            marks.forEach(array::add);
        }
        return node;
    }

    // ---- Shared ----------------------------------------------------------------------------------------------------

    static @Nullable JsonNode parse(String text) {
        String trimmed = text.strip();
        if (!trimmed.startsWith("{") && !trimmed.startsWith("\"")) {
            return null;
        }
        try {
            return MAPPER.readTree(trimmed);
        }
        catch (JacksonException ex) {
            return null;
        }
    }

    private static boolean any(JsonNode node, Predicate<JsonNode> test) {
        if (test.test(node)) {
            return true;
        }
        JsonNode content = node.get("content");
        if (content != null && content.isArray()) {
            for (JsonNode child : content) {
                if (any(child, test)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static String type(@Nullable JsonNode node) {
        String type = node != null ? JiraJson.text(node, "type") : null;
        return type != null ? type : "";
    }

    private static String text(JsonNode node) {
        String text = JiraJson.text(node, "text");
        return text != null ? text : "";
    }

    private static @Nullable String attribute(JsonNode node, String name) {
        JsonNode attrs = node.get("attrs");
        if (attrs == null || !attrs.isObject()) {
            return null;
        }
        JsonNode value = attrs.get(name);
        if (value == null || value.isNull()) {
            return null;
        }
        return value.isString() ? value.stringValue() : value.asString();
    }

    private static int integer(JsonNode node, String field, int fallback) {
        return JiraJson.integer(node, field, fallback);
    }

    private static String safeLanguage(@Nullable String language) {
        return language != null && language.matches("[\\w+#.-]{1,30}") ? language.toLowerCase(Locale.ROOT) : "";
    }

    private static List<String> lines(String text) {
        return new ArrayList<>(List.of(text.replace("\r\n", "\n").replace('\r', '\n').split("\n", -1)));
    }
}
