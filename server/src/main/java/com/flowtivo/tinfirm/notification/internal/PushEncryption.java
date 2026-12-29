package com.flowtivo.tinfirm.notification.internal;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;

import javax.crypto.Cipher;
import javax.crypto.KDF;
import javax.crypto.KeyAgreement;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.HKDFParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Encrypts a push message for one browser (RFC 8291, over RFC 8188's {@code aes128gcm}), with the JDK's own algorithms:
 * the push service, which Google, Mozilla, Apple or Microsoft runs, carries the message and cannot read it. Each message
 * has a key pair and a salt of its own.
 */
final class PushEncryption {

    /** The longest text a push service must take, in bytes (RFC 8291, 4). */
    static final int MAX_BYTES = 3993;

    private static final int RECORD = 4096;

    private static final SecureRandom RANDOM = new SecureRandom();

    private PushEncryption() {
    }

    /** Whether the text is the base64url of a public key a browser may have. */
    static boolean isPublicKey(String base64) {
        try {
            P256.publicKey(Base64.getUrlDecoder().decode(base64));
            return true;
        }
        catch (GeneralSecurityException | IllegalArgumentException ex) {
            return false;
        }
    }

    /**
     * The request's body.
     *
     * @param publicKey the browser's {@code p256dh}
     * @param auth      the browser's {@code auth}
     */
    static byte[] encrypt(byte[] text, String publicKey, String auth) {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"));
            KeyPair own = generator.generateKeyPair();
            byte[] salt = new byte[16];
            RANDOM.nextBytes(salt);
            return encrypt(text, Base64.getUrlDecoder().decode(publicKey), Base64.getUrlDecoder().decode(auth),
                    (ECPrivateKey) own.getPrivate(), P256.point((ECPublicKey) own.getPublic()), salt);
        }
        catch (GeneralSecurityException ex) {
            throw new IllegalStateException(ex);
        }
    }

    static byte[] encrypt(byte[] text, byte[] browser, byte[] auth, ECPrivateKey ownPrivate, byte[] own, byte[] salt)
            throws GeneralSecurityException {
        if (text.length > MAX_BYTES) {
            throw new IllegalArgumentException("A push message holds at most " + MAX_BYTES + " bytes");
        }
        KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
        agreement.init(ownPrivate);
        agreement.doPhase(P256.publicKey(browser), true);
        byte[] info = ByteBuffer.allocate(14 + 2 * P256.POINT)
            .put("WebPush: info\0".getBytes(StandardCharsets.US_ASCII))
            .put(browser)
            .put(own)
            .array();
        byte[] input = derive(auth, agreement.generateSecret(), info, 32);
        byte[] key = derive(salt, input, "Content-Encoding: aes128gcm\0".getBytes(StandardCharsets.US_ASCII), 16);
        byte[] nonce = derive(salt, input, "Content-Encoding: nonce\0".getBytes(StandardCharsets.US_ASCII), 12);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        // The text with the delimiter of the last record.
        byte[] encrypted = cipher.doFinal(ByteBuffer.allocate(text.length + 1).put(text).put((byte) 2).array());
        return ByteBuffer.allocate(16 + 4 + 1 + own.length + encrypted.length)
            .put(salt)
            .putInt(RECORD)
            .put((byte) own.length)
            .put(own)
            .put(encrypted)
            .array();
    }

    private static byte[] derive(byte[] salt, byte[] input, byte[] info, int length) throws GeneralSecurityException {
        return KDF.getInstance("HKDF-SHA256")
            .deriveData(HKDFParameterSpec.ofExtract().addSalt(salt).addIKM(input).thenExpand(info, length));
    }
}
