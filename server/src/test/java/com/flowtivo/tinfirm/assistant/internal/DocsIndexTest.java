package com.flowtivo.tinfirm.assistant.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

/**
 * The documentation the Setup assistant searches (ADR-0127): a page split into its sections, each with the address the
 * site gives it, and the bundle the server's build packs.
 */
class DocsIndexTest {

    @Test
    void aPageIsSplitIntoItsSectionsWithTheirAddresses() {
        List<DocsIndex.Section> sections = DocsIndex.sections("user-guide/triggers.md", """
                # Set up a trigger

                A trigger starts an agent.

                ## Schedule a trigger

                Every weekday at nine.

                ```
                ## not a heading
                ```

                ### Pause it { #pause }

                --8<-- "includes/abbreviations.md"
                Paused triggers wait.
                """);
        assertThat(sections).extracting(DocsIndex.Section::url).containsExactly(
                "https://docs.tinfirm.com/user-guide/triggers/",
                "https://docs.tinfirm.com/user-guide/triggers/#schedule-a-trigger",
                "https://docs.tinfirm.com/user-guide/triggers/#pause");
        assertThat(sections.get(1).heading()).isEqualTo("Set up a trigger › Schedule a trigger");
        assertThat(sections.get(1).text()).contains("## not a heading");
        assertThat(sections.get(2).text()).isEqualTo("Paused triggers wait.");
        assertThat(DocsIndex.sections("index.md", "# Tinfirm\n\nHello.").getFirst().url())
            .isEqualTo("https://docs.tinfirm.com/");
        assertThat(DocsIndex.anchor(null, "Connect `your` accounts: Jira & GitHub"))
            .isEqualTo("connect-your-accounts-jira-github");
    }

    @Test
    void theServersBundleHoldsTheUserGuide() {
        DocsIndex index = new DocsIndex();
        assertThat(index.size()).isPositive();
        List<DocsIndex.Hit> hits = index.search("How do I schedule a trigger?", 5);
        assertThat(hits).isNotEmpty();
        assertThat(hits.getFirst().url()).startsWith("https://docs.tinfirm.com/");
        assertThat(hits).anySatisfy(hit -> assertThat(hit.url()).contains("trigger"));
        assertThat(index.search("the and of", 5)).isEmpty();
    }
}
