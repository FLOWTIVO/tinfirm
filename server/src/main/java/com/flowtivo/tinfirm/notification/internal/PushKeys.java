package com.flowtivo.tinfirm.notification.internal;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.time.Instant;
import java.util.Base64;

import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;

/**
 * A company's key pair for push notifications (VAPID, RFC 8292): its members' browsers subscribe with the public key, and
 * their push services take messages only from who signs with the private one.
 *
 * @param publicKey the public key's point in base64url, as a browser takes it
 */
record PushKeys(String publicKey, ECPrivateKey privateKey) {

    private static final Base64.Encoder BASE64 = Base64.getUrlEncoder().withoutPadding();

    private static final JsonMapper JSON = JsonMapper.builder().build();

    static PushKeys generate() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"));
            KeyPair pair = generator.generateKeyPair();
            return new PushKeys(BASE64.encodeToString(P256.point((ECPublicKey) pair.getPublic())),
                    (ECPrivateKey) pair.getPrivate());
        }
        catch (GeneralSecurityException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /** Both keys as the vault holds them. */
    String serialized() {
        return publicKey + "." + BASE64.encodeToString(P256.scalar(privateKey));
    }

    static PushKeys parse(String serialized) {
        try {
            int dot = serialized.indexOf('.');
            return new PushKeys(serialized.substring(0, dot),
                    P256.privateKey(Base64.getUrlDecoder().decode(serialized.substring(dot + 1))));
        }
        catch (GeneralSecurityException | RuntimeException ex) {
            // Without the cause: it may repeat the key.
            throw new IllegalStateException("The company's push key pair is damaged");
        }
    }

    /**
     * The {@code Authorization} of a message (RFC 8292, 3): a JWT for the push service's origin, with the key.
     *
     * @param audience the origin of the push service
     * @param subject  whom the push service may turn to: this Tinfirm's address
     */
    String authorization(String audience, String subject, Instant expiresAt) {
        String unsigned = json(JsonNodeFactory.instance.objectNode().put("typ", "JWT").put("alg", "ES256").toString())
                + "." + json(JSON.writeValueAsString(JsonNodeFactory.instance.objectNode()
                    .put("aud", audience)
                    .put("exp", expiresAt.getEpochSecond())
                    .put("sub", subject)));
        try {
            Signature signature = Signature.getInstance("SHA256withECDSAinP1363Format");
            signature.initSign(privateKey);
            signature.update(unsigned.getBytes(StandardCharsets.US_ASCII));
            return "vapid t=" + unsigned + "." + BASE64.encodeToString(signature.sign()) + ", k=" + publicKey;
        }
        catch (GeneralSecurityException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static String json(String text) {
        return BASE64.encodeToString(text.getBytes(StandardCharsets.UTF_8));
    }

    @Override
    public String toString() {
        return "PushKeys[" + publicKey + "]";
    }
}
