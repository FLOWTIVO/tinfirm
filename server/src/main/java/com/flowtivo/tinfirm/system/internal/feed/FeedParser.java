package com.flowtivo.tinfirm.system.internal.feed;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamException;
import javax.xml.stream.XMLStreamReader;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.system.Feeds;

import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads a feed's document (ADR-0129): RSS 2.0 ({@code <rss><channel><item>}), RSS 1.0 ({@code <rdf:RDF>} with
 * {@code <item>}s beside its {@code <channel>}), Atom 1.0 ({@code <feed><entry>}) and JSON Feed 1.x (an object whose
 * {@code version} is {@code https://jsonfeed.org/version/1…}). XML is read with the JDK's own StAX reader, without a
 * DTD and without external entities: a document with a {@code DOCTYPE} is refused before anything of it is read, so
 * that no entity expands and no file or URL is fetched (XXE). At most 64 levels deep and {@value #MAX_NODES} elements,
 * and its first {@link Feeds#MAX_ITEMS} items in the document's order. Texts are plain ({@link FeedText}), cut to the
 * webhook mapping's limits: an id or a link 2000, a title 500, an author or a category 200, a summary 20 000.
 */
public final class FeedParser {

    static final String ATOM = "http://www.w3.org/2005/Atom";

    static final String RSS_1 = "http://purl.org/rss/1.0/";

    static final String RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

    static final String DC = "http://purl.org/dc/elements/1.1/";

    static final String CONTENT = "http://purl.org/rss/1.0/modules/content/";

    static final int MAX_DEPTH = 64;

    static final int MAX_NODES = 200_000;

    static final int ID = 2000;

    static final int LINK = 2000;

    static final int TITLE = 500;

    static final int AUTHOR = 200;

    static final int CATEGORY = 200;

    static final int CATEGORIES = 20;

    static final int SUMMARY = 20_000;

    /** The xhtml elements that start and end a line, as {@link FeedText#fromHtml} breaks at their end. */
    private static final Set<String> BLOCKS = Set.of("p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote",
            "pre", "tr", "table", "ul", "ol", "section", "article");

    /** The xhtml elements whose content is never text, as {@link FeedText#fromHtml} drops them. */
    private static final Set<String> HIDDEN = Set.of("script", "style");

    /** JSON Feed's documents: at most 32 levels deep, as a webhook's body. */
    private static final JsonMapper JSON = JsonMapper.builder(JsonFactory.builder()
        .streamReadConstraints(StreamReadConstraints.builder().maxNestingDepth(32).build())
        .build()).build();

    private FeedParser() {
    }

    /** Why a document is not read as a feed: said in words, for the system's last read and its test. */
    public static final class NotAFeed extends Exception {

        private static final long serialVersionUID = 1L;

        NotAFeed(String message) {
            super(message, null, false, false);
        }
    }

    /**
     * The feed the document holds.
     *
     * @param url the feed's URL, against which relative links are resolved
     * @throws NotAFeed for a document that is not one of the four formats, or that cannot be read
     */
    public static Feeds.Feed parse(byte[] document, String url) throws NotAFeed {
        int start = 0;
        if (document.length >= 3 && (document[0] & 0xFF) == 0xEF && (document[1] & 0xFF) == 0xBB
                && (document[2] & 0xFF) == 0xBF) {
            start = 3;
        }
        while (start < document.length && Character.isWhitespace(document[start])) {
            start++;
        }
        if (start >= document.length) {
            throw new NotAFeed("The document is empty");
        }
        if (document[start] == '{') {
            return json(document, url);
        }
        // XML: the reader finds the encoding in a byte order mark or the declaration.
        return xml(document, url);
    }

    // ---- XML ---------------------------------------------------------------------------------------------------------

    /**
     * An element: its namespace and name, its attributes by local name, its own text, its children, and where in its
     * own text each child stands ({@code at}, an offset per child), so that mixed content reads in document order.
     */
    record Node(String ns, String name, Map<String, String> attributes, StringBuilder text, List<Node> children,
            List<Integer> at) {

        boolean is(String namespace, String local) {
            return name.equals(local) && ns.equals(namespace);
        }

        /** The first child of that name in any of the namespaces. */
        @Nullable Node child(String local, String... namespaces) {
            for (Node child : children) {
                if (child.name.equals(local) && in(child.ns, namespaces)) {
                    return child;
                }
            }
            return null;
        }

        List<Node> all(String local, String... namespaces) {
            List<Node> found = new ArrayList<>();
            for (Node child : children) {
                if (child.name.equals(local) && in(child.ns, namespaces)) {
                    found.add(child);
                }
            }
            return found;
        }

        /** Its own text, stripped; null for none. */
        @Nullable String own() {
            String value = text.toString().strip();
            return value.isEmpty() ? null : value;
        }

        /**
         * The text of its content in document order, as {@link FeedText#fromHtml} reads markup: an xhtml construct's.
         * A block starts and ends a line, a list item is a line that begins with {@code - }, a {@code br} breaks the
         * line, a script or a style goes with its content, and any other element's text runs on with its neighbours'.
         */
        String deep() {
            StringBuilder out = new StringBuilder();
            content(out, -1);
            return out.toString();
        }

        /** Its content into {@code out}; {@code item}: where a list item's marker ended, if its content begins there. */
        private void content(StringBuilder out, int item) {
            int from = 0;
            for (int index = 0; index < children.size(); index++) {
                int to = at.get(index);
                out.append(text, from, to);
                from = to;
                children.get(index).markup(out, item);
            }
            out.append(text, from, text.length());
        }

        private void markup(StringBuilder out, int item) {
            String tag = name.toLowerCase(Locale.ROOT);
            if (HIDDEN.contains(tag)) {
                return;
            }
            if (tag.equals("li")) {
                line(out);
                int start = out.length();
                out.append("- ");
                content(out, out.length());
                if (out.substring(start).strip().equals("-")) {
                    // An empty item is no line.
                    out.setLength(start);
                }
                return;
            }
            boolean block = BLOCKS.contains(tag);
            if (block && out.length() != item) {
                // A block that begins a list item runs on from its marker.
                line(out);
            }
            content(out, item);
            if (block) {
                line(out);
            }
            else if (tag.equals("br")) {
                out.append('\n');
            }
        }

        /** A line break, unless the text so far ends one. */
        private static void line(StringBuilder out) {
            if (!out.isEmpty() && out.charAt(out.length() - 1) != '\n') {
                out.append('\n');
            }
        }

        private static boolean in(String ns, String... namespaces) {
            for (String namespace : namespaces) {
                if (namespace.equals(ns)) {
                    return true;
                }
            }
            return false;
        }
    }

    private static Feeds.Feed xml(byte[] document, String url) throws NotAFeed {
        Node root = tree(document);
        if (root.name.equals("rss") && root.ns.isEmpty()) {
            Node channel = root.child("channel", "");
            if (channel == null) {
                throw new NotAFeed("The RSS document has no <channel>");
            }
            List<Feeds.Item> items = new ArrayList<>();
            for (Node item : channel.all("item", "")) {
                add(items, rssItem(item, url));
            }
            return new Feeds.Feed("RSS 2.0", title(text(channel.child("title", ""))),
                    link(text(channel.child("link", "")), url), items);
        }
        if (root.is(RDF, "RDF")) {
            Node channel = root.child("channel", RSS_1, "");
            List<Feeds.Item> items = new ArrayList<>();
            for (Node item : root.all("item", RSS_1, "")) {
                add(items, rssItem(item, url));
            }
            return new Feeds.Feed("RSS 1.0", channel != null ? title(text(channel.child("title", RSS_1, "")))
                    : null, channel != null ? link(text(channel.child("link", RSS_1, "")), url) : null, items);
        }
        if (root.is(ATOM, "feed")) {
            String author = atomAuthor(root);
            List<Feeds.Item> items = new ArrayList<>();
            for (Node entry : root.all("entry", ATOM)) {
                add(items, atomEntry(entry, author, url));
            }
            return new Feeds.Feed("Atom", title(atomText(root.child("title", ATOM))), atomLink(root, url),
                    items);
        }
        throw new NotAFeed("The document is not an RSS, Atom or JSON feed: its root is <" + cutName(root.name) + ">");
    }

    /** The document as a tree, read without a DTD; a {@code DOCTYPE} is refused. */
    static Node tree(byte[] document) throws NotAFeed {
        XMLInputFactory factory = XMLInputFactory.newDefaultFactory();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
        factory.setProperty(XMLInputFactory.IS_NAMESPACE_AWARE, true);
        factory.setProperty(XMLInputFactory.IS_COALESCING, true);
        XMLStreamReader reader = null;
        try {
            reader = factory.createXMLStreamReader(new ByteArrayInputStream(document));
            Deque<Node> open = new ArrayDeque<>();
            Node root = null;
            int nodes = 0;
            while (reader.hasNext()) {
                int event = reader.next();
                switch (event) {
                    case XMLStreamConstants.DTD -> throw new NotAFeed("A feed with a DOCTYPE is not read");
                    case XMLStreamConstants.START_ELEMENT -> {
                        if (open.size() >= MAX_DEPTH) {
                            throw new NotAFeed("The document is more than " + MAX_DEPTH + " levels deep");
                        }
                        if (++nodes > MAX_NODES) {
                            throw new NotAFeed("The document has more than " + MAX_NODES + " elements");
                        }
                        Map<String, String> attributes = new HashMap<>();
                        for (int index = 0; index < reader.getAttributeCount(); index++) {
                            attributes.putIfAbsent(reader.getAttributeLocalName(index),
                                    reader.getAttributeValue(index));
                        }
                        Node node = new Node(Objects.requireNonNullElse(reader.getNamespaceURI(), ""),
                                reader.getLocalName(), attributes, new StringBuilder(), new ArrayList<>(),
                                new ArrayList<>());
                        if (open.isEmpty()) {
                            root = node;
                        }
                        else {
                            Node parent = open.peek();
                            parent.children().add(node);
                            parent.at().add(parent.text().length());
                        }
                        open.push(node);
                    }
                    case XMLStreamConstants.END_ELEMENT -> open.pop();
                    case XMLStreamConstants.CHARACTERS, XMLStreamConstants.CDATA, XMLStreamConstants.SPACE -> {
                        if (!open.isEmpty()) {
                            open.peek().text().append(reader.getText());
                        }
                    }
                    case XMLStreamConstants.ENTITY_REFERENCE -> throw new NotAFeed("The document refers to the entity &"
                            + cutName(reader.getLocalName()) + "; which it does not declare");
                    default -> {
                        // Comments, processing instructions, the declaration.
                    }
                }
            }
            if (root == null) {
                throw new NotAFeed("The document has no element");
            }
            return root;
        }
        catch (XMLStreamException ex) {
            throw new NotAFeed("The document is not well-formed XML: " + firstLine(ex.getMessage()));
        }
        finally {
            if (reader != null) {
                try {
                    reader.close();
                }
                catch (XMLStreamException ex) {
                    // Nothing held.
                }
            }
        }
    }

    /** An RSS 2.0 or 1.0 item. */
    private static Feeds.@Nullable Item rssItem(Node item, String url) {
        String guid = text(item.child("guid", "", RSS_1));
        String about = item.attributes().get("about");
        String title = FeedText.line(FeedText.fromHtml(text(item.child("title", "", RSS_1))));
        String link = link(text(item.child("link", "", RSS_1)), url);
        if (link == null) {
            Node atomLink = item.child("link", ATOM);
            link = atomLink != null ? link(atomLink.attributes().get("href"), url) : null;
        }
        Node guidNode = item.child("guid", "", RSS_1);
        if (link == null && guid != null && guidNode != null
                && !"false".equalsIgnoreCase(guidNode.attributes().get("isPermaLink"))) {
            link = link(guid, url);
        }
        String summary = FeedText.fromHtml(text(item.child("description", "", RSS_1)));
        if (summary == null) {
            summary = FeedText.fromHtml(text(item.child("encoded", CONTENT)));
        }
        Instant published = FeedDates.parse(text(item.child("pubDate", "", RSS_1)));
        if (published == null) {
            published = FeedDates.parse(text(item.child("date", DC)));
        }
        Instant updated = FeedDates.parse(text(item.child("updated", ATOM)));
        String author = text(item.child("creator", DC));
        if (author == null) {
            author = text(item.child("author", "", RSS_1));
        }
        Set<String> categories = new LinkedHashSet<>();
        for (Node category : item.all("category", "", RSS_1)) {
            category(categories, text(category));
        }
        for (Node subject : item.all("subject", DC)) {
            category(categories, text(subject));
        }
        return item(guid != null ? guid : about, title, link, published, updated, author, summary, categories);
    }

    /** An Atom entry. */
    private static Feeds.@Nullable Item atomEntry(Node entry, @Nullable String feedAuthor, String url) {
        String summary = atomText(entry.child("summary", ATOM));
        if (summary == null) {
            Node content = entry.child("content", ATOM);
            summary = content != null && content.attributes().get("src") == null ? atomText(content) : null;
        }
        String author = atomAuthor(entry);
        Set<String> categories = new LinkedHashSet<>();
        for (Node category : entry.all("category", ATOM)) {
            String term = category.attributes().get("label");
            category(categories, term != null && !term.isBlank() ? term : category.attributes().get("term"));
        }
        return item(text(entry.child("id", ATOM)), FeedText.line(atomText(entry.child("title", ATOM))),
                atomLink(entry, url), FeedDates.parse(text(entry.child("published", ATOM))),
                FeedDates.parse(text(entry.child("updated", ATOM))), author != null ? author : feedAuthor, summary,
                categories);
    }

    /** An Atom text construct as plain text: {@code text} as it is, {@code html} read, {@code xhtml}'s words. */
    private static @Nullable String atomText(@Nullable Node node) {
        if (node == null) {
            return null;
        }
        String type = node.attributes().getOrDefault("type", "text").strip().toLowerCase(Locale.ROOT);
        return switch (type) {
            case "html", "text/html" -> FeedText.fromHtml(node.own());
            case "xhtml", "application/xhtml+xml" -> FeedText.plain(node.deep());
            default -> FeedText.plain(node.own());
        };
    }

    /** The first author's name of an Atom feed or entry. */
    private static @Nullable String atomAuthor(Node node) {
        Node author = node.child("author", ATOM);
        return author != null ? text(author.child("name", ATOM)) : null;
    }

    /** An Atom feed's or entry's page: its {@code alternate} link, else the first without a {@code rel}. */
    private static @Nullable String atomLink(Node node, String url) {
        String fallback = null;
        for (Node link : node.all("link", ATOM)) {
            String rel = link.attributes().get("rel");
            String href = link(link.attributes().get("href"), url);
            if (href == null) {
                continue;
            }
            if ("alternate".equals(rel)) {
                return href;
            }
            if (rel == null && fallback == null) {
                fallback = href;
            }
        }
        return fallback;
    }

    private static @Nullable String text(@Nullable Node node) {
        return node != null ? node.own() : null;
    }

    // ---- JSON Feed ---------------------------------------------------------------------------------------------------

    private static Feeds.Feed json(byte[] document, String url) throws NotAFeed {
        JsonNode root;
        try {
            root = JSON.readTree(document);
        }
        catch (JacksonException ex) {
            throw new NotAFeed("The document is not valid JSON: " + firstLine(ex.getOriginalMessage()));
        }
        if (root == null || !root.isObject()) {
            throw new NotAFeed("The JSON document is not an object");
        }
        String version = string(root, "version");
        if (version == null || !version.startsWith("https://jsonfeed.org/version/1")) {
            throw new NotAFeed("The JSON document is not a JSON Feed: its version is not https://jsonfeed.org/version/1");
        }
        String feedAuthor = jsonAuthor(root);
        List<Feeds.Item> items = new ArrayList<>();
        JsonNode list = root.get("items");
        if (list != null && list.isArray()) {
            for (JsonNode item : list) {
                if (!item.isObject()) {
                    continue;
                }
                String summary = FeedText.plain(string(item, "summary"));
                if (summary == null) {
                    summary = FeedText.plain(string(item, "content_text"));
                }
                if (summary == null) {
                    summary = FeedText.fromHtml(string(item, "content_html"));
                }
                String link = link(string(item, "url"), url);
                if (link == null) {
                    link = link(string(item, "external_url"), url);
                }
                Set<String> categories = new LinkedHashSet<>();
                JsonNode tags = item.get("tags");
                if (tags != null && tags.isArray()) {
                    for (JsonNode tag : tags) {
                        category(categories, tag.isString() ? tag.asString() : null);
                    }
                }
                String author = jsonAuthor(item);
                add(items, item(string(item, "id"), FeedText.line(FeedText.plain(string(item, "title"))), link,
                        FeedDates.parse(string(item, "date_published")), FeedDates.parse(string(item, "date_modified")),
                        author != null ? author : feedAuthor, summary, categories));
            }
        }
        return new Feeds.Feed("JSON Feed", title(string(root, "title")), link(string(root, "home_page_url"),
                url), items);
    }

    /** JSON Feed 1.1's first of {@code authors}, else 1.0's {@code author}. */
    private static @Nullable String jsonAuthor(JsonNode node) {
        JsonNode authors = node.get("authors");
        if (authors != null && authors.isArray() && !authors.isEmpty()) {
            return string(authors.get(0), "name");
        }
        JsonNode author = node.get("author");
        return author != null && author.isObject() ? string(author, "name") : null;
    }

    /** A string or a number as text, stripped; null for anything else. */
    private static @Nullable String string(@Nullable JsonNode node, String field) {
        JsonNode value = node != null ? node.get(field) : null;
        if (value == null || !(value.isString() || value.isNumber())) {
            return null;
        }
        String text = value.asString().strip();
        return text.isEmpty() ? null : text;
    }

    // ---- Items -------------------------------------------------------------------------------------------------------

    private static void add(List<Feeds.Item> items, Feeds.@Nullable Item item) {
        if (item != null && items.size() < Feeds.MAX_ITEMS) {
            items.add(item);
        }
    }

    private static void category(Set<String> categories, @Nullable String text) {
        String category = FeedText.line(text);
        if (category != null && categories.size() < CATEGORIES) {
            categories.add(FeedText.cut(category, CATEGORY));
        }
    }

    /**
     * The item with its texts cut; its id its own, else its link, else a SHA-256 of what it says. Null for an item
     * that says nothing at all.
     */
    static Feeds.@Nullable Item item(@Nullable String id, @Nullable String title, @Nullable String link,
            @Nullable Instant published, @Nullable Instant updated, @Nullable String author, @Nullable String summary,
            Set<String> categories) {
        String key = FeedText.line(id);
        if (key == null) {
            key = link;
        }
        if (key == null) {
            if (title == null && summary == null) {
                return null;
            }
            key = "sha256:" + sha256(Objects.toString(title, "") + "\n" + Objects.toString(summary, "") + "\n"
                    + Objects.toString(published, "") + "\n" + Objects.toString(updated, ""));
        }
        if (key.length() > ID) {
            key = "sha256:" + sha256(key);
        }
        String name = FeedText.line(author);
        return new Feeds.Item(key, title != null ? FeedText.cut(title, TITLE) : null, link, published, updated,
                name != null ? FeedText.cut(name, AUTHOR) : null, summary != null ? FeedText.cut(summary, SUMMARY)
                        : null, List.copyOf(categories));
    }

    /**
     * A feed's title: one line, cut as an item's, since it goes into the body of each of its items' deliveries; null
     * for none.
     */
    private static @Nullable String title(@Nullable String text) {
        String line = FeedText.line(text);
        return line != null ? FeedText.cut(line, TITLE) : null;
    }

    /** A link resolved against the feed's URL: http(s), at most 2000 characters; null otherwise. */
    static @Nullable String link(@Nullable String text, String url) {
        if (text == null || text.isBlank()) {
            return null;
        }
        try {
            URI resolved = URI.create(url).resolve(text.strip());
            String scheme = resolved.getScheme() != null ? resolved.getScheme().toLowerCase(Locale.ROOT) : "";
            String value = resolved.toString();
            return (scheme.equals("https") || scheme.equals("http")) && resolved.getHost() != null
                    && value.length() <= LINK ? value : null;
        }
        catch (IllegalArgumentException ex) {
            return null;
        }
    }

    static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(text.getBytes(StandardCharsets.UTF_8)));
        }
        catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static String cutName(@Nullable String name) {
        String value = Objects.toString(name, "");
        return value.length() <= 40 ? value : value.substring(0, 40) + "…";
    }

    private static String firstLine(@Nullable String message) {
        String line = Objects.toString(message, "").lines().findFirst().orElse("").strip();
        return line.length() <= 200 ? line : line.substring(0, 200) + "…";
    }
}
