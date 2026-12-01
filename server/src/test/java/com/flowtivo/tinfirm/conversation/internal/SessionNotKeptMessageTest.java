package com.flowtivo.tinfirm.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** The conversation's notice that its agent's session could not be kept (R20-7): the reason, and what it means. */
class SessionNotKeptMessageTest {

    @Test
    void theNoticeNamesTheServersReasonOrTheHosts() {
        assertThat(TurnService.sessionNotKeptMessage("it holds what looks like a credential (AWS access key)"))
            .startsWith("The agent's session could not be kept for the next turn: it holds what looks like a "
                    + "credential (AWS access key). A turn on another runner host starts a new session")
            .endsWith("Keep credentials in the company's secrets, not in messages.");
        assertThat(TurnService.sessionNotKeptMessage(null))
            .contains("the runner host found what looks like a credential in it");
    }
}
