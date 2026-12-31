package com.flowtivo.tinfirm.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import io.modelcontextprotocol.client.McpClient;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.client.transport.HttpClientStreamableHttpTransport;
import io.modelcontextprotocol.spec.McpSchema.CallToolRequest;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import io.modelcontextprotocol.spec.McpSchema.TextContent;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** A person's AI client at a company's MCP endpoint (ADR-0045): its tokens, its connection and its tool calls. */
public final class McpCalls {

    /** The issuer of {@code application-test.yaml}, whatever port the test's server has. */
    private static final String ISSUER = "http://localhost:8080";

    /** The client id of the built-in MCP Inspector. */
    public static final String INSPECTOR = "mcp-inspector";

    private static final String INSPECTOR_CALLBACK = "http://localhost:6274/oauth/callback";

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private McpCalls() {
    }

    /** Creates a personal access token of the scope; the answer, which alone holds its secret. */
    public static JsonNode createToken(ApiClient session, String scope) {
        ApiResponse response = session.post("/api/me/tokens", Map.of("currentPassword", IntegrationTest.PASSWORD,
                "name", "mcp test", "scope", scope));
        assertThat(response.status()).as("create token: %s", response).isEqualTo(201);
        return response.json();
    }

    /** The secret of a new personal access token of the scope. */
    public static String personalToken(ApiClient session, String scope) {
        return createToken(session, scope).get("token").asString();
    }

    /**
     * An OAuth access token of the built-in MCP Inspector client for the company's endpoint, as the person allows:
     * authorize, consent, and the code exchanged by the client, who has no session.
     */
    public static String oauthToken(ApiClient client, ApiClient session, UUID companyId, String scope) {
        String verifier = UUID.randomUUID() + "-" + UUID.randomUUID();
        String resource = ISSUER + "/api/companies/" + companyId + "/mcp";
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("response_type", "code");
        request.put("client_id", INSPECTOR);
        request.put("redirect_uri", INSPECTOR_CALLBACK);
        request.put("scope", scope);
        request.put("state", "mcp-test");
        request.put("code_challenge", challenge(verifier));
        request.put("code_challenge_method", "S256");
        request.put("resource", resource);
        ApiResponse authorize = session.get("/oauth2/authorize?" + UrlForms.form(request));
        assertThat(authorize.status()).as("%s", authorize).isEqualTo(302);
        Map<String, String> consent = UrlForms.query(authorize.header("Location"));
        ApiResponse decided = session.send("POST", "/oauth2/authorize",
                UrlForms.form(Map.of("client_id", consent.get("client_id"), "state", consent.get("state"), "scope",
                        List.of(scope.split(" ")))),
                UrlForms.CONTENT_TYPE);
        assertThat(decided.status()).as("%s", decided).isEqualTo(200);
        String code = UrlForms.query(decided.json().get("redirectUri").asString()).get("code");
        ApiResponse token = client.send("POST", "/oauth2/token",
                UrlForms.form(Map.of("grant_type", "authorization_code", "code", code, "redirect_uri",
                        INSPECTOR_CALLBACK, "client_id", INSPECTOR, "code_verifier", verifier, "resource", resource)),
                UrlForms.CONTENT_TYPE);
        assertThat(token.status()).as("%s", token).isEqualTo(200);
        return token.json().get("access_token").asString();
    }

    /** The S256 code challenge of a PKCE verifier. */
    public static String challenge(String verifier) {
        try {
            return Base64.getUrlEncoder().withoutPadding().encodeToString(
                    MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
        }
        catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /** The MCP Java SDK's client, connected to the company's endpoint of the server on the port. */
    public static McpSyncClient connect(int port, UUID companyId, String token) {
        HttpClientStreamableHttpTransport transport = HttpClientStreamableHttpTransport
            .builder("http://localhost:" + port)
            .endpoint("/api/companies/" + companyId + "/mcp")
            .requestBuilder(HttpRequest.newBuilder().header("Authorization", "Bearer " + token))
            .build();
        McpSyncClient client = McpClient.sync(transport).requestTimeout(Duration.ofSeconds(30)).build();
        client.initialize();
        return client;
    }

    public static CallToolResult call(McpSyncClient client, String tool, Map<String, Object> arguments) {
        return client.callTool(new CallToolRequest(tool, arguments));
    }

    /** The text blocks of a result, joined. */
    public static String text(CallToolResult result) {
        StringBuilder text = new StringBuilder();
        result.content().forEach(content -> {
            if (content instanceof TextContent block) {
                text.append(block.text());
            }
        });
        return text.toString();
    }

    /** The structured content of a result that must not be an error. */
    public static JsonNode ok(CallToolResult result, String tool) {
        assertThat(result.isError()).as("%s: %s", tool, text(result)).isFalse();
        assertThat(result.structuredContent()).as("%s has structured content", tool).isNotNull();
        return JSON.valueToTree(result.structuredContent());
    }

    /** The text of a result that must be an error. */
    public static String error(CallToolResult result) {
        assertThat(result.isError()).as("an error: %s", text(result)).isTrue();
        return text(result);
    }

    /** The ids of a page's items. */
    public static List<String> ids(JsonNode page) {
        return page.get("items").valueStream().map(item -> item.get("id").asString()).toList();
    }
}
