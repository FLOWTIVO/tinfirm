package com.flowtivo.tinfirm.shared.security;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class BearerHeaderTest {

    @Test
    void readsTheBearerSchemeOnly() {
        assertThat(BearerHeader.token("Bearer tfp_x")).contains("tfp_x");
        assertThat(BearerHeader.token("bearer  tfp_x ")).contains("tfp_x");
        assertThat(BearerHeader.token("BEARER tfp_x")).contains("tfp_x");
        assertThat(BearerHeader.token("Bearer ")).contains("");
        assertThat(BearerHeader.token("Basic dXNlcjpwYXNz")).isEmpty();
        assertThat(BearerHeader.token("Bearer")).isEmpty();
        assertThat(BearerHeader.token("")).isEmpty();
        assertThat(BearerHeader.token(null)).isEmpty();
    }
}
