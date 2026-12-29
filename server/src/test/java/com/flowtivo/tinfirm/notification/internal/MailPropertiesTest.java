package com.flowtivo.tinfirm.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import java.time.Duration;

import org.junit.jupiter.api.Test;

/** The operator's mail server (ADR-0133): the server refuses to start with settings that cannot work or leak. */
class MailPropertiesTest {

    private static MailProperties mail(String host, int port, MailProperties.Security security, String username,
            String password, String from, Duration timeout) {
        return new MailProperties(host, port, security, username, password, from, timeout);
    }

    private static MailProperties with(int port, MailProperties.Security security, String username, String password,
            String from) {
        return mail("smtp.example.test", port, security, username, password, from, Duration.ofSeconds(20));
    }

    @Test
    void withoutAHostThereIsNoMailServerAndThePortFollowsTheSecurity() {
        MailProperties none = mail("", 0, MailProperties.Security.STARTTLS, "", "", "", Duration.ofSeconds(20));
        assertThat(none.configured()).isFalse();
        assertThat(none.fromAddress()).isNull();
        assertThat(with(0, MailProperties.Security.STARTTLS, "", "", "a@example.test").effectivePort()).isEqualTo(587);
        assertThat(with(0, MailProperties.Security.TLS, "", "", "a@example.test").effectivePort()).isEqualTo(465);
        assertThat(with(0, MailProperties.Security.NONE, "", "", "a@example.test").effectivePort()).isEqualTo(25);
        assertThat(with(2525, MailProperties.Security.NONE, "", "", "a@example.test").effectivePort())
            .isEqualTo(2525);
    }

    @Test
    void theSenderIsAnAddressOrANameWithOneAndThePasswordIsNeverPrinted() {
        MailProperties named = with(0, MailProperties.Security.TLS, "user", "test-mail-password",
                "Tinfirm <agents@example.test>");
        assertThat(named.fromAddress()).isEqualTo("agents@example.test");
        assertThat(named.sender().getPersonal()).isEqualTo("Tinfirm");
        assertThat(named.toString()).doesNotContain("test-mail-password", "user");
    }

    @Test
    void refusesWhatCannotWorkOrWouldLeak() {
        for (String from : new String[] { "", "Tinfirm", "a@b, c@d", "nobody@" }) {
            assertThatIllegalArgumentException().as(from)
                .isThrownBy(() -> with(0, MailProperties.Security.TLS, "", "", from))
                .withMessageContaining("TINFIRM_MAIL_FROM");
        }
        assertThatIllegalArgumentException().isThrownBy(() -> with(70000, MailProperties.Security.TLS, "", "",
                "a@example.test")).withMessageContaining("TINFIRM_MAIL_PORT");
        assertThatIllegalArgumentException().isThrownBy(() -> with(0, MailProperties.Security.TLS, "user", "",
                "a@example.test")).withMessageContaining("go together");
        assertThatIllegalArgumentException().isThrownBy(() -> with(0, MailProperties.Security.NONE, "user",
                "test-mail-password", "a@example.test"))
            .withMessageContaining("clear text")
            .withMessageNotContaining("test-mail-password");
        assertThatIllegalArgumentException().isThrownBy(() -> mail("smtp.example.test", 0, MailProperties.Security.TLS,
                "", "", "a@example.test", Duration.ofMinutes(5))).withMessageContaining("TINFIRM_MAIL_TIMEOUT");
    }
}
