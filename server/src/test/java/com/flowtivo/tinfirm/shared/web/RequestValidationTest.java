package com.flowtivo.tinfirm.shared.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class RequestValidationTest {

    @Test
    void aNameIsStrippedAndWithinItsLength() {
        assertThat(RequestValidation.requireName(" Support ", 7)).isEqualTo("Support");
        assertThatThrownBy(() -> RequestValidation.requireName("  ", 7)).isInstanceOf(ApiException.class)
            .hasMessage("name must be 1 to 7 characters");
        assertThatThrownBy(() -> RequestValidation.requireName("Supports", 7)).isInstanceOf(ApiException.class);
    }

    @Test
    void aReasonIsRequired() {
        assertThat(RequestValidation.requireReason(" left ")).isEqualTo("left");
        assertThatThrownBy(() -> RequestValidation.requireReason(null)).isInstanceOf(ApiException.class)
            .hasMessage("reason must be 1 to 500 characters");
        assertThatThrownBy(() -> RequestValidation.requireReason("x".repeat(501))).isInstanceOf(ApiException.class);
    }
}
