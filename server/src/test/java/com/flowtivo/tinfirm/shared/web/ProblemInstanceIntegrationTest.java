package com.flowtivo.tinfirm.shared.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.IntegrationTest;

/**
 * Problem documents name the request's path as their {@code instance} again, as before Spring Framework 7.1 (the test
 * report's O-1): for a 400, 401, 403 and 404 alike, the path without its query.
 */
class ProblemInstanceIntegrationTest extends IntegrationTest {

    @Test
    void aProblemNamesTheRequestsPathWithoutItsQuery() {
        ApiResponse unauthorized = client().get("/api/me?token=not-for-the-log");
        assertThat(unauthorized.status()).isEqualTo(401);
        assertThat(instance(unauthorized)).isEqualTo("/api/me");

        ApiClient admin = admin();
        ApiResponse invalid = admin.post("/api/admin/users?x=1", Map.of());
        assertThat(invalid.status()).isEqualTo(400);
        assertThat(instance(invalid)).isEqualTo("/api/admin/users");

        String missingPath = "/api/admin/users/" + UUID.randomUUID();
        ApiResponse missing = admin.patch(missingPath, Map.of("displayName", "Nobody"));
        assertThat(missing.status()).isEqualTo(404);
        assertThat(instance(missing)).isEqualTo(missingPath);

        String email = uniqueEmail("plain");
        createUser(admin, email, false);
        ApiResponse forbidden = loginAs(email).get("/api/admin/users");
        assertThat(forbidden.status()).isEqualTo(403);
        assertThat(instance(forbidden)).isEqualTo("/api/admin/users");
    }

    private static String instance(ApiResponse response) {
        return response.json().path("instance").asString(null);
    }
}
