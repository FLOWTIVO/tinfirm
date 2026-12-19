package com.flowtivo.tinfirm.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeRunner;
import com.flowtivo.tinfirm.support.TestSettings;

import tools.jackson.databind.JsonNode;

/**
 * Security levels of systems and the hosting of models (ADR-0131), through the API, the fake LiteLLM and a fake runner
 * host: Tinfirm suggests a model's hosting from the gateway's deployments and an admin confirms it; a system's level
 * then needs a model whose confirmed hosting meets it at the settings, the readiness, the start, and every model
 * request of the run, where a confirmation taken back refuses the run's next request and fails its turn as
 * {@code MODEL_HOSTING_REQUIRED}.
 */
class SecurityLevelsIntegrationTest extends ConversationTestBench {

    private static final String MESSAGES = "/api/runner/v1/model/anthropic/v1/messages";

    private static final String HOST_TOKEN = "X-Tinfirm-Runner-Token";

    private static final String SELF_HOSTED_MODEL = "claude-haiku-4-5";

    private final List<FakeRunner> opened = new ArrayList<>();

    @AfterEach
    void closeHostsAndForgetDeployments() {
        opened.forEach(FakeRunner::close);
        opened.clear();
        litellm.removePrice(SELF_HOSTED_MODEL);
    }

    @Test
    void aModelsHostingIsSuggestedFromTheGatewayAndConfirmedByAnAdmin() {
        Bench bench = bench(true);
        litellm.deployment(SELF_HOSTED_MODEL, "hosted_vllm/llama-3.3-70b", "http://10.0.4.2:8000/v1");
        String path = bench.path("/model-settings/hosting");
        assertThat(bench.member().get(path).status()).isEqualTo(403);

        JsonNode list = bench.owner().get(path).json();
        assertThat(list.get("suggestions").asString()).isEqualTo("READ");
        JsonNode haiku = entry(list, SELF_HOSTED_MODEL);
        assertThat(haiku.get("served").asBoolean()).isTrue();
        assertThat(haiku.get("effective").asString()).isEqualTo("CLOUD");
        assertThat(absent(haiku, "hosting")).isTrue();
        assertThat(haiku.get("suggested").asString()).isEqualTo("SELF_HOSTED");
        assertThat(haiku.get("suggestedFrom").valueStream().map(JsonNode::asString))
            .containsExactly("hosted_vllm at 10.0.4.2: Self-hosted");
        assertThat(entry(list, TestSettings.MODEL).get("effective").asString()).isEqualTo("CLOUD");

        // Never applied by itself: an admin confirms it.
        ApiResponse confirmed = bench.admin().put(path, Map.of("model", SELF_HOSTED_MODEL, "hosting", "SELF_HOSTED"));
        assertThat(confirmed.status()).as("%s", confirmed).isEqualTo(200);
        assertThat(confirmed.json().get("hosting").asString()).isEqualTo("SELF_HOSTED");
        assertThat(confirmed.json().get("confirmed").asBoolean()).isTrue();
        // A prefix confirms every name it begins; a name's own row wins.
        assertThat(bench.owner().put(path, Map.of("model", "claude-*", "hosting", "PRIVATE_CLOUD")).status())
            .isEqualTo(200);
        list = bench.owner().get(path).json();
        assertThat(entry(list, SELF_HOSTED_MODEL).get("effective").asString()).isEqualTo("SELF_HOSTED");
        assertThat(entry(list, SELF_HOSTED_MODEL).get("updatedByName").asString()).startsWith("User ");
        JsonNode sonnet = entry(list, TestSettings.MODEL);
        assertThat(sonnet.get("effective").asString()).isEqualTo("PRIVATE_CLOUD");
        assertThat(sonnet.get("matchedBy").asString()).isEqualTo("claude-*");
        assertThat(entry(list, "claude-*").get("served").asBoolean()).isFalse();
        // The models' list, which the settings' pickers read, says it too.
        JsonNode models = bench.owner().get(bench.path("/model-settings/models")).json();
        assertThat(models.get("hosting").valueStream()
            .filter(of -> SELF_HOSTED_MODEL.equals(of.get("model").asString()))
            .map(of -> of.get("hosting").asString())).containsExactly("SELF_HOSTED");

        assertThat(bench.owner().put(path, Map.of("model", "*", "hosting", "CLOUD")).problemCode())
            .isEqualTo("VALIDATION_FAILED");
        assertThat(bench.member().put(path, Map.of("model", SELF_HOSTED_MODEL, "hosting", "CLOUD")).status())
            .isEqualTo(403);

        // Forgetting the name's row leaves the prefix's; forgetting the prefix leaves Cloud.
        JsonNode forgotten = bench.owner().put(path, Map.of("model", SELF_HOSTED_MODEL)).json();
        assertThat(forgotten.get("hosting").asString()).isEqualTo("PRIVATE_CLOUD");
        forgotten = bench.owner().put(path, Map.of("model", "claude-*")).json();
        assertThat(forgotten.get("hosting").asString()).isEqualTo("CLOUD");
        assertThat(forgotten.get("confirmed").asBoolean()).isFalse();

        List<JsonNode> changes = auditEvents(bench.owner(), bench.company(), "model_hosting.changed");
        assertThat(changes).hasSize(4);
        assertThat(changes).filteredOn(change -> "SELF_HOSTED".equals(text(change.get("details"), "hosting")))
            .singleElement()
            .satisfies(change -> {
                assertThat(text(change.get("details"), "model")).isEqualTo(SELF_HOSTED_MODEL);
                assertThat(absent(change.get("details"), "previousHosting")).isTrue();
            });
        assertThat(changes).filteredOn(change -> absent(change.get("details"), "hosting")).hasSize(2);

        // The longest name and prefix the API takes are stored; a longer one, or one with any space, is refused.
        String longest = "m".repeat(200);
        assertThat(bench.owner().put(path, Map.of("model", longest, "hosting", "CLOUD")).status()).isEqualTo(200);
        assertThat(bench.owner().put(path, Map.of("model", "m".repeat(199) + "*", "hosting", "CLOUD")).status())
            .isEqualTo(200);
        assertThat(bench.owner().put(path, Map.of("model", longest + "m", "hosting", "CLOUD")).problemCode())
            .isEqualTo("VALIDATION_FAILED");
        assertThat(bench.owner().put(path, Map.of("model", "qwen\u00a0coder", "hosting", "CLOUD")).problemCode())
            .isEqualTo("VALIDATION_FAILED");
    }

    @Test
    void aRestrictedSystemNeedsASelfHostedModelFromTheSettingsToEveryModelRequest() throws Exception {
        Bench bench = bench(true);
        UUID vault = createSystem(bench.owner(), bench.company(), Map.of("name", unique("Vault"), "kind", "GIT",
                "personal", false, "securityLevel", "RESTRICTED"));
        assertThat(bench.member().get(bench.path("/systems/" + vault)).json().get("securityLevel").asString())
            .isEqualTo("RESTRICTED");
        UUID agentId = agent(bench, vault);
        assertThat(bench.member().get(bench.path("/agents/" + agentId)).json().get("securityLevel").asString())
            .isEqualTo("RESTRICTED");
        String settings = bench.path("/agents/" + agentId + "/settings/me");
        String hosting = bench.path("/model-settings/hosting");
        FakeRunner host = host(bench);

        // The model its settings name counts as Cloud: the readiness says so, and nothing saves or starts.
        JsonNode readiness = bench.member().get(bench.path("/agents/" + agentId + "/readiness")).json();
        assertThat(readiness.get("securityLevel").asString()).isEqualTo("RESTRICTED");
        JsonNode payer = readiness.get("payer");
        assertThat(payer.get("state").asString()).isEqualTo("REFUSED");
        assertThat(payer.get("reason").asString()).isEqualTo("MODEL_HOSTING_REQUIRED");
        assertThat(payer.get("hosting").asString()).isEqualTo("CLOUD");
        assertThat(payer.get("detail").asString()).isEqualTo("The model " + TestSettings.MODEL + " counts as Cloud: "
                + "Restricted data needs a self-hosted model.");
        ApiResponse refused = bench.member().put(settings, Map.of("model", TestSettings.MODEL));
        assertThat(refused.problemCode()).as("%s", refused).isEqualTo("MODEL_HOSTING_REQUIRED");
        assertThat(refused.json().get("details").get("securityLevel").asString()).isEqualTo("RESTRICTED");
        assertThat(refused.json().get("details").get("systemIds").valueStream().map(JsonNode::asString))
            .containsExactly(vault.toString());
        ApiResponse notStarted = bench.member().post(bench.path("/conversations"), Map.of("agentId",
                agentId.toString(), "message", "Summarise the vault"));
        assertThat(notStarted.problemCode()).as("%s", notStarted).isEqualTo("MODEL_HOSTING_REQUIRED");

        // An admin confirms the model as self-hosted: it saves, and a conversation starts at the system's level.
        assertThat(bench.owner().put(hosting, Map.of("model", TestSettings.MODEL, "hosting", "SELF_HOSTED"))
            .status()).isEqualTo(200);
        ApiResponse saved = bench.member().put(settings, Map.of("model", TestSettings.MODEL));
        assertThat(saved.status()).as("%s", saved).isEqualTo(200);
        payer = bench.member().get(bench.path("/agents/" + agentId + "/readiness")).json().get("payer");
        assertThat(payer.get("hosting").asString()).isEqualTo("SELF_HOSTED");
        assertThat(payer.get("state").asString()).isNotEqualTo("REFUSED");
        String id = start(bench.member(), bench, agentId, "Summarise the vault").get("id").asString();
        assertThat(conversation(bench.member(), bench, id).get("securityLevel").asString()).isEqualTo("RESTRICTED");
        JsonNode assign = host.expect("run.assign");
        UUID runId = UUID.fromString(assign.get("runId").asString());
        long epoch = assign.get("epoch").asLong();
        host.accepted(runId, epoch);
        awaitConversation(bench.member(), bench, id, now -> "RUNNING".equals(now.path("turnStatus").asString()));
        HttpResponse<String> served = relay(assign, hostToken);
        assertThat(served.statusCode()).as(served.body()).isEqualTo(200);

        // The admin takes the confirmation back while a request's body still arrives: the hosting is read once the
        // body is, so that request is refused too, as is the run's next, whatever asked for it, and its turn fails as
        // MODEL_HOSTING_REQUIRED.
        try (Socket socket = new Socket("localhost", port)) { // nosemgrep: java.lang.security.audit.crypto.unencrypted-socket.unencrypted-socket
            socket.setSoTimeout(30_000);
            byte[] body = ("{\"model\":\"" + TestSettings.MODEL + "\",\"max_tokens\":16,\"messages\":[{\"role\":"
                    + "\"user\",\"content\":\"Hi\"}]}").getBytes(StandardCharsets.UTF_8);
            OutputStream out = socket.getOutputStream();
            out.write(("POST " + MESSAGES + " HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer "
                    + assign.get("modelAccess").get("apiKey").asString() + "\r\n" + HOST_TOKEN + ": " + hostToken
                    + "\r\nContent-Type: application/json\r\nContent-Length: " + body.length
                    + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(body, 0, 10);
            out.flush();
            // The relay has the request's token and key by then: it waits for the rest of the body.
            Thread.sleep(1000);
            assertThat(bench.owner().put(hosting, Map.of("model", TestSettings.MODEL)).status()).isEqualTo(200);
            out.write(body, 10, body.length - 10);
            out.flush();
            String status = new BufferedReader(new InputStreamReader(socket.getInputStream(),
                    StandardCharsets.US_ASCII)).readLine();
            assertThat(status).startsWith("HTTP/1.1 403");
        }
        HttpResponse<String> refusedRequest = relay(assign, hostToken);
        assertThat(refusedRequest.statusCode()).as(refusedRequest.body()).isEqualTo(403);
        assertThat(refusedRequest.body()).contains("counts as Cloud: Restricted data needs a self-hosted model");
        host.send(finished(runId.toString(), epoch, "FAILED", "The model was refused."));
        JsonNode failed = awaitConversation(bench.member(), bench, id, now -> "FAILED".equals(now.path("turnStatus")
            .asString()));
        assertThat(failed.get("failureClass").asString()).isEqualTo("MODEL_HOSTING_REQUIRED");
        assertThat(lastTurn(failed).get("failureMessage").asString()).startsWith("The model " + TestSettings.MODEL
                + " does not meet this conversation's security level");
    }

    @Test
    void aSystemsLevelIsChangedByWhoManagesItAndAudited() {
        Bench bench = bench(false);
        UUID system = createSystem(bench.owner(), bench.company(), unique("Payroll"), "GIT", null, false);
        String path = bench.path("/systems/" + system);
        assertThat(bench.owner().get(path).json().get("securityLevel").asString()).isEqualTo("STANDARD");
        ApiResponse changed = bench.owner().patch(path, Map.of("securityLevel", "CONFIDENTIAL"));
        assertThat(changed.status()).as("%s", changed).isEqualTo(200);
        assertThat(changed.json().get("securityLevel").asString()).isEqualTo("CONFIDENTIAL");
        assertThat(bench.member().patch(path, Map.of("securityLevel", "STANDARD")).status()).isIn(403, 404);
        assertThat(bench.owner().get(path).json().get("securityLevel").asString()).isEqualTo("CONFIDENTIAL");
        assertThat(auditEvents(bench.owner(), bench.company(), "system.changed")).anySatisfy(event -> assertThat(
                event.get("details").toString()).contains("CONFIDENTIAL"));
    }

    // ---- helpers ---------------------------------------------------------------------------------------------------

    private String hostToken;

    private FakeRunner host(Bench bench) {
        RunnerHostRef ref = registerRunnerHost(bench.owner(), bench.id(), unique("host"), "COMPANY");
        FakeRunner runner = FakeRunner.connect(port, ref.token());
        opened.add(runner);
        runner.helloV2AndWelcome(List.of(), List.of(), RUNNER_VERSION, 4);
        org.awaitility.Awaitility.await().atMost(WAIT).until(() -> connections.isConfigured(ref.id()));
        hostToken = ref.token();
        return runner;
    }

    /** An agent of the member's with the system and no repository, whose settings name a model for its people. */
    private UUID agent(Bench bench, UUID system) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", unique("Vault keeper"));
        body.put("runtimes", List.of("CLAUDE_CODE"));
        body.put("instructions", "");
        body.put("systems", List.of(Map.of("systemId", system.toString(), "tools", List.of())));
        body.put("repositories", List.of());
        body.put("shareGroupIds", List.of());
        ApiResponse agent = bench.member().post(bench.path("/agents"), body);
        assertThat(agent.status()).as("%s", agent).isEqualTo(201);
        UUID agentId = UUID.fromString(agent.json().get("id").asString());
        for (UUID principal : List.of(bench.ownerPrincipal(), bench.adminPrincipal(), bench.memberPrincipal())) {
            TestSettings.nameModel(bench.id(), agentId, principal);
        }
        return agentId;
    }

    /** Whether the field is null or left out, as the API leaves out a null. */
    private static boolean absent(JsonNode node, String field) {
        return !node.has(field) || node.get(field).isNull();
    }

    private static @org.jspecify.annotations.Nullable String text(JsonNode node, String field) {
        return node.has(field) && node.get(field).isString() ? node.get(field).asString() : null;
    }

    private static JsonNode entry(JsonNode list, String model) {
        return list.get("items").valueStream()
            .filter(item -> model.equals(item.get("model").asString()))
            .findFirst()
            .orElseThrow(() -> new AssertionError("No entry for " + model + " in " + list));
    }

    /** A model request of the run's agent, as the host's model proxy sends it to the relay. */
    private HttpResponse<String> relay(JsonNode assign, String hostToken) {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + MESSAGES))
            .timeout(Duration.ofSeconds(30))
            .header("Content-Type", "application/json")
            .header("Authorization", "Bearer " + assign.get("modelAccess").get("apiKey").asString())
            .header(HOST_TOKEN, hostToken)
            .POST(HttpRequest.BodyPublishers.ofString("{\"model\":\"" + TestSettings.MODEL + "\",\"max_tokens\":16,"
                    + "\"messages\":[{\"role\":\"user\",\"content\":\"Hi\"}]}"))
            .build();
        try (HttpClient http = HttpClient.newHttpClient()) {
            return http.send(request, HttpResponse.BodyHandlers.ofString());
        }
        catch (java.io.IOException ex) {
            throw new IllegalStateException(ex);
        }
        catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(ex);
        }
    }
}
