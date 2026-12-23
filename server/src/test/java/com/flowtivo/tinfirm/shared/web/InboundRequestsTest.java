package com.flowtivo.tinfirm.shared.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class InboundRequestsTest {

    @Test
    void aBodyUpToTheLimitIsReadWhole() throws IOException {
        assertThat(InboundRequests.body(request(new byte[8], true), 8)).hasValue(new byte[8]);
        assertThat(InboundRequests.body(request(new byte[8], false), 8)).hasValue(new byte[8]);
        assertThat(InboundRequests.body(request(new byte[0], false), 8)).hasValue(new byte[0]);
    }

    @Test
    void aBodyBeyondTheLimitIsNotReadToItsEnd() throws IOException {
        MockHttpServletRequest announced = request(new byte[100], true);
        assertThat(InboundRequests.body(announced, 8)).isEmpty();
        assertThat(announced.getInputStream().readAllBytes()).hasSize(100);

        MockHttpServletRequest chunked = request(new byte[100], false);
        assertThat(InboundRequests.body(chunked, 8)).isEmpty();
        assertThat(chunked.getInputStream().readAllBytes()).hasSize(91);
    }

    @Test
    void aLimitBeyondTheLargestArrayIsTheLargestArray() throws IOException {
        assertThat(InboundRequests.body(request(new byte[8], false), Long.MAX_VALUE)).hasValue(new byte[8]);
    }

    /** A request with its length announced, or sent in chunks without one. */
    private static MockHttpServletRequest request(byte[] body, boolean announced) {
        MockHttpServletRequest request = new MockHttpServletRequest() {
            @Override
            public long getContentLengthLong() {
                return announced ? super.getContentLengthLong() : -1;
            }
        };
        request.setContent(body);
        return request;
    }
}
