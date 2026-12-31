# ADR-0144: commonmark-java reads the Markdown we convert

- Status: Accepted
- Date: 2026-12-31
- Decided by: the owner, on 2026-12-31, on the question whether a maintained library can replace code of ours: the Markdown code moves to commonmark-java, and the tests it breaks are adapted to check the same things.
- Changes: CONVENTIONS §2 (`libs/jira/`); `server/pom.xml` (`commonmark` and its extensions for tables and strikethrough, BSD-2-Clause, which [ADR-0082](0082-licence-notices-and-dependency-licences.md) accepts); `Markdown` and `MarkdownText` in `shared.text`; the writing half of `Adf` and `JiraMarkup`; `ChatMarkdown`

## Context

Agents write Markdown, and other systems show it: Jira Cloud's documents, Jira Data Center's wiki markup, Slack and Microsoft Teams. Each of the three converters read Markdown on its own, line by line, with some 40 regular expressions between them. They agreed on simple texts and on little else. A code block or a second paragraph in a numbered list ended the list, so the next step began at 1 again in Jira. A fence such as `` ```java title="A.java" `` was no fence. A quote in a quote became one in the document too, which Jira Cloud's format does not allow.

## Decision

**One reader, commonmark-java, for every text we convert from Markdown. Each target only says how it writes a heading, a list or a link.**

1. **`Markdown` parses** CommonMark with GitHub's tables and `~~strikethrough~~`. It differs from CommonMark where text would be lost or misread: HTML is text, indented lines are no code, a link definition (`[Fix]: done`) stays where it was written, a table's row keeps the cells that its header has no column for, a line of dashes under a text is a rule and does not make the text a heading, and a bare URL is one node, so `/__init__.py` in it is not bold.
2. **`MarkdownText` writes** another system's text markup and keeps the Markdown's line breaks and blank lines. Jira's wiki markup and Slack's mrkdwn extend it. `Adf` builds its JSON from the same nodes. Teams reads Markdown itself, so its text stays as written but for headings, tables, fences and the escaped `&` and `<`.
3. **Nothing in a text becomes a ping or a disguised link**, as before: Slack's `&`, `<` and `>` and Teams' `&` and `<` are escaped after the parsing, and only an http(s) link is written as one.
4. **The other direction stays ours.** Jira's documents and wiki markup are not Markdown, and the library does not read them.

## Consequences

- Lists keep their code blocks and paragraphs, and a numbered list with blank lines keeps its numbers, in Jira and in Slack.
- What is not CommonMark is text now. The case to know is `**Goal:**text` without a space after it, which the regular expressions made bold. A row of `|` without the line under a header is no table.
- A nesting deeper than 100 is read as text (the library's own limit), and so is a table of more than 10,000 cells: every row gets as many cells as the header has, so a short text could ask for millions of them.
- The library parses with the rules other Markdown tools have, and its bugs are fixed for us. Dependabot keeps it up to date.

## Alternatives

- **flexmark-java**: more extensions, a far larger dependency, and no release since May 2023.
- **The library's own `AutolinkExtension`** for bare URLs: it looks for them after emphasis was read, so `/__init__.py` is already bold by then.
- **The library's Markdown writer for Teams**: it writes the whole text anew, with its own escapes in place of `&lt;`.
