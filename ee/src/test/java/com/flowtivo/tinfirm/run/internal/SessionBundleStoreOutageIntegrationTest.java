package com.flowtivo.tinfirm.run.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.GZIPOutputStream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import com.flowtivo.tinfirm.ee.licence.EnterpriseLicence;
import com.flowtivo.tinfirm.support.FakeRunner;

import tools.jackson.databind.JsonNode;

/**
 * An S3 store that cannot be reached (the test report's O-6): an expected condition, so a runner host's upload of a
 * session bundle is answered 503 with {@code Retry-After}, never a 500 with the server's stack trace, and the turn goes
 * on without the bundle.
 */
@ExtendWith(EnterpriseLicence.class)
class SessionBundleStoreOutageIntegrationTest extends RunTestBench {

    /** A port nothing listens on: the store is out. */
    private static final int CLOSED_PORT;

    static {
        try (ServerSocket socket = new ServerSocket(0)) { // nosemgrep: java.lang.security.audit.crypto.unencrypted-socket.unencrypted-socket
            CLOSED_PORT = socket.getLocalPort();
        }
        catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
    }

    @DynamicPropertySource
    static void bundleStore(DynamicPropertyRegistry registry) {
        registry.add("tinfirm.session-bundles.store", () -> "s3");
        registry.add("tinfirm.session-bundles.s3.endpoint", () -> "http://127.0.0.1:" + CLOSED_PORT);
        registry.add("tinfirm.session-bundles.s3.bucket", () -> "bundles");
        registry.add("tinfirm.session-bundles.s3.path-style", () -> "true");
        registry.add("tinfirm.session-bundles.s3.access-key-id", () -> "test-only-key");
        registry.add("tinfirm.session-bundles.s3.secret-access-key", () -> "test-only-secret");
    }

    private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();

    @Test
    void anUploadToAnOutStoreIsAnswered503WithRetryAfter() throws Exception {
        Bench bench = bench(true);
        RunnerHostRef host = registerRunnerHost(bench.owner(), bench.companyId(), unique("host"), "COMPANY");
        FakeRunner runner = FakeRunner.connect(port, host.token());
        try (runner) {
            Map<String, Object> hello = FakeRunner.helloV2(List.of(), List.of(), RUNNER_VERSION, 4);
            hello.put("features", List.of("session.bundle"));
            runner.send(hello);
            runner.expect("welcome");
            awaitConfigured(host.id());
            Turn turn = start(bench);
            JsonNode assign = expectAssign(runner, turn.runId());
            long epoch = assign.get("epoch").asLong();
            runner.accepted(turn.runId(), epoch);
            awaitRun(bench, turn.runId(), "RUNNING");

            HttpResponse<String> answer = http.send(HttpRequest
                .newBuilder(URI.create("http://localhost:" + port + "/api/runner/v1/runs/" + turn.runId()
                        + "/session-bundle?epoch=" + epoch + "&sessionId=session-1"))
                .header("Authorization", "Bearer " + host.token())
                .header("Content-Type", "application/gzip")
                .POST(HttpRequest.BodyPublishers.ofByteArray(gzip("a session " + UUID.randomUUID())))
                .build(), HttpResponse.BodyHandlers.ofString());

            assertThat(answer.statusCode()).as("%s", answer.body()).isEqualTo(503);
            assertThat(answer.headers().firstValue("Retry-After")).contains("30");
            assertThat(answer.body()).contains("cannot store the bundle now").doesNotContain("Exception");
            assertThat(getRun(bench, turn.runId()).get("status").asString()).isEqualTo("RUNNING");
        }
    }

    private static byte[] gzip(String content) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (GZIPOutputStream gzip = new GZIPOutputStream(out)) {
            gzip.write(content.getBytes(StandardCharsets.UTF_8));
        }
        return out.toByteArray();
    }
}
