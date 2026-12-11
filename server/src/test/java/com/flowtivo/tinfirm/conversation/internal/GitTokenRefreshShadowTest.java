package com.flowtivo.tinfirm.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.conversation.BindingInfo;
import com.flowtivo.tinfirm.conversation.ConversationBindings;
import com.flowtivo.tinfirm.run.ActiveRun;
import com.flowtivo.tinfirm.run.RunRequests;
import com.flowtivo.tinfirm.runner.RunnerMessages;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.system.RepositoryInfo;
import com.flowtivo.tinfirm.system.Systems;

/**
 * A git token's renewal after its trigger entered shadow mode (ADR-0126, decision 6): a turn that started live asks
 * for a token that pushes, the gate holds that use ({@code Hold.SHADOW}), and the renewal is refused {@code GIT_HELD}
 * with the reason; a workspace whose every repository is read-only, as a shadow conversation's is, is renewed as a
 * read, which the gate lets through.
 */
class GitTokenRefreshShadowTest {

    private static final UUID COMPANY = UUID.randomUUID();

    private static final UUID BINDING = UUID.randomUUID();

    private static final UUID REPOSITORY = UUID.randomUUID();

    private final ConversationBindings bindings = mock(ConversationBindings.class);

    private final Systems systems = mock(Systems.class);

    private final SystemTransactions transactions = mock(SystemTransactions.class);

    private final GitTokenRefresh refresh = new GitTokenRefresh(bindings, systems, mock(BindingTexts.class),
            transactions);

    private final ActiveRun run = new ActiveRun(COMPANY, UUID.randomUUID(), 1, UUID.randomUUID(), UUID.randomUUID(),
            UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), 1);

    private final BindingInfo binding = new BindingInfo(BINDING, COMPANY, run.conversationId(), UUID.randomUUID(),
            BindingInfo.State.BOUND, BindingInfo.How.FIXED, UUID.randomUUID(), UUID.randomUUID(), null, null, null,
            List.of(), null, Instant.parse("2026-12-01T12:00:00Z"));

    GitTokenRefreshShadowTest() {
        RepositoryInfo repository = mock(RepositoryInfo.class);
        when(repository.id()).thenReturn(REPOSITORY);
        when(repository.url()).thenReturn("https://localhost/acme/shop");
        when(systems.repository(COMPANY, REPOSITORY)).thenReturn(Optional.of(repository));
        when(transactions.inCompany(any(), any())).thenAnswer(invocation -> invocation.<Supplier<?>>getArgument(1)
            .get());
    }

    @Test
    void aRenewalOfATokenThatPushesIsRefusedHeldOnceTheTriggerEnteredShadowMode() {
        when(bindings.use(eq(COMPANY), eq(BINDING), eq("run:" + run.runId()), any()))
            .thenReturn(new ConversationBindings.BindingUse.Held(binding, ConversationBindings.Hold.SHADOW,
                    "its trigger is in shadow mode, where nothing is written outside Tinfirm"));

        RunRequests.GitTokenAnswer answer = refresh.refresh(run, List.of(new RunRequests.GitTokenRepository(
                REPOSITORY, BINDING, false)));

        assertThat(answer.tokens()).isEmpty();
        assertThat(answer.refused().get(REPOSITORY)).satisfies(refusal -> {
            assertThat(refusal.code()).isEqualTo(RunnerMessages.GIT_HELD);
            assertThat(refusal.message()).isEqualTo("The token is not renewed now: its trigger is in shadow mode, "
                    + "where nothing is written outside Tinfirm.");
        });
        verify(bindings, never()).read(any(), any(), any(), any());
    }

    @Test
    void aReadOnlyWorkspacesTokenIsRenewedAsARead() {
        when(bindings.read(eq(COMPANY), eq(BINDING), eq("run:" + run.runId()), any()))
            .thenReturn(new ConversationBindings.BindingUse.Held(binding, ConversationBindings.Hold.COMPANY_STOPPED,
                    "the company's runs are stopped"));

        refresh.refresh(run, List.of(new RunRequests.GitTokenRepository(REPOSITORY, BINDING, true)));

        verify(bindings).read(eq(COMPANY), eq(BINDING), eq("run:" + run.runId()), any());
        verify(bindings, never()).use(any(), any(), any(), any());
    }
}
