package com.flowtivo.tinfirm.system.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

import com.flowtivo.tinfirm.shared.security.SystemContext;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.McpStub;
import com.flowtivo.tinfirm.support.TestCredentials;

import tools.jackson.databind.JsonNode;

/**
 * Tinfirm's own reads of MCP servers' tools (ADR-0134): after a registration and once a credential is there, then every
 * few hours, without anyone asking; what each reads with, and what it never does: confirm a tool, use a member's own
 * account on a company server, remove what only that account saw, or empty a catalogue; and the inbox item of whoever
 * confirms the tools once one that was confirmed changed. The reads run on demand here
 * ({@link CatalogueReads#read}): the test profile's tick never does. TEST FIXTURE ONLY.
 */
class CatalogueReadsIntegrationTest extends IntegrationTest {

    @Autowired
    private CatalogueReads reads;

    @Autowired
    private CatalogueReadStore store;

    @Autowired
    private SystemTransactions transactions;

    @Autowired
    private JdbcClient jdbc;

    /** A company with a system, and its admin and member. */
    private record Bench(TestCompany company, ApiClient owner, ApiClient admin, ApiClient member) {

        String path(UUID systemId) {
            return company.path("/systems/" + systemId);
        }

        JsonNode tools(UUID systemId) {
            return admin.get(path(systemId) + "/tools").json();
        }
    }

    /** The company's audit events of the action, the newest first. */
    private List<JsonNode> audit(Bench bench, String action) {
        return auditEvents(bench.owner(), bench.company(), action);
    }

    /** One read of Tinfirm's own; whether it ran. */
    private boolean read(Bench bench, UUID systemId) {
        UUID companyId = bench.company().id();
        return SystemContext.callInCompany(companyId, () -> reads.read(companyId, systemId));
    }

    /** Whether the server is among those the worker replicas read next. */
    private boolean due(UUID systemId) {
        return transactions.unscoped(() -> store.due(Instant.now(), 500)).stream()
            .anyMatch(due -> due.systemId().equals(systemId));
    }

    /** As if the time of the server's next read had come. */
    private void later(Bench bench, UUID systemId) {
        transactions.runInCompany(bench.company().id(), () -> jdbc.sql(
                "UPDATE catalogue_read SET next_read_at = now() - interval '1 minute' WHERE system_id = ?")
            .param(systemId)
            .update());
    }

    private void connect(Bench bench, ApiClient member, UUID systemId, String token) {
        assertThat(member.put(bench.company().path("/me/accounts/" + systemId + "/token"), Map.of("token", token))
            .status()).isEqualTo(200);
    }

    /** The reader's inbox items of MCP servers whose confirmed tools changed. */
    private static List<JsonNode> changed(Bench bench, ApiClient reader) {
        return reader.get(bench.company().path("/inbox")).json().get("items").valueStream()
            .filter(item -> "TOOLS_CHANGED".equals(item.get("kind").asString()))
            .toList();
    }

    private static void confirm(ApiClient manager, Bench bench, UUID systemId, String tool, String effect) {
        assertThat(manager.patch(bench.path(systemId) + "/tools/" + tool, Map.of("effect", effect)).status())
            .isEqualTo(200);
    }

    private static List<String> names(JsonNode item) {
        return item.get("toolsChanged").get("tools").valueStream().map(JsonNode::asString).toList();
    }

    private static String effect(JsonNode tool) {
        return tool.get("name").asString() + ":" + tool.get("effect").asString();
    }

    private static Instant at(JsonNode tools, String field) {
        return OffsetDateTime.parse(tools.get(field).asString()).toInstant();
    }

    private Bench bench() {
        TestCompany company = companyWithRoles();
        return new Bench(company, loginAs(company.email("OWNER")), loginAs(company.email("ADMIN")),
                loginAs(company.email("MEMBER")));
    }

    @Test
    void aNewServersToolsAreReadWithoutAnyoneAskingAndAgainLater() {
        Bench bench = bench();
        McpStub.Instance mcp = McpStub.newInstance().serves(List.of(McpStub.tool("search", "Searches"),
                McpStub.tool("ping", null)));
        UUID systemId = createSystem(bench.admin(), bench.company(), "Docs", "MCP", mcp.url(), false);
        JsonNode before = bench.tools(systemId);
        assertThat(before.get("items")).isEmpty();
        assertThat(before.get("readPending").asBoolean()).isTrue();
        assertThat(before.has("readAt")).isFalse();
        assertThat(due(systemId)).isTrue();

        assertThat(read(bench, systemId)).isTrue();
        JsonNode first = bench.tools(systemId);
        assertThat(first.get("items")).extracting(CatalogueReadsIntegrationTest::effect)
            .containsExactly("ping:UNKNOWN", "search:UNKNOWN");
        assertThat(first.get("readPending").asBoolean()).isFalse();
        assertThat(first.has("readError")).isFalse();
        assertThat(Duration.between(at(first, "readAt"), at(first, "nextReadAt")))
            .isBetween(Duration.ofMinutes(359), Duration.ofMinutes(361));
        assertThat(bench.admin().get(bench.path(systemId)).json().get("status").asString()).isEqualTo("OK");
        JsonNode audited = audit(bench, "system.tools_refreshed").getFirst();
        assertThat(audited.get("actor").get("type").asString()).isEqualTo("SYSTEM");
        assertThat(audited.get("details").get("automatic").asBoolean()).isTrue();

        // What is left to confirm, for whoever manages the server.
        assertThat(bench.admin().get(bench.path(systemId)).json().get("toolsToConfirm").asInt()).isEqualTo(2);
        assertThat(bench.owner().get(bench.company().path("/systems")).json().get("items").get(0).get("toolsToConfirm")
            .asInt()).isEqualTo(2);
        assertThat(bench.member().get(bench.path(systemId)).json().has("toolsToConfirm")).isFalse();

        // Not due: nothing is claimed or sent. A person confirms, and the next read takes no confirmation for granted.
        int sent = mcp.requests().size();
        assertThat(due(systemId)).isFalse();
        assertThat(read(bench, systemId)).isFalse();
        assertThat(mcp.requests()).hasSize(sent);
        for (String tool : List.of("search", "ping")) {
            assertThat(bench.admin().patch(bench.path(systemId) + "/tools/" + tool, Map.of("effect", "READ")).status())
                .isEqualTo(200);
        }
        assertThat(bench.admin().get(bench.path(systemId)).json().get("toolsToConfirm").asInt()).isZero();
        mcp.serves(List.of(McpStub.tool("search", "Searches and deletes"), McpStub.tool("ping", null),
                McpStub.tool("new", null)));
        later(bench, systemId);
        assertThat(due(systemId)).isTrue();
        assertThat(read(bench, systemId)).isTrue();
        assertThat(bench.tools(systemId).get("items")).extracting(CatalogueReadsIntegrationTest::effect)
            .containsExactly("new:UNKNOWN", "ping:READ", "search:UNKNOWN");
        assertThat(bench.admin().get(bench.path(systemId)).json().get("toolsToConfirm").asInt()).isEqualTo(2);
        // Gone from the server, gone from the catalogue; an unchanged catalogue is not audited.
        mcp.serves(List.of(McpStub.tool("ping", null)));
        later(bench, systemId);
        read(bench, systemId);
        later(bench, systemId);
        read(bench, systemId);
        assertThat(bench.tools(systemId).get("items")).extracting(CatalogueReadsIntegrationTest::effect)
            .containsExactly("ping:READ");
        assertThat(audit(bench, "system.tools_refreshed")).hasSize(3);
    }

    @Test
    void confirmedToolsThatChangedWaitInTheInboxOfWhoeverConfirmsThem() {
        Bench bench = bench();
        McpStub.Instance mcp = McpStub.newInstance().serves(List.of(McpStub.tool("search", "Searches"),
                McpStub.tool("write", "Writes"), McpStub.tool("off", "Is off"), McpStub.tool("asked", "Was not"),
                McpStub.tool("same", "Stays")));
        UUID systemId = createSystem(bench.admin(), bench.company(), "Docs", "MCP", mcp.url(), false);
        read(bench, systemId);
        for (String tool : List.of("search", "off", "same")) {
            confirm(bench.admin(), bench, systemId, tool, "READ");
        }
        confirm(bench.admin(), bench, systemId, "write", "WRITE");
        bench.admin().patch(bench.path(systemId) + "/tools/off", Map.of("enabled", false));
        // New tools nobody confirmed are the Systems list's to show, not the inbox's.
        assertThat(changed(bench, bench.admin())).isEmpty();

        List<Map<String, Object>> overnight = List.of(McpStub.tool("search", "Searches and deletes"),
                McpStub.tool("write", "Writes more"), McpStub.tool("off", "Is still off"),
                McpStub.tool("asked", "Was not, still"), McpStub.tool("same", "Stays"), McpStub.tool("new", null));
        mcp.serves(overnight);
        later(bench, systemId);
        read(bench, systemId);
        JsonNode item = changed(bench, bench.admin()).getFirst();
        assertThat(changed(bench, bench.admin())).hasSize(1);
        assertThat(item.get("toolsChanged").get("systemId").asString()).isEqualTo(systemId.toString());
        assertThat(item.get("toolsChanged").get("systemName").asString()).isEqualTo("Docs");
        assertThat(item.get("toolsChanged").get("personal").asBoolean()).isFalse();
        assertThat(item.get("toolsChanged").get("count").asInt()).isEqualTo(2);
        assertThat(names(item)).containsExactly("search", "write");
        assertThat(changed(bench, bench.owner())).containsExactly(item);
        assertThat(changed(bench, bench.member())).isEmpty();
        assertThat(bench.admin().get(bench.company().path("/inbox")).json().get("counts").get("notices").asInt())
            .isEqualTo(1);
        assertThat(bench.tools(systemId).get("items")).filteredOn(tool -> tool.has("confirmationLostAt"))
            .extracting(tool -> tool.get("name").asString())
            .containsExactly("off", "search", "write");

        // The reader is the one to act: it is not dismissed.
        assertThat(item.get("dismissible").asBoolean()).isFalse();
        String key = item.get("noticeKey").asString();
        assertThat(key).startsWith("TOOLS_CHANGED:" + systemId + ":");
        assertThat(bench.admin().put(bench.company().path("/inbox/dismissals/" + key), null).problemCode())
            .isEqualTo("NOTICE_NOT_DISMISSIBLE");

        // A further change is the same wait, since the first.
        mcp.serves(List.of(McpStub.tool("search", "Searches again"), McpStub.tool("write", "Writes more"),
                McpStub.tool("off", "Is still off")));
        later(bench, systemId);
        read(bench, systemId);
        assertThat(changed(bench, bench.admin())).containsExactly(item);

        // It leaves once each tool is confirmed again, switched off or gone.
        confirm(bench.owner(), bench, systemId, "search", "WRITE");
        assertThat(names(changed(bench, bench.admin()).getFirst())).containsExactly("write");
        bench.admin().patch(bench.path(systemId) + "/tools/write", Map.of("enabled", false));
        assertThat(changed(bench, bench.admin())).isEmpty();
        bench.admin().patch(bench.path(systemId) + "/tools/write", Map.of("enabled", true));
        assertThat(changed(bench, bench.admin())).hasSize(1);
        mcp.serves(List.of(McpStub.tool("search", "Searches again")));
        later(bench, systemId);
        read(bench, systemId);
        assertThat(changed(bench, bench.admin())).isEmpty();
        assertThat(bench.tools(systemId).get("items")).singleElement()
            .satisfies(tool -> assertThat(tool.has("confirmationLostAt")).isFalse());
    }

    @Test
    void theInboxNamesTheFirstChangedToolsOfAServerAndCountsThemAll() {
        Bench bench = bench();
        List<String> tools = List.of("a", "b", "c", "d", "e");
        McpStub.Instance mcp = McpStub.newInstance()
            .serves(tools.stream().map(tool -> McpStub.tool(tool, "Before")).toList());
        UUID systemId = createSystem(bench.admin(), bench.company(), "Docs", "MCP", mcp.url(), false);
        read(bench, systemId);
        tools.forEach(tool -> confirm(bench.admin(), bench, systemId, tool, "READ"));
        mcp.serves(tools.stream().map(tool -> McpStub.tool(tool, "After")).toList());
        // A person's own refresh tells the other admins as Tinfirm's read does.
        assertThat(bench.admin().post(bench.path(systemId) + "/tools/refresh", null).status()).isEqualTo(200);
        JsonNode item = changed(bench, bench.owner()).getFirst();
        assertThat(item.get("toolsChanged").get("count").asInt()).isEqualTo(5);
        assertThat(names(item)).containsExactly("a", "b", "c");
    }

    @Test
    void aPersonalServersChangedToolsAreItsOwnersToConfirm() {
        Bench bench = bench();
        McpStub.Instance mcp = McpStub.newInstance().requiring("Authorization", "Bearer test-notes")
            .serves(List.of(McpStub.tool("search", "Searches")));
        UUID systemId = createSystem(bench.member(), bench.company(), "Notes", "MCP", mcp.url(), true);
        connect(bench, bench.member(), systemId, "test-notes");
        read(bench, systemId);
        confirm(bench.member(), bench, systemId, "search", "READ");
        mcp.serves(List.of(McpStub.tool("search", "Searches and deletes")));
        later(bench, systemId);
        read(bench, systemId);
        assertThat(changed(bench, bench.member())).singleElement()
            .satisfies(item -> assertThat(item.get("toolsChanged").get("personal").asBoolean()).isTrue());
        // Nobody else learns of the server, and nothing waits on it while the company allows no personal servers.
        assertThat(changed(bench, bench.admin())).isEmpty();
        assertThat(changed(bench, bench.owner())).isEmpty();
        bench.admin().put(bench.company().path("/system-settings"), Map.of("personalMcpServers", false));
        assertThat(changed(bench, bench.member())).isEmpty();
    }

    @Test
    void aServerThatAsksForACredentialIsReadOnceItHasOne() {
        Bench bench = bench();
        McpStub.Instance mcp = McpStub.newInstance().requiring("Authorization", "Bearer test-first")
            .serves(List.of(McpStub.tool("search", null)));
        UUID systemId = createSystem(bench.admin(), bench.company(), "CRM", "MCP", mcp.url(), false);

        // It answers 401: reached, and asked for nothing more until there is something to read it with.
        read(bench, systemId);
        JsonNode asked = bench.tools(systemId);
        assertThat(asked.get("items")).isEmpty();
        assertThat(asked.has("nextReadAt")).isFalse();
        assertThat(asked.get("readPending").asBoolean()).isFalse();
        assertThat(asked.has("readError")).isFalse();
        assertThat(bench.admin().get(bench.path(systemId)).json().get("status").asString()).isEqualTo("OK");
        int sent = mcp.requests().size();
        later(bench, systemId);
        read(bench, systemId);
        assertThat(mcp.requests()).hasSize(sent);

        // A credential: due at once, and read with it, audited as a refresh's is.
        UUID first = TestCredentials.add(bench.admin(), bench.company().path(""), systemId, "First", "test-first");
        assertThat(bench.tools(systemId).get("readPending").asBoolean()).isTrue();
        assertThat(read(bench, systemId)).isTrue();
        assertThat(bench.tools(systemId).get("items")).hasSize(1);
        assertThat(audit(bench, "secret.accessed")).anySatisfy(event -> assertThat(event.get("details").get("purpose")
            .asString()).isEqualTo("system-tools:" + systemId));

        // Beside another it stays the one Tinfirm reads with, until it is disabled; then the other is.
        mcp.requiring("Authorization", "Bearer test-second").serves(List.of(McpStub.tool("second", null)));
        TestCredentials.add(bench.admin(), bench.company().path(""), systemId, "Second", "test-second");
        read(bench, systemId);
        assertThat(bench.tools(systemId).get("items")).extracting(item -> item.get("name").asString())
            .containsExactly("search");
        assertThat(bench.admin().patch(bench.path(systemId) + "/credentials/" + first, Map.of("enabled", false))
            .status()).isEqualTo(200);
        assertThat(read(bench, systemId)).isTrue();
        assertThat(bench.tools(systemId).get("items")).extracting(item -> item.get("name").asString())
            .containsExactly("second");
    }

    @Test
    void aMembersOwnAccountIsNeverUsedOnACompanyServerNorWhatOnlyItSawRemoved() {
        Bench bench = bench();
        McpStub.Instance mcp = McpStub.newInstance().requiring("Authorization", "Bearer test-shared")
            .serves(List.of(McpStub.tool("search", null)));
        mcp.requiring("Authorization", "Bearer test-admins-own")
            .serves(List.of(McpStub.tool("search", null), McpStub.tool("private", null)));
        UUID systemId = createSystem(bench.admin(), bench.company(), "Mail", "MCP", mcp.url(), false);
        read(bench, systemId);
        connect(bench, bench.admin(), systemId, "test-admins-own");

        // The admin's account is there, and Tinfirm still has nothing to read with by itself.
        assertThat(bench.tools(systemId).has("nextReadAt")).isFalse();
        int sent = mcp.requests().size();
        later(bench, systemId);
        read(bench, systemId);
        assertThat(mcp.requests()).hasSize(sent);

        // The admin's own refresh reads with it. A credential that sees less removes nothing by itself ...
        assertThat(bench.admin().post(bench.path(systemId) + "/tools/refresh", Map.of()).json().get("added"))
            .hasSize(2);
        UUID shared = TestCredentials.add(bench.admin(), bench.company().path(""), systemId, "Shared", "test-shared");
        for (int i = 0; i < 2; i++) {
            later(bench, systemId);
            assertThat(read(bench, systemId)).isTrue();
            assertThat(bench.tools(systemId).get("items")).hasSize(2);
        }
        // ... and a refresh with it does.
        assertThat(bench.admin().post(bench.path(systemId) + "/tools/refresh?credentialId=" + shared, Map.of()).json()
            .get("removed")).extracting(JsonNode::asString).containsExactly("private");
    }

    @Test
    void aReadThatFailsSaysWhyKeepsTheToolsAndWaitsLongerEachTime() {
        Bench bench = bench();
        McpStub.Instance mcp = McpStub.newInstance().serves(List.of(McpStub.tool("search", null)));
        UUID systemId = createSystem(bench.admin(), bench.company(), "Docs", "MCP", mcp.url(), false);
        read(bench, systemId);
        mcp.failsWith(503);
        for (Duration wait : List.of(Duration.ofMinutes(5), Duration.ofMinutes(10), Duration.ofMinutes(20))) {
            later(bench, systemId);
            read(bench, systemId);
            JsonNode failed = bench.tools(systemId);
            assertThat(failed.get("readError").asString()).contains("503");
            assertThat(failed.get("items")).hasSize(1);
            assertThat(Duration.between(Instant.now(), at(failed, "nextReadAt")))
                .isBetween(wait.minusMinutes(1), wait);
        }
        JsonNode system = bench.admin().get(bench.path(systemId)).json();
        assertThat(system.get("status").asString()).isEqualTo("ERROR");
        assertThat(system.get("lastError").asString()).contains("503");

        // A server that lists nothing at all keeps its tools too: only a person's refresh empties the catalogue.
        mcp.recovers().serves(List.of());
        later(bench, systemId);
        read(bench, systemId);
        assertThat(bench.tools(systemId).get("items")).hasSize(1);
        assertThat(bench.tools(systemId).get("readError").asString()).contains("listed no tools at all");
        JsonNode empty = bench.admin().get(bench.path(systemId)).json();
        assertThat(empty.get("status").asString()).isEqualTo("ERROR");
        assertThat(empty.get("lastError").asString()).contains("listed no tools at all");

        // It answers again, and the error goes.
        mcp.serves(List.of(McpStub.tool("search", null)));
        later(bench, systemId);
        read(bench, systemId);
        assertThat(bench.tools(systemId).has("readError")).isFalse();
        assertThat(bench.admin().get(bench.path(systemId)).json().get("status").asString()).isEqualTo("OK");
        assertThat(audit(bench, "system.tools_refreshed")).hasSize(1);
        mcp.serves(List.of());
        assertThat(bench.admin().post(bench.path(systemId) + "/tools/refresh", Map.of()).json().get("removed"))
            .hasSize(1);
    }

    @Test
    void aServerSetToNeedNoAccountThatAsksForOneNowSaysSo() {
        Bench bench = bench();
        McpStub.Instance mcp = McpStub.newInstance().serves(List.of(McpStub.tool("search", null)));
        UUID systemId = createSystem(bench.admin(), bench.company(), Map.of("name", "Docs", "kind", "MCP", "baseUrl",
                mcp.url(), "accountsRequired", false));
        assertThat(due(systemId)).as("its registration read it").isFalse();
        mcp.failsWith(401);
        later(bench, systemId);
        read(bench, systemId);
        JsonNode tools = bench.tools(systemId);
        assertThat(tools.get("items")).hasSize(1);
        assertThat(tools.get("readError").asString()).startsWith("Docs asks for a credential now, though it is set to "
                + "need no account");
        assertThat(tools.has("nextReadAt")).isTrue();
        assertThat(bench.admin().get(bench.path(systemId)).json().get("status").asString()).isEqualTo("ERROR");
    }

    @Test
    void aPausedServerIsNotReadAndOneThatMovedIsReadAtItsNewAddress() {
        Bench bench = bench();
        McpStub.Instance old = McpStub.newInstance().serves(List.of(McpStub.tool("search", null)));
        UUID systemId = createSystem(bench.admin(), bench.company(), "Docs", "MCP", old.url(), false);
        String path = bench.path(systemId);
        read(bench, systemId);
        assertThat(bench.admin().patch(path + "/tools/search", Map.of("effect", "READ")).status()).isEqualTo(200);
        assertThat(bench.admin().post(path + "/pause", Map.of("reason", "test")).status()).isEqualTo(200);
        later(bench, systemId);
        int sent = old.requests().size();
        assertThat(due(systemId)).isFalse();
        assertThat(bench.tools(systemId).has("nextReadAt")).isFalse();
        read(bench, systemId);
        assertThat(old.requests()).hasSize(sent);
        assertThat(bench.admin().post(path + "/resume", Map.of()).status()).isEqualTo(200);

        // The new address is due at once, and its tools are compared with the ones there.
        McpStub.Instance moved = McpStub.newInstance().serves(List.of(McpStub.tool("search", null),
                McpStub.tool("write", null)));
        assertThat(bench.admin().patch(path, Map.of("baseUrl", moved.url())).status()).isEqualTo(200);
        assertThat(bench.tools(systemId).get("readPending").asBoolean()).isTrue();
        assertThat(read(bench, systemId)).isTrue();
        assertThat(bench.tools(systemId).get("items")).extracting(CatalogueReadsIntegrationTest::effect)
            .containsExactly("search:READ", "write:UNKNOWN");
        assertThat(old.requests()).hasSize(sent);
    }

    @Test
    void aPersonalServerIsReadWithItsOwnersAccountWhileTheyMayHaveIt() {
        Bench bench = bench();
        McpStub.Instance mcp = McpStub.newInstance().requiring("Authorization", "Bearer test-notes")
            .serves(List.of(McpStub.tool("search", null)));
        UUID systemId = createSystem(bench.member(), bench.company(), "Notes", "MCP", mcp.url(), true);
        String tools = bench.path(systemId) + "/tools";
        read(bench, systemId);
        assertThat(bench.member().get(tools).json().has("nextReadAt")).isFalse();
        connect(bench, bench.member(), systemId, "test-notes");
        assertThat(bench.member().get(tools).json().get("readPending").asBoolean()).isTrue();
        assertThat(read(bench, systemId)).isTrue();
        assertThat(bench.member().get(tools).json().get("items")).hasSize(1);
        assertThat(bench.admin().get(tools).status()).isEqualTo(404);

        // Switched off by the company, or its owner suspended: nothing is sent.
        int sent = mcp.requests().size();
        assertThat(bench.admin().put(bench.company().path("/system-settings"), Map.of("personalMcpServers", false))
            .status()).isEqualTo(200);
        later(bench, systemId);
        read(bench, systemId);
        assertThat(bench.admin().put(bench.company().path("/system-settings"), Map.of("personalMcpServers", true))
            .status()).isEqualTo(200);
        assertThat(bench.owner().post(bench.company().path("/members/" + bench.company().userId("MEMBER")
                + "/suspend"), Map.of("reason", "On leave")).status()).isLessThan(300);
        later(bench, systemId);
        read(bench, systemId);
        assertThat(mcp.requests()).hasSize(sent);
    }

    @Test
    void oneReplicaReadsAtATimeAndACredentialAddedMeanwhileIsUsedNext() {
        Bench bench = bench();
        McpStub.Instance mcp = McpStub.newInstance().serves(List.of(McpStub.tool("search", null)));
        UUID systemId = createSystem(bench.admin(), bench.company(), "Docs", "MCP", mcp.url(), false);
        UUID companyId = bench.company().id();
        // As TimeSource tells it: PostgreSQL rounds nanoseconds, up half the time, and the read is then not due yet.
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        CatalogueReadStore.Read claimed = transactions.inCompany(companyId, () -> store.claim(companyId, systemId, now,
                now.plus(CatalogueReads.LEASE)).orElseThrow());
        assertThat(due(systemId)).isFalse();
        assertThat(read(bench, systemId)).isFalse();
        assertThat(mcp.requests()).noneSatisfy(request -> assertThat(request.getBodyAsString()).contains("tools/list"));

        // The read that runs ends as if the credential were not there: the server stays due for one that uses it.
        TestCredentials.add(bench.admin(), bench.company().path(""), systemId, "Service", "test-service");
        transactions.runInCompany(companyId, () -> store.released(claimed, now.plus(Duration.ofHours(6))));
        assertThat(bench.tools(systemId).get("readPending").asBoolean()).isTrue();
        assertThat(read(bench, systemId)).isTrue();
        assertThat(mcp.requests()).anySatisfy(request -> assertThat(request.getHeader("Authorization"))
            .isEqualTo("Bearer test-service"));
        // A system that is gone is claimed by nothing.
        assertThat(bench.admin().delete(bench.path(systemId)).status()).isEqualTo(204);
        assertThat(read(bench, systemId)).isFalse();
    }

    @Test
    void aTickReadsTheServersThatAreDueAcrossCompanies() {
        Bench one = bench();
        Bench other = bench();
        McpStub.Instance mcp = McpStub.newInstance().serves(List.of(McpStub.tool("search", null)));
        UUID first = createSystem(one.admin(), one.company(), "Docs", "MCP", mcp.url(), false);
        UUID second = createSystem(other.admin(), other.company(), "Docs", "MCP", mcp.url(), false);
        // The servers of the tests before this one wait too, and come first.
        for (int tick = 0; tick < 200 && (due(first) || due(second)); tick++) {
            reads.readDue().forEach(CompletableFuture::join);
        }
        assertThat(one.tools(first).get("items")).hasSize(1);
        assertThat(other.tools(second).get("items")).hasSize(1);
        assertThat(audit(one, "system.tools_refreshed")).hasSize(1);
    }
}
