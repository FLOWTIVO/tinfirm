package com.flowtivo.tinfirm.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Signature;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Push messages (ADR-0133): encrypted as the example of RFC 8291, signed as RFC 8292 says, and never too long. */
class PushEncryptionTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static byte[] bytes(String base64) {
        return Base64.getUrlDecoder().decode(base64);
    }

    private static String base64(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** RFC 8291, section 5 and appendix A: its published keys, salt and result. */
    @Test
    void encryptsAsTheExampleOfTheRfc() throws GeneralSecurityException {
        String own = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
        byte[] encrypted = PushEncryption.encrypt(
                "When I grow up, I want to be a watermelon".getBytes(StandardCharsets.UTF_8),
                bytes("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
                bytes("BTBZMqHH6r4Tts7J_aSIgg"),
                P256.privateKey(bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")), bytes(own),
                bytes("DGv6ra1nlYgDCS1FRnbzlw"));
        assertThat(encrypted).hasSize(144);
        assertThat(base64(encrypted)).startsWith("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlml"
                + "MoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWG"
                + "NWQexSgSxsj_Qulcy4a-fN");
    }

    @Test
    void takesOnlyKeysOnTheCurve() {
        String key = PushKeys.generate().publicKey();
        assertThat(PushEncryption.isPublicKey(key)).isTrue();
        byte[] off = bytes(key);
        off[64] ^= 1;
        assertThat(PushEncryption.isPublicKey(base64(off))).isFalse();
        assertThat(PushEncryption.isPublicKey(base64(new byte[65]))).isFalse();
        assertThat(PushEncryption.isPublicKey(key.substring(4))).isFalse();
        assertThat(PushEncryption.isPublicKey("%%%")).isFalse();
        assertThatIllegalArgumentException().isThrownBy(() -> PushEncryption.encrypt(
                new byte[PushEncryption.MAX_BYTES + 1], key, "BTBZMqHH6r4Tts7J_aSIgg"));
    }

    @Test
    void signsForThePushServiceWithTheCompanysKey() throws GeneralSecurityException {
        PushKeys keys = PushKeys.parse(PushKeys.generate().serialized());
        Instant ends = Instant.parse("2027-01-01T00:00:00Z");
        String header = keys.authorization("https://push.example.test", "https://tinfirm.example.test", ends);
        assertThat(header).matches("vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=" + keys.publicKey());
        String[] parts = header.substring("vapid t=".length(), header.indexOf(',')).split("\\.");
        JsonNode claims = JSON.readTree(bytes(parts[1]));
        assertThat(claims.get("aud").asString()).isEqualTo("https://push.example.test");
        assertThat(claims.get("sub").asString()).isEqualTo("https://tinfirm.example.test");
        assertThat(claims.get("exp").asLong()).isEqualTo(ends.getEpochSecond());
        Signature signature = Signature.getInstance("SHA256withECDSAinP1363Format");
        signature.initVerify(P256.publicKey(bytes(keys.publicKey())));
        signature.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
        assertThat(signature.verify(bytes(parts[2]))).isTrue();
        // Neither the record nor a damaged one says the private key.
        assertThat(keys.toString()).doesNotContain(keys.serialized().substring(keys.serialized().indexOf('.') + 1));
        assertThatIllegalStateException().isThrownBy(() -> PushKeys.parse("no-dot-in-it"))
            .withMessage("The company's push key pair is damaged");
    }

    @Test
    void theLongestMessageFitsInAnyAlphabet() {
        for (String letter : new String[] { "x", "ž", "漢", "😀", "\"" }) {
            byte[] message = PushChannel.message(new Outgoing(UUID.randomUUID(), "Reporter", "Acme", null, "Title",
                    letter.repeat(60), letter.repeat(2000), null, "https://tinfirm.example.test/c/1/conversations/2",
                    "https://tinfirm.example.test/c/1/notifications", Instant.now()));
            assertThat(message.length).as(letter).isLessThanOrEqualTo(PushEncryption.MAX_BYTES);
            JsonNode notification = JSON.readTree(message).get("notification");
            assertThat(notification.get("body").asString()).as(letter).startsWith(letter).endsWith("…");
        }
    }
}
