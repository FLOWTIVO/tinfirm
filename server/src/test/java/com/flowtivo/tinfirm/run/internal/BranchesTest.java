package com.flowtivo.tinfirm.run.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** The branch of a conversation and the directories of a run's repositories. */
class BranchesTest {

    @Test
    void theBranchIsAgentSlashTheLowerCasedKey() {
        assertThat(Branches.of("shop-123-dev-1")).isEqualTo("agent/shop-123-dev-1");
        assertThat(Branches.of("SHOP-241")).isEqualTo("agent/shop-241");
        assertThat(Branches.of("acme/web#12")).isEqualTo("agent/acme-web-12");
        assertThat(Branches.of(" .Weird key..name! ")).isEqualTo("agent/weird-key.name");
        assertThat(Branches.of("///")).isEqualTo("agent/work");
    }

    @Test
    void aConversationKeyOfNinetyThreeCharactersFitsTheBranch() {
        assertThat(Branches.of("k".repeat(93))).hasSize(99);
        String branch = Branches.of("K".repeat(200));
        assertThat(branch).hasSize(Branches.MAX_BRANCH_LENGTH).startsWith("agent/kkk");
        assertThat(Branches.of("k".repeat(94) + "-x")).hasSize(100).doesNotEndWith("-");
    }
}
