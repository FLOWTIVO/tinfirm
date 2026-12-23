package com.flowtivo.tinfirm.chat.internal;

import java.text.ParseException;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.net.OutboundUrls;
import com.flowtivo.tinfirm.shared.security.BearerHeader;
import com.flowtivo.tinfirm.shared.security.PublishedKeys;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.ChatCalls;
import com.flowtivo.tinfirm.system.ChatSystemInfo;
import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;

import tools.jackson.databind.JsonNode;

/**
 * The Bot Framework's token of an activity (the package 5 contract, §5.2, C1, C2, threat model 11.1 and 11.9): the
 * bearer JWT's RS256 signature against the keys the Bot Framework's OpenID metadata names ({@link PublishedKeys}),
 * {@code iss} {@code https://api.botframework.com}, {@code aud} the system's app id, {@code exp} and {@code nbf} with
 * five minutes' skew, the key's endorsements naming {@code msteams}, the {@code serviceurl} claim (so named, lower
 * case) equal to the activity's {@code serviceUrl}, whose origin is the system's base URL, and the activity's tenant
 * ({@code channelData.tenant.id}) the system's.
 * <p>
 * What the token does not prove: it authenticates the connector, not the activity, and is valid for about an hour, so
 * whoever captures one in front of the server can post any activity until it expires while its {@code serviceurl}
 * matches. The dedupe and these checks are the mitigations; the TLS endpoint is inside the trust boundary (§5.2).
 */
@Component
class TeamsVerifier {

    private static final Logger log = LoggerFactory.getLogger(TeamsVerifier.class);

    static final String ISSUER = "https://api.botframework.com";

    static final Duration SKEW = Duration.ofMinutes(5);

    private record Keys(JWKSet set, Map<String, List<String>> endorsements) {
    }

    private final PublishedKeys<Keys> keys;

    private final ChatCalls calls;

    private final TimeSource time;

    TeamsVerifier(ChatCalls calls, TimeSource time) {
        this.calls = calls;
        this.time = time;
        this.keys = new PublishedKeys<>(time);
    }

    /** Why the token does not verify the activity for the system, or null when it does. */
    @Nullable String problem(ChatSystemInfo system, @Nullable String authorization) {
        if (BearerHeader.token(authorization).isEmpty()) {
            return "no bearer token";
        }
        SignedJWT jwt;
        try {
            jwt = jwt(authorization);
        }
        catch (ParseException ex) {
            return "not a JWT";
        }
        if (!JWSAlgorithm.RS256.equals(jwt.getHeader().getAlgorithm())) {
            return "not RS256";
        }
        String kid = jwt.getHeader().getKeyID();
        Keys current = keys(system, kid);
        JWK key = current != null && kid != null ? current.set().getKeyByKeyId(kid) : null;
        if (key == null || !(key instanceof RSAKey rsa)) {
            return "an unknown key";
        }
        if (!current.endorsements().getOrDefault(kid, List.of()).contains("msteams")) {
            return "a key not endorsed for msteams";
        }
        try {
            if (!jwt.verify(new RSASSAVerifier(rsa))) {
                return "a bad signature";
            }
        }
        catch (JOSEException ex) {
            return "a signature that cannot be checked";
        }
        JWTClaimsSet claims;
        try {
            claims = jwt.getJWTClaimsSet();
        }
        catch (ParseException ex) {
            return "unreadable claims";
        }
        Instant now = time.now();
        if (!ISSUER.equals(claims.getIssuer())) {
            return "another issuer";
        }
        if (claims.getAudience() == null || system.appId() == null
                || claims.getAudience().stream().noneMatch(audience -> audience.equalsIgnoreCase(system.appId()))) {
            return "another audience";
        }
        Date expires = claims.getExpirationTime();
        if (expires == null || expires.toInstant().plus(SKEW).isBefore(now)) {
            return "expired";
        }
        Date notBefore = claims.getNotBeforeTime();
        if (notBefore != null && notBefore.toInstant().minus(SKEW).isAfter(now)) {
            return "not valid yet";
        }
        return null;
    }

    /**
     * The activity's own checks, once the token verified: its {@code serviceUrl} is the token's {@code serviceurl}
     * claim and on the system's origin, and its tenant is the system's (C2). Why not, or null.
     */
    @Nullable String activityProblem(ChatSystemInfo system, String authorization, JsonNode activity) {
        String serviceUrl = SlackEvents.text(activity, "serviceUrl");
        Object claimed;
        try {
            claimed = jwt(authorization).getJWTClaimsSet().getClaim("serviceurl");
        }
        catch (ParseException ex) {
            return "unreadable claims";
        }
        if (serviceUrl == null || !(claimed instanceof String claim) || !same(claim, serviceUrl)) {
            return "a serviceurl claim that is not the activity's";
        }
        String origin = OutboundUrls.origin(serviceUrl);
        if (origin == null || !origin.equals(OutboundUrls.origin(system.system().baseUrl()))) {
            return "a serviceUrl outside the system's origin";
        }
        String tenant = SlackEvents.text(activity.path("channelData").path("tenant"), "id");
        if (tenant == null || system.tenantId() == null || !tenant.equalsIgnoreCase(system.tenantId())) {
            return "another tenant";
        }
        return null;
    }

    private static SignedJWT jwt(@Nullable String authorization) throws ParseException {
        return SignedJWT.parse(BearerHeader.token(authorization).orElse(""));
    }

    private static boolean same(String a, String b) {
        return trim(a).equalsIgnoreCase(trim(b));
    }

    private static String trim(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }

    private @Nullable Keys keys(ChatSystemInfo system, @Nullable String kid) {
        return keys.get(known -> kid == null || known.set().getKeyByKeyId(kid) != null, () -> fetch(system));
    }

    private @Nullable Keys fetch(ChatSystemInfo system) {
        CallResult<String> fetched = calls.teamsKeys(system.system());
        if (fetched.failure() != null) {
            log.warn("The Bot Framework's keys could not be read: {}", fetched.failureMessage());
            return null;
        }
        return parse(Objects.requireNonNull(fetched.value()));
    }

    private static @Nullable Keys parse(String json) {
        try {
            JWKSet set = JWKSet.parse(json);
            Map<String, List<String>> endorsements = new HashMap<>();
            for (JsonNode key : ChatStore.tree(json).path("keys")) {
                String kid = SlackEvents.text(key, "kid");
                if (kid != null) {
                    endorsements.put(kid, ChatStore.list(ChatStore.JSON.convertValue(key.path("endorsements"),
                            List.class)));
                }
            }
            return new Keys(set, endorsements);
        }
        catch (ParseException | RuntimeException ex) {
            log.warn("The Bot Framework's keys are not a JWK set ({})", ex.getClass().getSimpleName());
            return null;
        }
    }
}
