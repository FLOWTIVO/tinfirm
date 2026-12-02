package com.flowtivo.tinfirm.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.Test;

/**
 * A conversation's own branch (R20-6): its key and six characters of its id's hash, so that two conversations with the
 * same key, on two instances or after a restore, never share a branch; at most 100 characters, a valid branch name
 * (V089's check); the same for the same id.
 */
class ConversationBranchTest {

    private static final String SHAPE = "agent/[a-z0-9]([a-z0-9-]*[a-z0-9])?-[a-z2-7]{6}";

    @Test
    void theBranchIsTheKeyAndASuffixOfTheId() {
        UUID id = UUID.fromString("01934f2a-1b2c-7d3e-8f40-0123456789ab");
        String branch = ConversationInfo.newBranch("shop-123-builder-1", id);

        assertThat(branch).startsWith("agent/shop-123-builder-1-").matches(SHAPE).hasSize(6 + 18 + 1 + 6);
        assertThat(ConversationInfo.newBranch("shop-123-builder-1", id)).as("the same for the same id")
            .isEqualTo(branch);
    }

    @Test
    void theSameKeyGetsAnotherBranchForAnotherConversation() {
        Set<String> branches = new HashSet<>();
        for (int i = 0; i < 1000; i++) {
            branches.add(ConversationInfo.newBranch("builder-246", UUID.randomUUID()));
        }
        assertThat(branches).hasSizeGreaterThan(995).allMatch(branch -> branch.matches(SHAPE));
    }

    @Test
    void aLongKeyIsCutSoThatTheWholeFitsAHundredCharacters() {
        String key = "a".repeat(80) + "-builder-12345";
        String branch = ConversationInfo.newBranch(key, UUID.randomUUID());

        assertThat(branch).hasSizeLessThanOrEqualTo(ConversationInfo.MAX_BRANCH_LENGTH).matches(SHAPE);
        String cutAtHyphen = "b".repeat(86) + "-c";
        assertThat(ConversationInfo.newBranch(cutAtHyphen, UUID.randomUUID())).as("no hyphen before the suffix's")
            .matches(SHAPE)
            .doesNotContain("--");
    }

    @Test
    void aConversationFromBeforeKeepsAgentSlashKey() {
        ConversationInfo before = new ConversationInfo(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
                "builder-1", "Title", ConversationInfo.Place.TINFIRM_THREAD, ConversationInfo.Origin.APP,
                UUID.randomUUID(), null, com.flowtivo.tinfirm.runner.RuntimeKind.CLAUDE_CODE, UUID.randomUUID(), null, null,
                java.util.List.of(), java.util.List.of(), ConversationInfo.State.OPEN, null, null, null,
                ConversationInfo.WaitingOn.NONE, null, null, 0, null, null, null, java.time.Instant.now(),
                java.time.Instant.now());

        assertThat(before.branch()).isNull();
        assertThat(before.branchName()).isEqualTo("agent/builder-1");
        assertThat(before.withNewBranch().branchName()).startsWith("agent/builder-1-").matches(SHAPE);
    }
}
