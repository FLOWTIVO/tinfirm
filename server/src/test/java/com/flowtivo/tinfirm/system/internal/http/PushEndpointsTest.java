package com.flowtivo.tinfirm.system.internal.http;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;

/** The browsers' push services (ADR-0133): any member names an endpoint, so only theirs is taken, over https. */
class PushEndpointsTest {

    private final PushEndpoints endpoints = new Binder().bindOrCreate("tinfirm.push.endpoints", PushEndpoints.class);

    @Test
    void takesTheEndpointsOfTheKnownBrowsersOnly() {
        for (String known : new String[] { "https://fcm.googleapis.com/fcm/send/abc:DEF",
                "https://fcm.googleapis.com/wp/a", "https://updates.push.services.mozilla.com/wpush/v2/abc",
                "https://web.push.apple.com/QAbc", "https://wns2-par02p.notify.windows.com/w/?token=abc%3d" }) {
            assertThat(endpoints.allows(known)).as(known).isTrue();
        }
        for (String other : new String[] { "http://fcm.googleapis.com/a", "https://fcm.googleapis.com:8443/a",
                "https://user@fcm.googleapis.com/a", "https://fcm.googleapis.com/a#b", "https://googleapis.com/a",
                "https://storage.googleapis.com/a", "https://push.apple.com.example.test/a",
                "https://evilpush.apple.com/a", "https://localhost/a", "http://localhost:8080/a",
                "https://169.254.169.254/latest", "ftp://web.push.apple.com/a", "not a url", "" }) {
            assertThat(endpoints.allows(other)).as(other).isFalse();
        }
    }
}
