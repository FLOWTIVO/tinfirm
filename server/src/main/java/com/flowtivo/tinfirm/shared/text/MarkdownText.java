package com.flowtivo.tinfirm.shared.text;

import java.util.function.Function;
import java.util.stream.Collectors;

import org.commonmark.ext.gfm.strikethrough.Strikethrough;
import org.commonmark.ext.gfm.tables.TableBlock;
import org.commonmark.node.BlockQuote;
import org.commonmark.node.Code;
import org.commonmark.node.Emphasis;
import org.commonmark.node.FencedCodeBlock;
import org.commonmark.node.HardLineBreak;
import org.commonmark.node.Heading;
import org.commonmark.node.Image;
import org.commonmark.node.Link;
import org.commonmark.node.ListBlock;
import org.commonmark.node.Node;
import org.commonmark.node.SoftLineBreak;
import org.commonmark.node.StrongEmphasis;
import org.commonmark.node.Text;
import org.commonmark.node.ThematicBreak;

import com.flowtivo.tinfirm.shared.text.Markdown.BareUrl;

/**
 * Writes a {@link Markdown} text in another system's markup. The line breaks and the blank lines between blocks stay as
 * the Markdown has them; what each block and each effect becomes is the subclass's.
 */
public abstract class MarkdownText {

    protected final String markdown;

    private final Marks marks;

    /** What the other markup writes around an effect, and for a rule across the page. */
    public record Marks(String strong, String emphasis, String strikethrough, String rule) {
    }

    protected MarkdownText(String markdown, Marks marks) {
        this.markdown = markdown;
        this.marks = marks;
    }

    /** The whole text in the other markup, without blank lines around it. */
    public final String write() {
        return blocks(Markdown.parse(markdown)).strip();
    }

    protected abstract String heading(int level, String content);

    /** A quote, from the text of the blocks in it. */
    protected abstract String quote(String content);

    /** A code block with its language in lower case (empty without one); the code ends without a line break. */
    protected abstract String codeBlock(String language, String code);

    protected abstract String list(ListBlock list);

    protected abstract String table(TableBlock table);

    /** Text outside code, with what the other markup would read as its own escaped. */
    protected abstract String text(String text);

    protected abstract String code(String code);

    protected abstract String link(Link link);

    protected abstract String image(Image image);

    /** A URL without brackets around it. */
    protected String bareUrl(String url) {
        return text(url);
    }

    /** The blocks inside another one, apart as in the Markdown. */
    protected final String blocks(Node parent) {
        return join(parent, this::block);
    }

    /** The children of a block, with a blank line between two of them where the Markdown has one. */
    protected final String join(Node parent, Function<Node, String> written) {
        StringBuilder out = new StringBuilder();
        for (Node child : Markdown.children(parent)) {
            Node previous = child.getPrevious();
            if (previous != null) {
                out.append(Markdown.firstLine(child) - Markdown.lastLine(previous) > 1 ? "\n\n" : "\n");
            }
            out.append(written.apply(child));
        }
        return out.toString();
    }

    protected final String block(Node block) {
        return switch (block) {
            case Heading heading -> heading(heading.getLevel(), inline(heading));
            case BlockQuote quote -> quote(blocks(quote));
            case FencedCodeBlock code -> codeBlock(Markdown.language(code), Markdown.code(code));
            case ListBlock list -> list(list);
            case TableBlock table -> table(table);
            case ThematicBreak _ -> marks.rule();
            default -> inline(block);
        };
    }

    /** The content of a paragraph, a heading, a table's cell or an effect. */
    protected final String inline(Node parent) {
        return Markdown.children(parent).stream().map(this::inlineNode).collect(Collectors.joining());
    }

    private String inlineNode(Node node) {
        return switch (node) {
            case Text text -> text(text.getLiteral());
            case Code code -> code(code.getLiteral());
            case BareUrl url -> bareUrl(url.url());
            case Link link -> link(link);
            case Image image -> image(image);
            case Emphasis _ -> marks.emphasis() + inline(node) + marks.emphasis();
            case StrongEmphasis _ -> marks.strong() + inline(node) + marks.strong();
            case Strikethrough _ -> marks.strikethrough() + inline(node) + marks.strikethrough();
            case SoftLineBreak _, HardLineBreak _ -> "\n";
            default -> inline(node);
        };
    }
}
