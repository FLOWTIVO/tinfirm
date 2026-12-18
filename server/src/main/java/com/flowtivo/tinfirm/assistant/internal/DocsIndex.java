package com.flowtivo.tinfirm.assistant.internal;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.stereotype.Component;

/**
 * Tinfirm's documentation for the Setup assistant's {@code docs} tool (ADR-0127): the pages of {@code docs-site/content}
 * that the server's build bundles under {@code assistant-docs/}, read once at the first search and split into their
 * sections ({@code ##} and {@code ###}). A search scores each section by the query's words, a word of its title or
 * heading counting three times, and answers the best ones with their address on {@value #SITE}. The documentation of
 * the server's own version: what the bundle holds is what the server runs.
 */
@Component
class DocsIndex {

    static final String SITE = "https://docs.tinfirm.com/";

    static final String ROOT = "assistant-docs/";

    /** The longest excerpt of a section a search answers, in characters. */
    static final int EXCERPT = 1_500;

    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]{2,}");

    private static final Pattern HEADING = Pattern.compile("^(#{1,3})\\s+(.+?)\\s*(\\{[^}]*\\})?\\s*$");

    private static final Pattern MARKS = Pattern.compile("\\p{M}+");

    private static final Set<String> STOP = Set.of("the", "and", "for", "how", "what", "can", "does", "with", "you",
            "your", "are", "is", "to", "of", "in", "on", "an", "it", "do", "my", "or", "be", "by", "as", "at", "if",
            "this", "that", "from", "which", "who", "when", "where", "why", "there");

    /** A section of a page. */
    record Section(String page, String heading, String url, String text, Map<String, Integer> words,
            Set<String> headingWords) {
    }

    /** A search's hit. */
    record Hit(String page, String heading, String url, String excerpt) {
    }

    private volatile List<Section> sections;

    /** The best sections for the query, at most {@code limit}; empty when no word of the query matches. */
    List<Hit> search(String query, int limit) {
        List<String> wanted = words(query).stream().filter(word -> !STOP.contains(word)).distinct().toList();
        if (wanted.isEmpty()) {
            return List.of();
        }
        record Scored(Section section, int score) {
        }
        List<Scored> scored = new ArrayList<>();
        for (Section section : sections()) {
            int score = 0;
            int matched = 0;
            for (String word : wanted) {
                int count = section.words().getOrDefault(word, 0);
                boolean inHeading = section.headingWords().contains(word);
                if (count > 0 || inHeading) {
                    matched++;
                    score += Math.min(count, 10) + (inHeading ? 3 * 10 : 0);
                }
            }
            if (matched > 0) {
                scored.add(new Scored(section, score * matched));
            }
        }
        return scored.stream()
            .sorted(Comparator.comparingInt(Scored::score).reversed()
                .thenComparing(hit -> hit.section().url()))
            .limit(limit)
            .map(hit -> new Hit(hit.section().page(), hit.section().heading(), hit.section().url(),
                    excerpt(hit.section().text())))
            .toList();
    }

    /** How many sections the bundle holds; 0 when the build bundled none. */
    int size() {
        return sections().size();
    }

    private List<Section> sections() {
        List<Section> loaded = sections;
        if (loaded == null) {
            synchronized (this) {
                loaded = sections;
                if (loaded == null) {
                    loaded = load();
                    sections = loaded;
                }
            }
        }
        return loaded;
    }

    private static List<Section> load() {
        PathMatchingResourcePatternResolver resolver = new PathMatchingResourcePatternResolver(
                DocsIndex.class.getClassLoader());
        List<Section> found = new ArrayList<>();
        try {
            for (Resource resource : resolver.getResources("classpath*:" + ROOT + "**/*.md")) {
                String url = resource.getURL().toString();
                int at = url.lastIndexOf(ROOT);
                if (at < 0) {
                    continue;
                }
                String path = url.substring(at + ROOT.length());
                try (InputStream in = resource.getInputStream()) {
                    found.addAll(sections(path, new String(in.readAllBytes(), StandardCharsets.UTF_8)));
                }
            }
        }
        catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
        found.sort(Comparator.comparing(Section::url));
        return List.copyOf(found);
    }

    /** The sections of one page, {@code path} relative to the content's root ({@code user-guide/agents.md}). */
    static List<Section> sections(String path, String markdown) {
        String pageUrl = SITE + (path.endsWith("index.md") ? path.substring(0, path.length() - "index.md".length())
                : path.substring(0, path.length() - ".md".length()) + "/");
        String title = path;
        List<Section> found = new ArrayList<>();
        String heading = null;
        String anchor = "";
        StringBuilder text = new StringBuilder();
        boolean fenced = false;
        for (String line : markdown.split("\n", -1)) {
            if (line.startsWith("```")) {
                fenced = !fenced;
            }
            var matcher = fenced ? null : HEADING.matcher(line);
            if (matcher != null && matcher.matches()) {
                if (matcher.group(1).length() == 1) {
                    title = matcher.group(2).strip();
                    heading = title;
                    continue;
                }
                add(found, title, heading, pageUrl + anchor, text);
                heading = matcher.group(2).strip();
                anchor = "#" + anchor(matcher.group(3), heading);
                text.setLength(0);
                continue;
            }
            if (line.startsWith("--8<--")) {
                continue;
            }
            text.append(line).append('\n');
        }
        add(found, title, heading, pageUrl + anchor, text);
        return found;
    }

    private static void add(List<Section> found, String title, String heading, String url, StringBuilder text) {
        String body = text.toString().strip();
        if (body.isEmpty()) {
            return;
        }
        String shown = heading == null || heading.equals(title) ? title : title + " › " + heading;
        Map<String, Integer> counts = new HashMap<>();
        words(body).forEach(word -> counts.merge(word, 1, Integer::sum));
        found.add(new Section(title, shown, url, body, Map.copyOf(counts), new LinkedHashSet<>(words(shown))));
    }

    /** The heading's anchor as the site makes it: its {@code {#id}}, else the heading lower-cased, words hyphenated. */
    static String anchor(String attributes, String heading) {
        if (attributes != null && attributes.contains("#")) {
            String id = attributes.substring(attributes.indexOf('#') + 1).split("[\\s}]")[0];
            if (!id.isEmpty()) {
                return id;
            }
        }
        String plain = heading.replaceAll("`|\\*|_", "").replaceAll("\\[([^]]*)]\\([^)]*\\)", "$1");
        String folded = MARKS.matcher(Normalizer.normalize(plain, Normalizer.Form.NFD)).replaceAll("")
            .toLowerCase(Locale.ROOT);
        return folded.replaceAll("[^\\p{L}\\p{N}\\s-]", "").strip().replaceAll("\\s+", "-");
    }

    private static List<String> words(String text) {
        String folded = MARKS.matcher(Normalizer.normalize(text, Normalizer.Form.NFD)).replaceAll("")
            .toLowerCase(Locale.ROOT);
        List<String> words = new ArrayList<>();
        var matcher = WORD.matcher(folded);
        while (matcher.find()) {
            String word = matcher.group();
            words.add(word.length() > 4 && word.endsWith("s") ? word.substring(0, word.length() - 1) : word);
        }
        return words;
    }

    private static String excerpt(String text) {
        return text.length() <= EXCERPT ? text : text.substring(0, EXCERPT) + "…";
    }
}
