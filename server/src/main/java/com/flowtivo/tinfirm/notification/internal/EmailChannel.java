package com.flowtivo.tinfirm.notification.internal;

import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.Objects;
import java.util.Properties;

import org.eclipse.angus.mail.smtp.SMTPAddressFailedException;
import org.eclipse.angus.mail.smtp.SMTPSendFailedException;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.NoTransaction;

import jakarta.mail.AuthenticationFailedException;
import jakarta.mail.Message;
import jakarta.mail.MessagingException;
import jakarta.mail.SendFailedException;
import jakarta.mail.Session;
import jakarta.mail.Transport;
import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;

/**
 * Notifications by email (ADR-0133), over SMTP to the operator's mail server: plain text only, so that nothing an agent
 * writes is markup, one person each, marked as automatic so that no out-of-office answers it, and with the same message
 * id at each try. The server's certificate is always checked. No answer of the server is kept beyond its status: it may
 * repeat an address.
 */
@Component
class EmailChannel implements Channel {

    private static final Logger log = LoggerFactory.getLogger(EmailChannel.class);

    private final MailProperties properties;

    private final TimeSource time;

    private final @Nullable Session session;

    EmailChannel(MailProperties properties, TimeSource time) {
        this.properties = properties;
        this.time = time;
        this.session = properties.configured() ? Session.getInstance(settings(properties)) : null;
    }

    private static Properties settings(MailProperties mail) {
        Properties settings = new Properties();
        // "smtps" is SMTP inside TLS from the first byte; the settings of the two are named apart.
        String protocol = protocol(mail);
        String prefix = "mail." + protocol + ".";
        String timeout = Long.toString(mail.timeout().toMillis());
        settings.setProperty("mail.transport.protocol", protocol);
        settings.setProperty(prefix + "host", mail.host());
        settings.setProperty(prefix + "port", Integer.toString(mail.effectivePort()));
        settings.setProperty(prefix + "connectiontimeout", timeout);
        settings.setProperty(prefix + "timeout", timeout);
        settings.setProperty(prefix + "writetimeout", timeout);
        settings.setProperty(prefix + "auth", Boolean.toString(!mail.username().isEmpty()));
        settings.setProperty(prefix + "ssl.checkserveridentity", "true");
        if (mail.security() == MailProperties.Security.STARTTLS) {
            settings.setProperty(prefix + "starttls.enable", "true");
            settings.setProperty(prefix + "starttls.required", "true");
        }
        return settings;
    }

    private static String protocol(MailProperties mail) {
        return mail.security() == MailProperties.Security.TLS ? "smtps" : "smtp";
    }

    @Override
    public ChannelKind kind() {
        return ChannelKind.EMAIL;
    }

    @Override
    public Sent send(Target target, Outgoing outgoing) {
        NoTransaction.require("An email");
        Session mail = session;
        if (mail == null) {
            return Sent.refused("The deployment names no mail server");
        }
        MimeMessage message;
        InternetAddress to;
        try {
            to = new InternetAddress(target.address(), true);
            message = message(mail, to, outgoing);
        }
        catch (AddressException ex) {
            return Sent.refused("The person's email address is not one mail can be sent to");
        }
        catch (MessagingException ex) {
            log.warn("The email of delivery {} could not be written", outgoing.id(), ex);
            return Sent.refused("The email could not be written");
        }
        try (Transport transport = mail.getTransport(protocol(properties))) {
            transport.connect(properties.host(), properties.effectivePort(),
                    properties.username().isEmpty() ? null : properties.username(),
                    properties.password().isEmpty() ? null : properties.password());
            transport.sendMessage(message, new InternetAddress[] { to });
            return Sent.arrived();
        }
        catch (AuthenticationFailedException ex) {
            return Sent.later("The mail server refused Tinfirm's sign-in (TINFIRM_MAIL_USERNAME and "
                    + "TINFIRM_MAIL_PASSWORD)", null);
        }
        catch (SendFailedException ex) {
            return refused(ex);
        }
        catch (MessagingException ex) {
            // The class says enough: a message of the mail library may repeat what the server said.
            Throwable cause = ex.getNextException() != null ? ex.getNextException()
                    : ex.getCause() != null ? ex.getCause() : ex;
            return Sent.later("The mail server could not be reached (" + cause.getClass().getSimpleName() + ")", null);
        }
    }

    /** The server took the connection and refused the message: for good with 5xx, for now with 4xx. */
    private static Sent refused(SendFailedException refusal) {
        int status = 0;
        Exception cause = refusal;
        for (int depth = 0; cause != null && depth < 10; depth++) {
            if (cause instanceof SMTPAddressFailedException address) {
                status = address.getReturnCode();
            }
            else if (cause instanceof SMTPSendFailedException send && status == 0) {
                status = send.getReturnCode();
            }
            cause = cause instanceof MessagingException messaging ? messaging.getNextException() : null;
        }
        if (status >= 500) {
            return Sent.refused("The mail server refused the email (" + status + ")");
        }
        return Sent.later("The mail server did not take the email"
                + (status > 0 ? " (" + status + ")" : ""), null);
    }

    private MimeMessage message(Session mail, InternetAddress to, Outgoing outgoing) throws MessagingException {
        InternetAddress from = properties.sender();
        String domain = Objects.requireNonNull(from.getAddress()).substring(from.getAddress().lastIndexOf('@') + 1);
        MimeMessage message = new MimeMessage(mail) {
            @Override
            protected void updateMessageID() throws MessagingException {
                // The same at each try, so that a server that took one twice may drop the second.
                setHeader("Message-ID", "<" + outgoing.id() + "@" + domain + ">");
            }
        };
        message.setFrom(from);
        message.setRecipient(Message.RecipientType.TO, to);
        message.setSubject(oneLine(outgoing.subject()), StandardCharsets.UTF_8.name());
        message.setSentDate(Date.from(time.now()));
        // RFC 3834: automatic, so nothing answers it by itself; the second is Exchange's.
        message.setHeader("Auto-Submitted", "auto-generated");
        message.setHeader("X-Auto-Response-Suppress", "All");
        message.setText(text(outgoing), StandardCharsets.UTF_8.name());
        message.saveChanges();
        return message;
    }

    private static String text(Outgoing outgoing) {
        return (outgoing.body() + "\n\nOpen in Tinfirm: " + outgoing.url() + "\n\n-- \n" + outgoing.signature()
                + "\nAnswers to this email are not read: reply in Tinfirm.\nSwitch these emails off: "
                + outgoing.settingsUrl() + "\n").replace("\n", "\r\n");
    }

    /** A header holds one line. */
    static String oneLine(String text) {
        return text.replaceAll("[\\p{Cntrl}\\u2028\\u2029]+", " ").strip();
    }
}
