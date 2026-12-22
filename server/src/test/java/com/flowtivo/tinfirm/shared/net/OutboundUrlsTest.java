package com.flowtivo.tinfirm.shared.net;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class OutboundUrlsTest {

    @Test
    void anOriginIsTheSchemeTheHostAndAPortThatIsNotTheDefault() {
        assertThat(OutboundUrls.origin("HTTPS://Slack.example.com/api?x=1")).isEqualTo("https://slack.example.com");
        assertThat(OutboundUrls.origin("https://slack.example.com:443")).isEqualTo("https://slack.example.com");
        assertThat(OutboundUrls.origin("http://localhost:80/")).isEqualTo("http://localhost");
        assertThat(OutboundUrls.origin("http://localhost:8080/")).isEqualTo("http://localhost:8080");
    }

    @Test
    void aUrlWithoutAHostOrWithCredentialsHasNoOrigin() {
        assertThat(OutboundUrls.origin(null)).isNull();
        assertThat(OutboundUrls.origin("/path")).isNull();
        assertThat(OutboundUrls.origin("not a url")).isNull();
        assertThat(OutboundUrls.origin("https://slack.example.com@evil.example/")).isNull();
    }

    @Test
    void everyTrailingSlashGoes() {
        assertThat(OutboundUrls.withoutTrailingSlashes("https://a.example//")).isEqualTo("https://a.example");
        assertThat(OutboundUrls.withoutTrailingSlashes("https://a.example/b")).isEqualTo("https://a.example/b");
        assertThat(OutboundUrls.withoutTrailingSlashes("/")).isEmpty();
    }
}
