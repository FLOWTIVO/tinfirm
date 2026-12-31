package com.flowtivo.tinfirm.support;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;

import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.verification.LoggedRequest;

/**
 * A push service with its browsers for the agents' notifications (TEST FIXTURE ONLY, ADR-0133): one WireMock server
 * takes the messages, and each browser of a test decrypts its own (RFC 8291) with keys only it has, written here a second
 * time so that the server's encryption is checked by another reading of the RFC.
 */
public final class FakePushService {

    private static final WireMockServer SERVER = new WireMockServer(StubServers.options().dynamicPort());

    private static final Base64.Encoder BASE64 = Base64.getUrlEncoder().withoutPadding();

    static {
        SERVER.start();
    }

    private FakePushService() {
    }

    public static WireMockServer server() {
        return SERVER;
    }

    /** A browser that subscribed. */
    public static Browser browser() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"));
            byte[] auth = new byte[16];
            new SecureRandom().nextBytes(auth);
            Browser browser = new Browser("/push/" + UUID.randomUUID(), generator.generateKeyPair(), auth);
            browser.answers(201);
            return browser;
        }
        catch (GeneralSecurityException ex) {
            throw new IllegalStateException(ex);
        }
    }

    public record Browser(String path, KeyPair keys, byte[] auth) {

        public String endpoint() {
            return "http://localhost:" + SERVER.port() + path;
        }

        /** Its subscription, as the web app sends it. */
        public Map<String, Object> subscription(String label) {
            return Map.of("endpoint", endpoint(), "p256dh", BASE64.encodeToString(point()), "auth",
                    BASE64.encodeToString(auth), "label", label);
        }

        private byte[] point() {
            ECPoint point = ((ECPublicKey) keys.getPublic()).getW();
            return ByteBuffer.allocate(65).put((byte) 4).put(coordinate(point.getAffineX()))
                .put(coordinate(point.getAffineY())).array();
        }

        private static byte[] coordinate(BigInteger number) {
            byte[] bytes = number.toByteArray();
            byte[] fixed = new byte[32];
            for (int i = 1; i <= Math.min(32, bytes.length); i++) {
                fixed[32 - i] = bytes[bytes.length - i];
            }
            return fixed;
        }

        /** The service answers its messages with this status from now on. */
        public void answers(int status) {
            SERVER.stubFor(post(urlEqualTo(path)).willReturn(aResponse().withStatus(status)));
        }

        public List<LoggedRequest> requests() {
            return SERVER.findAll(postRequestedFor(urlEqualTo(path)));
        }

        /** The messages it got, as it reads them. */
        public List<String> messages() {
            return requests().stream().map(request -> decrypt(request.getBody())).toList();
        }

        private String decrypt(byte[] body) {
            try {
                byte[] salt = Arrays.copyOfRange(body, 0, 16);
                int length = body[20];
                byte[] sender = Arrays.copyOfRange(body, 21, 21 + length);
                KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
                agreement.init(keys.getPrivate());
                agreement.doPhase(KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(
                        new ECPoint(new BigInteger(1, Arrays.copyOfRange(sender, 1, 33)),
                                new BigInteger(1, Arrays.copyOfRange(sender, 33, 65))),
                        ((ECPublicKey) keys.getPublic()).getParams())), true);
                byte[] input = hmac(hmac(auth, agreement.generateSecret()), concat("WebPush: info\0".getBytes(
                        StandardCharsets.US_ASCII), point(), sender, new byte[] { 1 }));
                byte[] pseudorandom = hmac(salt, input);
                byte[] key = Arrays.copyOf(hmac(pseudorandom,
                        "Content-Encoding: aes128gcm\0\1".getBytes(StandardCharsets.US_ASCII)), 16);
                byte[] nonce = Arrays.copyOf(hmac(pseudorandom,
                        "Content-Encoding: nonce\0\1".getBytes(StandardCharsets.US_ASCII)), 12);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
                byte[] text = cipher.doFinal(body, 21 + length, body.length - 21 - length);
                if (text[text.length - 1] != 2) {
                    throw new IllegalStateException("No delimiter of a last record");
                }
                return new String(text, 0, text.length - 1, StandardCharsets.UTF_8);
            }
            catch (GeneralSecurityException ex) {
                throw new IllegalStateException(ex);
            }
        }

        private static byte[] hmac(byte[] key, byte[] text) throws GeneralSecurityException {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(text);
        }

        private static byte[] concat(byte[]... parts) {
            ByteBuffer all = ByteBuffer.allocate(Arrays.stream(parts).mapToInt(part -> part.length).sum());
            for (byte[] part : parts) {
                all.put(part);
            }
            return all.array();
        }
    }
}
