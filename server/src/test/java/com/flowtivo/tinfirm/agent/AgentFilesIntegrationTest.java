package com.flowtivo.tinfirm.agent;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;

import com.flowtivo.tinfirm.ee.licence.EnterpriseLicence;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.McpStub;

import tools.jackson.databind.JsonNode;

/**
 * Agents as files over HTTP (ADR-0139): an export by whoever sees the agent, its import in another company and as a
 * change of an agent, each a draft that makes nothing until it is applied; what the company does not have, left out and
 * said; the templates; and the change of several parts at once.
 */
@ExtendWith(EnterpriseLicence.class)
class AgentFilesIntegrationTest extends IntegrationTest {

    @Test
    void anAgentMovesToAnotherCompanyAsADraftWithoutWhatThatCompanyDoesNotHave() {
        TestCompany from = companyWithRoles();
        ApiClient owner = loginAs(from.email("OWNER"));
        ApiClient alice = loginAs(from.email("MEMBER"));
        Member bob = addMember(from, "bob", "MEMBER");
        UUID github = createSystem(owner, from, "Code", "GITHUB", "https://api.github.com", false);
        UUID crm = createSystem(owner, from, "CRM", "MCP", McpStub.newInstance().url(), false);
        String shop = repository(owner, from, github, "acme/shop");
        String docs = repository(owner, from, github, "acme/docs");
        String skill = skill(alice, from, "deep-research");
        // Skills at creation, as their own operation takes them.
        JsonNode agent = created(alice.post(from.path("/agents"), Map.of("name", "Triager", "description",
                "Reads new issues", "instructions", "You triage.\n\n- Be short.\n", "runtimes", List.of("CODEX"),
                "systems", List.of(Map.of("systemId", github.toString(), "tools", List.of(
                        Map.of("name", "get", "mode", "ALLOW"), Map.of("name", "comment", "mode", "ALLOW"),
                        Map.of("name", "label", "mode", "ASK", "twoApprovers", true))),
                        Map.of("systemId", crm.toString(), "tools", List.of())),
                "repositories", List.of(Map.of("repositoryId", shop, "access", "WRITE"),
                        Map.of("repositoryId", docs, "access", "READ")),
                "hosts", List.of(Map.of("host", "registry.npmjs.org", "reason", "Packages")),
                "skills", List.of(Map.of("skillId", skill)))));
        assertThat(agent.get("version").asInt()).isEqualTo(1);
        assertThat(agent.get("skills")).singleElement()
            .satisfies(pin -> assertThat(pin.get("version").asInt()).isEqualTo(1));
        assertThat(auditEvents(owner, from, "agent.skills_changed")).hasSize(1);

        String path = from.path("/agents/" + agent.get("id").asString() + "/file");
        assertThat(bob.client().get(path).status()).isEqualTo(404);
        ApiResponse file = alice.get(path);
        assertThat(file.status()).as("%s", file).isEqualTo(200);
        assertThat(file.header("Content-Disposition")).contains("attachment", "triager.agent.md");
        assertThat(file.header("Content-Type")).startsWith("text/markdown");
        String text = file.body();
        assertThat(text).contains("comment: ALLOW", "label: ASK_TWO", "name: acme/shop", "name: deep-research",
                "You triage.\n\n- Be short.\n").doesNotContain(github.toString(), shop, skill);

        // The other company: one code host of another name, one of the repositories, no CRM, and no such skill.
        TestCompany to = companyWithRoles();
        ApiClient theirOwner = loginAs(to.email("OWNER"));
        ApiClient carol = loginAs(to.email("MEMBER"));
        UUID theirs = createSystem(theirOwner, to, "Our GitHub", "GITHUB", "https://api.github.com", false);
        String theirShop = repository(theirOwner, to, theirs, "acme/shop");
        created(carol.post(to.path("/agents"), Map.of("name", "triager", "runtimes", List.of("PI"))));
        JsonNode draft = created(carol.post(to.path("/agents/import"), Map.of("text", text, "fileName",
                "triager.agent.md")));
        assertThat(draft.get("source").asString()).isEqualTo("IMPORT");
        assertThat(draft.get("fileName").asString()).isEqualTo("triager.agent.md");
        assertThat(draft.get("kind").asString()).isEqualTo("AGENT");
        assertThat(draft.get("operation").asString()).isEqualTo("createAgent");
        assertThat(draft.get("title").asString()).isEqualTo("Triager 2");
        assertThat(draft.get("note").asString().lines()).containsExactly(
                "This company has an agent named Triager: this one is Triager 2.",
                "Code (GitHub) is not here: it uses Our GitHub, the only GitHub of this company.",
                "This company has no CRM (MCP server): it is left out.",
                "The repository acme/docs is not on a code host it uses here: left out.",
                "The skill deep-research is not in the library you see: left out.");
        JsonNode body = draft.get("body");
        assertThat(body.has("handle")).isFalse();
        assertThat(body.get("systems")).singleElement().satisfies(system -> {
            assertThat(system.get("systemId").asString()).isEqualTo(theirs.toString());
            assertThat(system.get("tools")).hasSize(3).anySatisfy(tool -> {
                assertThat(tool.get("name").asString()).isEqualTo("comment");
                assertThat(tool.get("chosenForEffect").asString()).isEqualTo("WRITE");
            });
        });
        assertThat(body.get("repositories")).singleElement()
            .satisfies(each -> assertThat(each.get("repositoryId").asString()).isEqualTo(theirShop));

        // Nothing is made yet; the draft waits for its person alone, once however often it is imported.
        assertThat(carol.get(to.path("/agents")).json().get("items")).hasSize(1);
        String draftPath = to.path("/drafts/" + draft.get("id").asString());
        assertThat(theirOwner.get(draftPath).status()).isEqualTo(404);
        assertThat(created(carol.post(to.path("/agents/import"), Map.of("text", text))).get("id").asString())
            .isEqualTo(draft.get("id").asString());
        assertThat(carol.get(to.path("/inbox")).json().get("items")).filteredOn(item -> "DRAFTS".equals(
                item.get("kind").asString())).singleElement().satisfies(item -> {
                    assertThat(item.get("drafts").get("source").asString()).isEqualTo("IMPORT");
                    assertThat(item.get("drafts").get("count").asInt()).isEqualTo(1);
                });
        JsonNode made = created(carol.post(to.path("/agents"), carol.get(draftPath).json().get("body")));
        assertThat(made.get("name").asString()).isEqualTo("Triager 2");
        assertThat(made.get("instructions").asString()).isEqualTo("You triage.\n\n- Be short.");
        assertThat(carol.post(draftPath + "/applied", Map.of("objectId", made.get("id").asString())).json()
            .get("state").asString()).isEqualTo("APPLIED");
        assertThat(auditEvents(theirOwner, to, "draft.created")).singleElement()
            .satisfies(event -> assertThat(event.get("details").get("fileName").asString())
                .isEqualTo("triager.agent.md"));
    }

    @Test
    void aFileChangesAnAgentInOneDraftThatItsEditorApplies() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient alice = loginAs(company.email("MEMBER"));
        Member bob = addMember(company, "bob", "MEMBER");
        UUID github = createSystem(owner, company, "GitHub", "GITHUB", "https://api.github.com", false);
        String shop = repository(owner, company, github, "acme/shop");
        skill(alice, company, "deep-research");
        UUID team = createGroup(owner, company, unique("Team"), List.of(bob.userId()));
        String id = created(alice.post(company.path("/agents"), Map.of("name", "Developer", "instructions",
                "You build.\n", "runtimes", List.of("CODEX"), "shareGroupIds", List.of(team.toString()))))
            .get("id").asString();
        String path = company.path("/agents/" + id);
        String imports = company.path("/agents/import");

        assertThat(bob.client().post(path + "/accept", Map.of("version", 1)).status()).isEqualTo(200);

        // The same file changes nothing.
        String text = alice.get(path + "/file").body();
        JsonNode same = created(alice.post(imports, Map.of("text", text, "agentId", id)));
        assertThat(same.get("kind").asString()).isEqualTo("AGENT_DEFINITION");
        assertThat(same.get("targetVersion").asInt()).isEqualTo(1);
        assertThat(same.has("note")).isFalse();
        assertThat(alice.put(path + "/definition", same.get("body")).json().get("version").asInt()).isEqualTo(1);

        String changed = text.replace("name: Developer", "name: Builder")
            .replace("systems: []", """
                    systems:
                      - handle: github
                        kind: GITHUB
                        tools: {get: ALLOW, comment: ASK, fly: ALLOW}""")
            .replace("repositories: []", "repositories: [{system: github, name: Acme/Shop, access: WRITE}]")
            .replace("skills: []", "skills: [{name: deep-research, version: 9}]")
            .replace("You build.", "You build and test.")
            .replace("isolation: AUTOMATIC", "isolation: MACHINE\nnextSteps: [Tell the team.]");
        // Whoever only uses it, or does not see it, changes nothing.
        assertThat(bob.client().post(imports, Map.of("text", changed, "agentId", id)).problemCode())
            .isEqualTo("AGENT_NOT_EDITABLE");
        assertThat(addMember(company, "carol", "MEMBER").client().post(imports, Map.of("text", changed, "agentId", id))
            .status()).isEqualTo(404);
        JsonNode draft = created(alice.post(imports, Map.of("text", changed, "agentId", id)));
        assertThat(draft.get("title").asString()).isEqualTo("Developer");
        assertThat(draft.get("operation").asString()).isEqualTo("replaceAgentDefinition");
        assertThat(draft.get("note").asString().lines()).containsExactly(
                "It keeps the name Developer and the handle @developer: an import changes neither.",
                "GitHub does not serve fly: it is left out.",
                "The skill deep-research has no version 9 here: it is at 1, its latest.",
                "No runner host here offers the isolation MACHINE: it is automatic.",
                "The file says: Tell the team.");
        assertThat(alice.get(path).json().get("version").asInt()).isEqualTo(1);

        JsonNode after = alice.put(path + "/definition", draft.get("body")).json();
        assertThat(after.get("name").asString()).isEqualTo("Developer");
        assertThat(after.get("instructions").asString()).isEqualTo("You build and test.");
        assertThat(after.get("systems").get(0).get("tools")).hasSize(2);
        assertThat(after.get("repositories").get(0).get("repositoryId").asString()).isEqualTo(shop);
        assertThat(after.get("skills")).hasSize(1);
        assertThat(alice.post(company.path("/drafts/" + draft.get("id").asString() + "/applied"),
                Map.of("objectId", id)).status()).isEqualTo(200);
        // It widens, so whoever uses it keeps what they accepted.
        JsonNode used = bob.client().get(path).json();
        assertThat(used.get("wideningPending").asBoolean()).isTrue();
        assertThat(used.get("acceptedVersion").asInt()).isEqualTo(1);

        // All or nothing: a host that no agent may have takes the instructions beside it along.
        int version = after.get("version").asInt();
        ApiResponse refused = alice.put(path + "/definition", Map.of("instructions", "You do anything.", "hosts",
                List.of(Map.of("host", "*.com"))));
        assertThat(refused.status()).as("%s", refused).isEqualTo(400);
        assertThat(alice.get(path).json().get("instructions").asString()).isEqualTo("You build and test.");
        assertThat(alice.get(path).json().get("version").asInt()).isEqualTo(version);
        assertThat(bob.client().put(path + "/definition", Map.of("instructions", "Mine")).problemCode())
            .isEqualTo("AGENT_NOT_EDITABLE");
    }

    @Test
    void aToolThatIsSwitchedOffKeepsItsRowWithTheApproversTheFileNames() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient alice = loginAs(company.email("MEMBER"));
        UUID crm = createSystem(owner, company, "CRM", "MCP", McpStub.newInstance()
            .serves(List.of(McpStub.tool("delete_contact", "Deletes a contact"))).url(), false);
        String tool = company.path("/systems/" + crm + "/tools/");
        assertThat(owner.post(tool + "refresh", Map.of()).status()).isEqualTo(200);
        String id = created(alice.post(company.path("/agents"), Map.of("name", "Sales", "runtimes", List.of("CODEX"),
                "systems", List.of(Map.of("systemId", crm.toString(), "tools", List.of(Map.of("name",
                        "delete_contact", "mode", "ASK"))))))).get("id").asString();
        assertThat(owner.patch(tool + "delete_contact", Map.of("enabled", false)).status()).isEqualTo(200);

        String path = company.path("/agents/" + id);
        String text = alice.get(path + "/file").body();
        assertThat(text).contains("delete_contact: ASK\n");
        JsonNode draft = created(alice.post(company.path("/agents/import"), Map.of("agentId", id, "text",
                text.replace("delete_contact: ASK\n", "delete_contact: ASK_TWO\n"))));
        ApiResponse applied = alice.put(path + "/definition", draft.get("body"));
        assertThat(applied.status()).as("%s", applied).isEqualTo(200);
        assertThat(applied.json().get("systems").get(0).get("tools")).singleElement().satisfies(kept -> {
            assertThat(kept.get("name").asString()).isEqualTo("delete_contact");
            assertThat(kept.get("twoApprovers").asBoolean()).isTrue();
        });
    }

    @Test
    void aFileThatCannotBeReadOrHoldsASecretMakesNoDraft() {
        TestCompany company = companyWithRoles();
        ApiClient alice = loginAs(company.email("MEMBER"));
        String imports = company.path("/agents/import");
        String start = "---\ntinfirm: agent/v1\nname: Helper\nruntimes: [CODEX]\n";
        Map<String, String> refused = new HashMap<>();
        refused.put("# Notes", "This is not an agent's file");
        refused.put(start + "tols: []\n---\n", "no key \"tols\"");
        refused.put("---\ntinfirm: agent/v1\nruntimes: [CODEX]\n---\n", "does not name the agent");
        refused.put("---\ntinfirm: agent/v1\nname: Helper\n---\n", "names no runtimes");
        refused.put(start + "hosts: ['http://example.com']\n---\n", "Nothing was imported.");
        refused.put(start + "---\nUse the token ghp_" + "0123456789".repeat(3) + "ABCDEF.\n",
                "what looks like a credential");
        refused.forEach((text, reason) -> {
            ApiResponse response = alice.post(imports, Map.of("text", text));
            assertThat(response.status()).as("%s", response).isEqualTo(400);
            assertThat(response.json().get("detail").asString()).contains(reason);
        });
        assertThat(alice.get(company.path("/drafts")).json().get("items")).isEmpty();
        Member viewer = addMember(company, "viewer", "VIEWER");
        assertThat(viewer.client().post(imports, Map.of("text", start + "---\n")).problemCode())
            .isEqualTo("VIEWER_READ_ONLY");
        assertThat(created(alice.post(imports, Map.of("text", start + "---\n"))).get("fileName").asString())
            .isEqualTo("Pasted text");
    }

    @Test
    void aTemplateIsFilledInWithWhatTheCompanyHas() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient alice = loginAs(company.email("MEMBER"));
        JsonNode templates = alice.get(company.path("/agent-templates")).json().get("items");
        assertThat(templates).hasSize(7);
        assertThat(templates.get(0).get("key").asString()).isEqualTo("issue-triager");
        assertThat(templates.get(0).get("systems")).extracting(JsonNode::asString).contains("GITHUB", "LINEAR");
        String triager = company.path("/agent-templates/issue-triager");

        // Without a tracker it says so.
        JsonNode bare = alice.get(triager).json();
        assertThat(bare.get("agent").get("systems")).isEmpty();
        assertThat(bare.get("notes").get(0).asString()).startsWith("This company has no Jira Cloud or ");
        UUID github = createSystem(owner, company, "GitHub", "GITHUB", "https://api.github.com", false);
        JsonNode filled = alice.get(triager).json();
        assertThat(filled.get("agent").get("systems")).singleElement()
            .satisfies(system -> assertThat(system.get("systemId").asString()).isEqualTo(github.toString()));
        assertThat(filled.get("notes")).extracting(JsonNode::asString)
            .containsExactly("Give it the repositories the issues are about, to read only, if it should look at the "
                    + "code.", "Add a trigger that starts it when an issue is created.");
        // Two that fit are the person's choice.
        createSystem(owner, company, "GitLab", "GITLAB", "https://gitlab.com", false);
        assertThat(alice.get(triager).json().get("notes").get(0).asString())
            .endsWith("and this company has GitHub, GitLab: add the one it works with.");
        for (JsonNode template : templates) {
            JsonNode agent = alice.get(company.path("/agent-templates/" + template.get("key").asString())).json()
                .get("agent");
            assertThat(created(alice.post(company.path("/agents"), agent)).get("name").asString())
                .isEqualTo(template.get("name").asString());
        }
        assertThat(alice.get(triager).json().get("agent").get("name").asString()).isEqualTo("Issue triager 2");
        assertThat(alice.get(company.path("/agent-templates/none")).status()).isEqualTo(404);
    }

    /** A member added to the company, logged in. */
    private record Member(UUID userId, ApiClient client) {
    }

    private Member addMember(TestCompany company, String name, String role) {
        String email = uniqueEmail(name);
        UUID userId = createUser(admin(), email, false);
        addMember(loginAs(company.email("OWNER")), company.id(), email, role);
        return new Member(userId, loginAs(email));
    }

    private static JsonNode created(ApiResponse response) {
        assertThat(response.status()).as("%s", response).isEqualTo(201);
        return response.json();
    }

    private static String repository(ApiClient owner, TestCompany company, UUID systemId, String name) {
        return created(owner.post(company.path("/systems/" + systemId + "/repositories"),
                Map.of("url", "https://github.com/" + name))).get("id").asString();
    }

    private static String skill(ApiClient client, TestCompany company, String name) {
        return created(client.upload(company.path("/skills"), ApiClient.Multipart.fields(Map.of("skillMd",
                "---\nname: " + name + "\ndescription: Researches\n---\nLook it up.\n")))).get("id").asString();
    }
}
