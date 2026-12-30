package com.flowtivo.tinfirm.agent.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.FieldSource;

import com.flowtivo.tinfirm.shared.api.model.Agent;
import com.flowtivo.tinfirm.shared.api.model.AgentHost;
import com.flowtivo.tinfirm.shared.api.model.AgentIsolationSetting;
import com.flowtivo.tinfirm.shared.api.model.AgentRepository;
import com.flowtivo.tinfirm.shared.api.model.AgentRepositoryAccess;
import com.flowtivo.tinfirm.shared.api.model.AgentRuntime;
import com.flowtivo.tinfirm.shared.api.model.AgentSkill;
import com.flowtivo.tinfirm.shared.api.model.AgentStatus;
import com.flowtivo.tinfirm.shared.api.model.AgentSystem;
import com.flowtivo.tinfirm.shared.api.model.AgentTool;
import com.flowtivo.tinfirm.shared.api.model.AgentToolMode;
import com.flowtivo.tinfirm.shared.api.model.SecurityLevel;
import com.flowtivo.tinfirm.shared.api.model.ToolEffect;
import com.flowtivo.tinfirm.system.SystemKind;

/** The format of an agent's file (ADR-0139): what an export writes, what a person may write, and what is refused. */
class AgentFileTest {

    static final List<String> TEMPLATES = AgentTemplates.KEYS;

    @Test
    void anExportNamesEverythingAndReadsBackAsItWas() {
        String text = AgentFile.write(agent());

        assertThat(text).isEqualTo("""
                ---
                tinfirm: agent/v1
                name: 'Triager: first line'
                handle: triager
                description: Reads new issues
                runtimes:
                  - CLAUDE_CODE
                  - CODEX
                turnTimeLimitMinutes: 45
                memoryAllowed: true
                notificationsAllowed: false
                isolation: AUTOMATIC
                systems:
                  - handle: github
                    kind: GITHUB
                    name: GitHub
                    tools:
                      get: ALLOW
                      comment: ASK
                      'on': ASK
                      merge: ASK_TWO
                repositories:
                  - system: github
                    name: acme/shop
                    access: WRITE
                hosts:
                  - host: registry.npmjs.org
                    reason: Packages
                  - host: '*.example.com'
                skills:
                  - name: deep-research
                    version: 3
                ---

                # You triage

                ---
                Never close an issue.
                """);
        AgentFile.Definition read = AgentFile.read(text);
        assertThat(read.name()).isEqualTo("Triager: first line");
        assertThat(read.runtimes()).containsExactly(AgentRuntime.CLAUDE_CODE, AgentRuntime.CODEX);
        assertThat(read.turnTimeLimitMinutes()).isEqualTo(45);
        assertThat(read.memoryAllowed()).isTrue();
        assertThat(read.notificationsAllowed()).isFalse();
        assertThat(read.isolation()).isEqualTo(AgentIsolationSetting.AUTOMATIC);
        assertThat(read.systems()).singleElement().satisfies(system -> {
            assertThat(system.kinds()).containsExactly(SystemKind.GITHUB);
            assertThat(system.tools()).containsEntry("get", AgentFile.ToolSetting.ALLOW)
                .containsEntry("on", AgentFile.ToolSetting.ASK)
                .containsEntry("merge", AgentFile.ToolSetting.ASK_TWO);
        });
        assertThat(read.repositories())
            .containsExactly(new AgentFile.RepositoryEntry("github", "acme/shop", AgentRepositoryAccess.WRITE));
        assertThat(read.hosts()).containsExactly(new AgentFile.HostEntry("registry.npmjs.org", "Packages"),
                new AgentFile.HostEntry("*.example.com", null));
        assertThat(read.skills()).containsExactly(new AgentFile.SkillEntry("deep-research", 3));
        // A rule in the instructions is not the end of the settings.
        assertThat(read.instructions()).isEqualTo("# You triage\n\n---\nNever close an issue.");
    }

    /** Two empty lists are one object in Java, which YAML writes as an anchor and its alias unless told not to. */
    @Test
    void anAgentThatReachesNothingSaysSoLineByLine() {
        assertThat(AgentFile.write(agent().systems(List.of()).repositories(List.of()).hosts(List.of())
            .skills(List.of()))).contains("systems: []\nrepositories: []\nhosts: []\nskills: []\n");
    }

    /** What an export must not carry: an id of the company, a person, and who may use the agent. */
    @Test
    void anExportHoldsNoIdNorPerson() {
        Agent agent = agent();
        assertThat(AgentFile.write(agent)).doesNotContain(agent.getId().toString(),
                agent.getSystems().getFirst().getSystemId().toString(),
                agent.getRepositories().getFirst().getRepositoryId().toString(),
                agent.getSkills().getFirst().getSkillId().toString(), "Alice", "https://");
    }

    @Test
    void aPersonWritesOnlyWhatTheyMean() {
        AgentFile.Definition read = AgentFile.read("""

                ---\r
                tinfirm: agent/v1\r
                name: Helper\r
                runtimes: [codex]\r
                turnTimeLimitMinutes: default\r
                systems:\r
                  - kind: [JIRA_CLOUD, LINEAR]\r
                  - kind: GIT\r
                    name: Forge\r
                    tools: []\r
                hosts: [registry.npmjs.org]\r
                skills: [deep-research]\r
                ---\r
                Help.\r
                """);
        assertThat(read.runtimes()).containsExactly(AgentRuntime.CODEX);
        assertThat(read.turnTimeLimitMinutes()).isZero();
        assertThat(read.handle()).isNull();
        assertThat(read.memoryAllowed()).isNull();
        assertThat(read.repositories()).isNull();
        assertThat(read.systems()).extracting(AgentFile.SystemEntry::label)
            .containsExactly("Jira Cloud or Linear", "Forge (Git)");
        assertThat(read.systems().getFirst().tools()).isNull();
        assertThat(read.systems().getLast().tools()).isEmpty();
        assertThat(read.hosts()).containsExactly(new AgentFile.HostEntry("registry.npmjs.org", null));
        assertThat(read.skills()).containsExactly(new AgentFile.SkillEntry("deep-research", null));
        assertThat(read.instructions()).isEqualTo("Help.");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            tols: []                                             | no key "tols" in the file
            systems: [{kind: GITHUB, tool: {}}]                  | no key "tool" in systems[1]
            systems: [{handle: github}]                          | systems[1] has no kind
            systems: [{kind: GITHUB}, {kind: SVN}]               | systems[2].kind is "SVN"; it may be
            systems: [{kind: TEAMS}]                             | systems[1] is a Microsoft Teams, which no agent lists
            systems: [{kind: GITHUB, tools: {get: YES!}}]        | systems[1].tools.get is "YES!"; it may be ALLOW, ASK, ASK_TWO
            systems: {kind: GITHUB}                              | systems is a list
            systems: [github]                                    | systems[1] is a map of keys and values
            repositories: [{name: a}]                            | repositories[1] has no system
            skills: [{name: a, version: newest}]                 | skills[1].version is a number from 1
            runtimes: []                                         | runtimes names at least one runtime
            runtimes: [GPT]                                      | runtimes is "GPT"; it may be
            memoryAllowed: maybe                                 | memoryAllowed is true or false
            turnTimeLimitMinutes: 3                              | turnTimeLimitMinutes is default, or a number of minutes from 5 to 1440
            name: [a]                                            | name is text
            name: "a\\nb"                                        | name is one line of text
            isolation: MOON                                      | isolation is "MOON"; it may be
            'a: b: c'                                            | not valid YAML, at line 3
            """)
    void aMistakeIsNamedWhereItIs(String line, String reason) {
        String text = "---\ntinfirm: agent/v1\n" + line.replaceAll("^'|'$", "") + "\n---\n";
        assertThatThrownBy(() -> AgentFile.read(text)).isInstanceOf(AgentFile.Refused.class)
            .hasMessageContaining(reason);
    }

    @Test
    void whatIsNoAgentsFileSaysSo() {
        assertThatThrownBy(() -> AgentFile.read("# Notes")).hasMessageContaining("This is not an agent's file");
        assertThatThrownBy(() -> AgentFile.read("---\nname: a\n")).hasMessageContaining("no closing line ---");
        assertThatThrownBy(() -> AgentFile.read("---\nname: a\n---\n"))
            .hasMessageContaining("does not say \"tinfirm: agent/v1\"");
        assertThatThrownBy(() -> AgentFile.read("---\ntinfirm: agent/v2\nname: a\n---\n"))
            .hasMessageContaining("written as \"agent/v2\"; this Tinfirm reads agent/v1");
        assertThatThrownBy(() -> AgentFile.read("---\n- a\n---\n")).hasMessageContaining("a map of keys and values");
        assertThatThrownBy(() -> AgentFile.read("---\n" + "a".repeat(AgentFile.MAX_CHARS)))
            .hasMessageContaining("at most 200000 characters");
        // Neither a Java object nor an expansion of aliases.
        assertThatThrownBy(() -> AgentFile.read("---\ntinfirm: !!java.net.URL [\"http://a\"]\n---\n"))
            .isInstanceOf(AgentFile.Refused.class);
        assertThatThrownBy(() -> AgentFile.read("---\na: &a [x, x]\nb: &b [*a, *a, *a, *a, *a, *a]\n"
                + "c: [*b, *b, *b, *b, *b, *b]\n---\n")).isInstanceOf(AgentFile.Refused.class);
    }

    @ParameterizedTest
    @FieldSource("TEMPLATES")
    void aTemplateIsAFileThatAsksBeforeItWrites(String key) {
        AgentFile.Definition template = AgentFile
            .read(BuiltInAgentsImpl.shipped("/agent/templates/" + key + ".agent.md"));
        assertThat(template.name()).isNotBlank();
        assertThat(template.description()).isNotBlank().hasSizeLessThan(140);
        assertThat(template.runtimes()).isNotEmpty();
        assertThat(template.instructions()).hasSizeGreaterThan(400);
        assertThat(template.nextSteps()).isNotEmpty();
        assertThat(template.systems()).isNotEmpty().allSatisfy(system -> {
            assertThat(system.tools()).isNotEmpty();
            system.tools().forEach((tool, setting) -> assertThat(setting).as(tool).isEqualTo(
                    List.of("get", "search").contains(tool) ? AgentFile.ToolSetting.ALLOW : AgentFile.ToolSetting.ASK));
        });
    }

    private static Agent agent() {
        UUID system = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now();
        return new Agent(SecurityLevel.STANDARD, UUID.randomUUID(), "Triager: first line", "triager",
                "\n# You triage\n\n---\nNever close an issue.\n",
                List.of(new AgentSkill(UUID.randomUUID(), "deep-research", "Researches", 3, 5, false)),
                List.of(AgentRuntime.CLAUDE_CODE, AgentRuntime.CODEX), AgentStatus.ACTIVE, 7, true, true, false,
                List.of(new AgentSystem(system, "GitHub", "github",
                        com.flowtivo.tinfirm.shared.api.model.SystemKind.GITHUB, SecurityLevel.STANDARD,
                        List.of(tool("get", AgentToolMode.ALLOW, AgentTool.ChosenForEffectEnum.READ, ToolEffect.READ),
                                // Allowed as a read, and a write since: it asks, so that is what the file says.
                                tool("comment", AgentToolMode.ALLOW, AgentTool.ChosenForEffectEnum.READ,
                                        ToolEffect.WRITE),
                                tool("on", AgentToolMode.ASK, AgentTool.ChosenForEffectEnum.WRITE, ToolEffect.WRITE),
                                tool("merge", AgentToolMode.ASK, AgentTool.ChosenForEffectEnum.WRITE,
                                        ToolEffect.WRITE).twoApprovers(true)))),
                List.of(new AgentRepository(UUID.randomUUID(), system, "acme/shop", "https://github.com/acme/shop",
                        AgentRepositoryAccess.WRITE)),
                List.of(new AgentHost("registry.npmjs.org", now).reason("Packages"),
                        new AgentHost("*.example.com", now)),
                List.of(), List.of(), now, now)
            .description("Reads new issues")
            .turnTimeLimitMinutes(45)
            .memoryAllowed(true)
            .ownerName("Alice");
    }

    private static AgentTool tool(String name, AgentToolMode mode, AgentTool.ChosenForEffectEnum chosenFor,
            ToolEffect effect) {
        return new AgentTool(name, mode, chosenFor, true).effect(effect);
    }
}
