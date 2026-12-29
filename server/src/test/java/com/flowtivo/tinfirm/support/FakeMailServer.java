package com.flowtivo.tinfirm.support;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

import jakarta.mail.MessagingException;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;

/**
 * An SMTP server for the agents' notifications (TEST FIXTURE ONLY, ADR-0133), in clear text on the loopback address,
 * without a sign-in: it keeps the messages by recipient, and refuses those the test names. Shared by the whole test run;
 * a test looks only at the messages of its own people.
 */
public final class FakeMailServer {

    /** The sender of the test profile. */
    public static final String FROM = "Tinfirm <agents@tinfirm.test>";

    private static final Map<String, List<MimeMessage>> RECEIVED = new ConcurrentHashMap<>();

    private static final Map<String, String> REFUSED = new ConcurrentHashMap<>();

    private static final ServerSocket SOCKET = open();

    private FakeMailServer() {
    }

    private static ServerSocket open() {
        try {
            // A test stub on the loopback address: the plain mail server of an operator's own machine.
            ServerSocket socket = new ServerSocket(0, 50, InetAddress.getLoopbackAddress()); // nosemgrep: java.lang.security.audit.crypto.unencrypted-socket.unencrypted-socket
            Thread.ofVirtual().name("fake-mail-server").start(() -> {
                while (!socket.isClosed()) {
                    try {
                        Socket client = socket.accept();
                        Thread.ofVirtual().start(() -> serve(client));
                    }
                    catch (IOException ex) {
                        return;
                    }
                }
            });
            return socket;
        }
        catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
    }

    public static String host() {
        return SOCKET.getInetAddress().getHostAddress();
    }

    public static int port() {
        return SOCKET.getLocalPort();
    }

    /** The messages to the address, oldest first. */
    public static List<MimeMessage> to(String address) {
        return RECEIVED.getOrDefault(address.toLowerCase(Locale.ROOT), List.of());
    }

    /** Mail to the address is answered with this line, such as {@code 550 5.1.1 No such user}; null to take it again. */
    public static void refuse(String address, @org.jspecify.annotations.Nullable String answer) {
        if (answer == null) {
            REFUSED.remove(address.toLowerCase(Locale.ROOT));
        }
        else {
            REFUSED.put(address.toLowerCase(Locale.ROOT), answer);
        }
    }

    private static void serve(Socket client) {
        try (client;
                BufferedReader in = new BufferedReader(new InputStreamReader(client.getInputStream(),
                        StandardCharsets.UTF_8));
                OutputStream out = client.getOutputStream()) {
            say(out, "220 mail.tinfirm.test ESMTP");
            List<String> recipients = new CopyOnWriteArrayList<>();
            String line;
            while ((line = in.readLine()) != null) {
                String command = line.toUpperCase(Locale.ROOT);
                if (command.startsWith("RCPT TO:")) {
                    String address = line.substring(line.indexOf('<') + 1, line.indexOf('>')).toLowerCase(Locale.ROOT);
                    String refused = REFUSED.get(address);
                    if (refused == null) {
                        recipients.add(address);
                    }
                    say(out, refused == null ? "250 2.1.5 OK" : refused);
                }
                else if (command.equals("DATA")) {
                    say(out, "354 Go ahead");
                    MimeMessage message = message(in);
                    recipients.forEach(address -> RECEIVED
                        .computeIfAbsent(address, key -> new CopyOnWriteArrayList<>())
                        .add(message));
                    recipients.clear();
                    say(out, "250 2.0.0 Taken");
                }
                else if (command.equals("QUIT")) {
                    say(out, "221 2.0.0 Bye");
                    return;
                }
                else {
                    say(out, "250 OK");
                }
            }
        }
        catch (IOException | MessagingException ex) {
            // The client went away: the test sees no message.
        }
    }

    private static MimeMessage message(BufferedReader in) throws IOException, MessagingException {
        StringBuilder text = new StringBuilder();
        String line;
        while ((line = in.readLine()) != null && !line.equals(".")) {
            text.append(line.startsWith(".") ? line.substring(1) : line).append("\r\n");
        }
        return new MimeMessage(Session.getInstance(new Properties()),
                new ByteArrayInputStream(text.toString().getBytes(StandardCharsets.UTF_8)));
    }

    private static void say(OutputStream out, String line) throws IOException {
        out.write((line + "\r\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
    }
}
