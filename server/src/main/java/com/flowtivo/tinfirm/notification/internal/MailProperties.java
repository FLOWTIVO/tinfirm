package com.flowtivo.tinfirm.notification.internal;

import java.time.Duration;

import org.jspecify.annotations.Nullable;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;

/**
 * The operator's mail server for the agents' notifications (ADR-0133, {@code TINFIRM_MAIL_*}). Without a host, no
 * company can switch email on.
 *
 * @param host     the SMTP server; empty for none
 * @param port     0 for the usual port of the security: 587, 465 or 25
 * @param security how the connection is protected
 * @param username the sign-in; empty for none
 * @param from     the sender: an address, or a name with one ({@code Tinfirm <agents@example.com>})
 * @param timeout  of the connection, and of each answer
 */
@ConfigurationProperties("tinfirm.mail")
record MailProperties(@DefaultValue("") String host, @DefaultValue("0") int port,
        @DefaultValue("STARTTLS") Security security, @DefaultValue("") String username,
        @DefaultValue("") String password, @DefaultValue("") String from,
        @DefaultValue("PT20S") Duration timeout) {

    /** {@code STARTTLS} and {@code TLS} refuse a server without a valid certificate; {@code NONE} sends in clear text. */
    enum Security {

        STARTTLS(587), TLS(465), NONE(25);

        private final int port;

        Security(int port) {
            this.port = port;
        }
    }

    MailProperties {
        host = host.strip();
        username = username.strip();
        from = from.strip();
        if (!host.isEmpty()) {
            if (from.isEmpty()) {
                throw new IllegalArgumentException("TINFIRM_MAIL_FROM is empty: name the sender of the notifications, "
                        + "such as \"Tinfirm <agents@example.com>\"");
            }
            address(from);
            if (port < 0 || port > 65535) {
                throw new IllegalArgumentException("TINFIRM_MAIL_PORT must be a port, 1 to 65535");
            }
            if (username.isEmpty() != password.isEmpty()) {
                throw new IllegalArgumentException("TINFIRM_MAIL_USERNAME and TINFIRM_MAIL_PASSWORD go together");
            }
            if (security == Security.NONE && !username.isEmpty()) {
                throw new IllegalArgumentException("TINFIRM_MAIL_SECURITY=NONE would send TINFIRM_MAIL_PASSWORD in "
                        + "clear text: use STARTTLS or TLS, or a server that asks for no password");
            }
        }
        if (timeout.isNegative() || timeout.isZero() || timeout.compareTo(Duration.ofMinutes(1)) > 0) {
            throw new IllegalArgumentException("TINFIRM_MAIL_TIMEOUT must be more than 0 and at most PT1M");
        }
    }

    boolean configured() {
        return !host.isEmpty();
    }

    int effectivePort() {
        return port != 0 ? port : security.port;
    }

    /** The sender's address without its name; null while no server is configured. */
    @Nullable String fromAddress() {
        return configured() ? address(from).getAddress() : null;
    }

    InternetAddress sender() {
        return address(from);
    }

    private static InternetAddress address(String from) {
        try {
            InternetAddress address = new InternetAddress(from, true);
            address.validate();
            return address;
        }
        catch (AddressException ex) {
            throw new IllegalArgumentException("TINFIRM_MAIL_FROM is not an email address, nor a name with one such as "
                    + "\"Tinfirm <agents@example.com>\"");
        }
    }

    @Override
    public String toString() {
        return "MailProperties[host=" + host + ", port=" + effectivePort() + ", security=" + security + ", from=" + from
                + "]";
    }
}
