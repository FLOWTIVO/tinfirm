package com.flowtivo.tinfirm.system.internal.feed;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Set;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.shared.security.Sha256;
import com.flowtivo.tinfirm.system.Feeds;

/**
 * A feed's document as items (ADR-0129): RSS 2.0, RSS 1.0, Atom 1.0 and JSON Feed 1.x; an item's id, link, texts and
 * dates; what is refused (a {@code DOCTYPE}, an entity the document does not declare, a document that is no feed) and
 * the limits.
 */
class FeedParserTest {

    private static final String URL = "https://feeds.example.com/cve/feed.xml";

    private static Feeds.Feed parse(String document) throws FeedParser.NotAFeed {
        return FeedParser.parse(document.getBytes(StandardCharsets.UTF_8), URL);
    }

    @Test
    void readsRss2() throws Exception {
        Feeds.Feed feed = parse("""
                <?xml version="1.0" encoding="UTF-8"?>
                <rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"
                     xmlns:content="http://purl.org/rss/1.0/modules/content/">
                  <channel>
                    <title>CVE  feed</title>
                    <link>https://example.com/</link>
                    <item>
                      <title>CVE-2026-0001 &amp; friends</title>
                      <link>/cve/CVE-2026-0001</link>
                      <guid isPermaLink="false">cve-2026-0001</guid>
                      <description><![CDATA[<p>A <b>critical</b> flaw.</p><ul><li>one</li><li>two</li></ul>]]></description>
                      <pubDate>Tue, 15 Dec 2026 10:05:00 GMT</pubDate>
                      <dc:creator>NVD</dc:creator>
                      <category>critical</category>
                      <category>  critical </category>
                      <dc:subject>openssl</dc:subject>
                    </item>
                    <item>
                      <title>Only content</title>
                      <guid>https://example.com/cve/2</guid>
                      <content:encoded>&lt;p&gt;Encoded &amp;mdash; text&lt;/p&gt;</content:encoded>
                      <pubDate>15 Dec 2026 11:00 +0100</pubDate>
                    </item>
                  </channel>
                </rss>
                """);
        assertThat(feed.format()).isEqualTo("RSS 2.0");
        assertThat(feed.title()).isEqualTo("CVE feed");
        assertThat(feed.link()).isEqualTo("https://example.com/");
        assertThat(feed.items()).hasSize(2);
        Feeds.Item first = feed.items().getFirst();
        assertThat(first.id()).isEqualTo("cve-2026-0001");
        assertThat(first.title()).isEqualTo("CVE-2026-0001 & friends");
        assertThat(first.link()).isEqualTo("https://feeds.example.com/cve/CVE-2026-0001");
        // A paragraph's end and a list's start: one empty line between them.
        assertThat(first.summary()).isEqualTo("A critical flaw.\n\n- one\n- two");
        assertThat(first.published()).isEqualTo(Instant.parse("2026-12-15T10:05:00Z"));
        assertThat(first.author()).isEqualTo("NVD");
        assertThat(first.categories()).containsExactly("critical", "openssl");
        Feeds.Item second = feed.items().get(1);
        // A guid that is a permalink is the link too.
        assertThat(second.id()).isEqualTo("https://example.com/cve/2");
        assertThat(second.link()).isEqualTo("https://example.com/cve/2");
        assertThat(second.summary()).isEqualTo("Encoded — text");
        assertThat(second.published()).isEqualTo(Instant.parse("2026-12-15T10:00:00Z"));
    }

    @Test
    void readsRss1() throws Exception {
        Feeds.Feed feed = parse("""
                <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
                         xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
                  <channel rdf:about="https://example.com/">
                    <title>Advisories</title>
                    <link>https://example.com/</link>
                  </channel>
                  <item rdf:about="https://example.com/a/1">
                    <title>Advisory one</title>
                    <link>https://example.com/a/1</link>
                    <description>First</description>
                    <dc:date>2026-12-14T08:00:00+01:00</dc:date>
                    <dc:creator>Security team</dc:creator>
                  </item>
                </rdf:RDF>
                """);
        assertThat(feed.format()).isEqualTo("RSS 1.0");
        assertThat(feed.title()).isEqualTo("Advisories");
        assertThat(feed.items()).singleElement().satisfies(item -> {
            assertThat(item.id()).isEqualTo("https://example.com/a/1");
            assertThat(item.title()).isEqualTo("Advisory one");
            assertThat(item.summary()).isEqualTo("First");
            assertThat(item.published()).isEqualTo(Instant.parse("2026-12-14T07:00:00Z"));
            assertThat(item.author()).isEqualTo("Security team");
        });
    }

    @Test
    void readsAtom() throws Exception {
        Feeds.Feed feed = parse("""
                <feed xmlns="http://www.w3.org/2005/Atom">
                  <title type="html">GitHub &lt;b&gt;advisories&lt;/b&gt;</title>
                  <link rel="self" href="https://example.com/feed.atom"/>
                  <link href="https://example.com/advisories"/>
                  <author><name>GitHub</name></author>
                  <entry>
                    <id>urn:uuid:1</id>
                    <title>GHSA-1</title>
                    <link rel="replies" href="https://example.com/a/1/comments"/>
                    <link rel="alternate" href="a/1"/>
                    <updated>2026-12-16T09:00:00Z</updated>
                    <published>2026-12-15</published>
                    <summary type="html">&lt;p&gt;Bad &amp;amp; worse&lt;/p&gt;</summary>
                    <category term="npm" label="npm package"/>
                    <category term="high"/>
                  </entry>
                  <entry>
                    <id>urn:uuid:2</id>
                    <title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">GHSA-<b>2</b></div></title>
                    <author><name>Someone else</name></author>
                    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Content</p></div></content>
                  </entry>
                  <entry>
                    <id>urn:uuid:3</id>
                    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">before <b>middle</b> after<p>next</p><ul><li>one</li><li></li><li>two</li><li><p>three</p></li></ul><script>x()</script>end<br/>last</div></content>
                  </entry>
                </feed>
                """);
        assertThat(feed.format()).isEqualTo("Atom");
        assertThat(feed.title()).isEqualTo("GitHub advisories");
        assertThat(feed.link()).isEqualTo("https://example.com/advisories");
        Feeds.Item first = feed.items().getFirst();
        assertThat(first.id()).isEqualTo("urn:uuid:1");
        assertThat(first.link()).isEqualTo("https://feeds.example.com/cve/a/1");
        assertThat(first.updated()).isEqualTo(Instant.parse("2026-12-16T09:00:00Z"));
        assertThat(first.published()).isEqualTo(Instant.parse("2026-12-15T00:00:00Z"));
        assertThat(first.summary()).isEqualTo("Bad & worse");
        // The feed's author, for an entry without its own.
        assertThat(first.author()).isEqualTo("GitHub");
        assertThat(first.categories()).containsExactly("npm package", "high");
        Feeds.Item second = feed.items().get(1);
        assertThat(second.title()).isEqualTo("GHSA-2");
        assertThat(second.author()).isEqualTo("Someone else");
        assertThat(second.summary()).isEqualTo("Content");
        assertThat(second.link()).isNull();
        // Mixed content in document order: blocks and list items on lines of their own (an item's first block on its
        // marker's line, an empty item none), a script's content dropped.
        assertThat(feed.items().get(2).summary()).isEqualTo("before middle after\nnext\n- one\n- two\n- three\nend\nlast");
    }

    @Test
    void readsJsonFeed() throws Exception {
        Feeds.Feed feed = parse("""
                {
                  "version": "https://jsonfeed.org/version/1.1",
                  "title": "OSV",
                  "home_page_url": "https://osv.example.com/",
                  "authors": [{"name": "OSV"}],
                  "items": [
                    {"id": 42, "title": "PYSEC-42", "url": "https://osv.example.com/42",
                     "content_html": "<p>Remote code execution</p>", "date_published": "2026-12-16T10:00:00Z",
                     "tags": ["pypi", 7, "  "]},
                    {"id": "b", "content_text": "Text only", "external_url": "https://elsewhere.example.com/b",
                     "author": {"name": "Old style"}},
                    "not an object",
                    {"title": ""}
                  ]
                }
                """);
        assertThat(feed.format()).isEqualTo("JSON Feed");
        assertThat(feed.title()).isEqualTo("OSV");
        assertThat(feed.link()).isEqualTo("https://osv.example.com/");
        assertThat(feed.items()).hasSize(2);
        Feeds.Item first = feed.items().getFirst();
        assertThat(first.id()).isEqualTo("42");
        assertThat(first.summary()).isEqualTo("Remote code execution");
        assertThat(first.author()).isEqualTo("OSV");
        assertThat(first.categories()).containsExactly("pypi");
        Feeds.Item second = feed.items().get(1);
        assertThat(second.link()).isEqualTo("https://elsewhere.example.com/b");
        assertThat(second.summary()).isEqualTo("Text only");
        assertThat(second.author()).isEqualTo("Old style");
    }

    @Test
    void anItemWithoutAnIdIsKnownByItsLinkElseByWhatItSays() throws Exception {
        Feeds.Feed feed = parse("""
                <rss version="2.0"><channel><title>t</title>
                  <item><title>Linked</title><link>https://example.com/1</link></item>
                  <item><title>Bare</title><description>Words</description></item>
                  <item><title>Bare</title><description>Words</description></item>
                  <item></item>
                </channel></rss>
                """);
        assertThat(feed.items()).hasSize(3);
        assertThat(feed.items().get(0).id()).isEqualTo("https://example.com/1");
        assertThat(feed.items().get(1).id()).startsWith("sha256:").hasSize(7 + 64);
        // The same words, the same id: read twice, an item is one item.
        assertThat(feed.items().get(2).id()).isEqualTo(feed.items().get(1).id());
    }

    @Test
    void aLongIdIsHashed() {
        Feeds.Item item = FeedParser.item("x".repeat(2001), "t", null, null, null, null, null, Set.of());
        assertThat(item).isNotNull();
        assertThat(item.id()).isEqualTo("sha256:" + Sha256.hex("x".repeat(2001)));
    }

    @Test
    void linksAreHttpOnly() {
        assertThat(FeedParser.link("javascript:alert(1)", URL)).isNull();
        assertThat(FeedParser.link("file:///etc/passwd", URL)).isNull();
        assertThat(FeedParser.link("mailto:a@example.com", URL)).isNull();
        assertThat(FeedParser.link("not a uri", URL)).isNull();
        assertThat(FeedParser.link("//other.example.com/x", URL)).isEqualTo("https://other.example.com/x");
        assertThat(FeedParser.link("http://example.com/" + "a".repeat(2000), URL)).isNull();
    }

    @Test
    void aDoctypeIsRefusedAndNoEntityExpands() {
        // An external entity (XXE): neither read nor fetched.
        assertThatThrownBy(() -> parse("""
                <?xml version="1.0"?>
                <!DOCTYPE rss [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
                <rss version="2.0"><channel><title>&xxe;</title></channel></rss>
                """)).isInstanceOf(FeedParser.NotAFeed.class);
        // An internal one, nested (a billion laughs).
        assertThatThrownBy(() -> parse("""
                <?xml version="1.0"?>
                <!DOCTYPE rss [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>
                <rss version="2.0"><channel><title>&b;</title></channel></rss>
                """)).isInstanceOf(FeedParser.NotAFeed.class);
        // A DOCTYPE without any entity.
        assertThatThrownBy(() -> parse("""
                <!DOCTYPE rss PUBLIC "-//Netscape Communications//DTD RSS 0.91//EN"
                  "http://my.netscape.com/publish/formats/rss-0.91.dtd">
                <rss version="0.91"><channel><title>t</title></channel></rss>
                """)).isInstanceOf(FeedParser.NotAFeed.class);
        // An entity HTML knows but XML does not.
        assertThatThrownBy(() -> parse("<rss version=\"2.0\"><channel><title>a&nbsp;b</title></channel></rss>"))
            .isInstanceOf(FeedParser.NotAFeed.class);
    }

    @Test
    void aDocumentThatIsNoFeedIsRefusedInWords() {
        assertThatThrownBy(() -> parse("<html><body>Not a feed</body></html>"))
            .isInstanceOf(FeedParser.NotAFeed.class)
            .hasMessage("The document is not an RSS, Atom or JSON feed: its root is <html>");
        assertThatThrownBy(() -> parse("<rss version=\"2.0\"></rss>")).hasMessage("The RSS document has no <channel>");
        assertThatThrownBy(() -> parse("  \n")).hasMessage("The document is empty");
        assertThatThrownBy(() -> parse("<rss><channel>")).hasMessageStartingWith("The document is not well-formed XML");
        assertThatThrownBy(() -> parse("{\"version\": \"https://jsonfeed.org/version/2\", \"items\": []}"))
            .hasMessageStartingWith("The JSON document is not a JSON Feed");
        assertThatThrownBy(() -> parse("{\"items\": [")).hasMessageStartingWith("The document is not valid JSON");
    }

    @Test
    void aDeepDocumentIsRefused() {
        String deep = "<a>".repeat(FeedParser.MAX_DEPTH + 1) + "</a>".repeat(FeedParser.MAX_DEPTH + 1);
        assertThatThrownBy(() -> parse(deep)).hasMessage("The document is more than 64 levels deep");
    }

    @Test
    void onlyTheFirstItemsAreRead() throws Exception {
        StringBuilder document = new StringBuilder("<rss version=\"2.0\"><channel><title>t</title>");
        for (int index = 0; index < Feeds.MAX_ITEMS + 10; index++) {
            document.append("<item><guid>").append(index).append("</guid></item>");
        }
        document.append("</channel></rss>");
        Feeds.Feed feed = parse(document.toString());
        assertThat(feed.items()).hasSize(Feeds.MAX_ITEMS);
        assertThat(feed.items().getFirst().id()).isEqualTo("0");
        assertThat(feed.items().getLast().id()).isEqualTo(String.valueOf(Feeds.MAX_ITEMS - 1));
    }

    @Test
    void aByteOrderMarkAndAnotherEncodingAreRead() throws Exception {
        byte[] latin = "<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><rss version=\"2.0\"><channel><title>café</title></channel></rss>"
            .getBytes(StandardCharsets.ISO_8859_1);
        assertThat(FeedParser.parse(latin, URL).title()).isEqualTo("café");
        byte[] json = "\uFEFF{\"version\": \"https://jsonfeed.org/version/1\", \"title\": \"t\", \"items\": []}"
            .getBytes(StandardCharsets.UTF_8);
        assertThat(FeedParser.parse(json, URL).title()).isEqualTo("t");
    }

    @Test
    void textsAreCut() throws Exception {
        Feeds.Feed feed = parse("<rss version=\"2.0\"><channel><title>" + "f".repeat(600) + "</title><item><guid>1"
                + "</guid><title>" + "t".repeat(600) + "</title><description>" + "d".repeat(30_000)
                + "</description></item></channel></rss>");
        // The feed's title goes into each item's delivery: cut as an item's.
        assertThat(feed.title()).hasSize(FeedParser.TITLE);
        assertThat(feed.items().getFirst().title()).hasSize(FeedParser.TITLE);
        assertThat(feed.items().getFirst().summary()).hasSize(FeedParser.SUMMARY);
    }
}
