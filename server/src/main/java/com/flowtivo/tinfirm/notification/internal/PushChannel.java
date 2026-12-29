package com.flowtivo.tinfirm.notification.internal;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.text.Texts;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.PushCalls;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;

import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * Notifications to a member's browsers (ADR-0133), also while Tinfirm is not open: through the push service of each
 * browser, encrypted for that browser alone ({@link PushEncryption}). The message has the form of Declarative Web Push,
 * which Safari shows by itself; the web app's worker ({@code push-worker.js}) shows it in the other browsers.
 */
@Component
class PushChannel implements Channel {

    /** What a lock screen shows at most; the inbox has the rest. */
    private static final int MAX_BODY = 1000;

    /** A signature serves a push service this long: Apple asks for no new one within an hour. */
    private static final Duration SIGNED = Duration.ofHours(12);

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final PushCalls push;

    private final TinfirmProperties properties;

    private final TimeSource time;

    private record Signed(String publicKey, String audience) {
    }

    private final Cache<Signed, String> signatures = Caffeine.newBuilder()
        .maximumSize(1000)
        .expireAfterWrite(SIGNED.dividedBy(2))
        .build();

    PushChannel(PushCalls push, TinfirmProperties properties, TimeSource time) {
        this.push = push;
        this.properties = properties;
        this.time = time;
    }

    @Override
    public ChannelKind kind() {
        return ChannelKind.PUSH;
    }

    @Override
    public Sent send(Target target, Outgoing outgoing) {
        DeviceStore.Row browser = Objects.requireNonNull(target.device());
        PushKeys keys = PushKeys.parse(Objects.requireNonNull(target.token()));
        Instant now = time.now();
        Duration left = Duration.between(now, outgoing.until());
        String audience = PushCalls.origin(target.address());
        String authorization = signatures.get(new Signed(keys.publicKey(), audience),
                key -> keys.authorization(audience, properties.publicUrl().toString(), now.plus(SIGNED)));
        CallResult<Boolean> sent = push.send(target.address(), authorization,
                PushEncryption.encrypt(message(outgoing), browser.publicKey(), browser.auth()),
                left.isPositive() ? left : Duration.ZERO, outgoing.id().toString().replace("-", ""));
        CallResult.Failure failure = sent.failure();
        if (failure == null) {
            return Sent.arrived();
        }
        return switch (failure.kind()) {
            case NOT_FOUND -> Sent.gone("The browser no longer takes push notifications");
            case RATE_LIMITED, UNAVAILABLE -> Sent.later(failure.message(), failure.retryAfter());
            default -> Sent.refused(failure.message());
        };
    }

    /** The message, cut until it fits. */
    static byte[] message(Outgoing outgoing) {
        for (int max = MAX_BODY;; max /= 2) {
            // 8030 marks the form, as RFC 8030 is Web Push.
            ObjectNode message = JsonNodeFactory.instance.objectNode().put("web_push", 8030);
            message.putObject("notification")
                .put("title", outgoing.subject())
                .put("body", Texts.ellipsis(outgoing.body(), max))
                .put("navigate", outgoing.url())
                .put("tag", outgoing.id().toString());
            byte[] bytes = JSON.writeValueAsString(message).getBytes(StandardCharsets.UTF_8);
            if (bytes.length <= PushEncryption.MAX_BYTES || max <= 1) {
                return bytes;
            }
        }
    }
}
