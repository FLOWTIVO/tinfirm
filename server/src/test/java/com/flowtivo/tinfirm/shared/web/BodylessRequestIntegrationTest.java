package com.flowtivo.tinfirm.shared.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.IntegrationTest;

/**
 * A {@code DELETE} (or {@code GET}) that carries a large body is answered {@code 413} on real Tomcat, never a connection
 * closed without a status (the test report's O-3), with or without {@code Expect: 100-continue}; a small body is still
 * ignored, as before.
 */
class BodylessRequestIntegrationTest extends IntegrationTest {

    private final HttpClient http = HttpClient.newBuilder()
        .version(HttpClient.Version.HTTP_1_1)
        .connectTimeout(Duration.ofSeconds(10))
        .build();

    private HttpResponse<String> delete(String path, byte[] body, boolean expectContinue) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
            .header("Content-Type", "application/json")
            .expectContinue(expectContinue)
            .timeout(Duration.ofSeconds(30))
            .method("DELETE", HttpRequest.BodyPublishers.ofByteArray(body))
            .build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void aLargeBodyOnADeleteIsAnswered413() throws Exception {
        String path = "/api/companies/" + UUID.randomUUID() + "/triggers/" + UUID.randomUUID() + "/memory/1";
        byte[] large = new byte[1_400_000];
        java.util.Arrays.fill(large, (byte) 'a');

        HttpResponse<String> plain = delete(path, large, false);
        assertThat(plain.statusCode()).as("%s", plain.body()).isEqualTo(413);
        assertThat(plain.body()).contains("takes no body");

        HttpResponse<String> waiting = delete(path, large, true);
        assertThat(waiting.statusCode()).as("%s", waiting.body()).isEqualTo(413);
    }

    @Test
    void aSmallBodyOnADeleteIsIgnoredAsBefore() throws Exception {
        HttpResponse<String> answer = delete("/api/companies/" + UUID.randomUUID() + "/agents/" + UUID.randomUUID(),
                "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8), false);
        assertThat(answer.statusCode()).as("%s", answer.body()).isNotEqualTo(413);
    }
}
