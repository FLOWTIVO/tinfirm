package com.flowtivo.tinfirm.model.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.model.internal.ModelPricing.Priced;
import com.flowtivo.tinfirm.shared.time.TimeSource;

/**
 * Whether a model has a price at the gateway (ADR-0135), and how long an answer counts: a listed price an hour, a
 * missing one a minute, so that a price an operator adds is found soon; a name the gateway does not list asked about
 * once per read; nothing known, and so nothing refused, while the gateway's list cannot be read or Tinfirm does not
 * manage the gateway; the last list read kept when a later read fails; and never a list read under other settings.
 */
class ModelPricingTest {

    private static final UUID COMPANY = UUID.randomUUID();

    private static final Instant START = Instant.parse("2026-12-30T10:00:00Z");

    private static final Instant SETTINGS = Instant.parse("2026-12-01T08:00:00Z");

    private static final Gateway GATEWAY = new Gateway("http://litellm.test", "sk-TEST-ONLY-admin", false);

    private final LiteLlm litellm = mock(LiteLlm.class);

    private final TimeSource time = mock(TimeSource.class);

    private final ModelPricing pricing = new ModelPricing(litellm, time);

    private Instant now = START;

    @BeforeEach
    void clock() {
        when(time.now()).thenAnswer(call -> now);
        when(litellm.priced(GATEWAY)).thenReturn(Map.of("claude-x", true, "llama-3", false));
        when(litellm.priced(any(), anyString())).thenReturn(Optional.empty());
    }

    private Priced of(String model) {
        return pricing.of(COMPANY, SETTINGS, GATEWAY, model);
    }

    private void later(Duration duration) {
        now = now.plus(duration);
    }

    @Test
    void aListedPriceCountsAnHourAndAMissingOneAMinute() {
        assertThat(of("claude-x")).isEqualTo(Priced.YES);
        assertThat(of("llama-3")).isEqualTo(Priced.NO);
        later(Duration.ofSeconds(59));
        assertThat(of("llama-3")).isEqualTo(Priced.NO);
        verify(litellm, times(1)).priced(GATEWAY);

        // The operator gave it a price: found within a minute.
        when(litellm.priced(GATEWAY)).thenReturn(Map.of("claude-x", true, "llama-3", true));
        later(Duration.ofSeconds(1));
        assertThat(of("llama-3")).isEqualTo(Priced.YES);
        later(Duration.ofMinutes(59));
        assertThat(of("claude-x")).isEqualTo(Priced.YES);
        assertThat(of("llama-3")).isEqualTo(Priced.YES);
        verify(litellm, times(2)).priced(GATEWAY);
        later(Duration.ofMinutes(1));
        assertThat(of("claude-x")).isEqualTo(Priced.YES);
        verify(litellm, times(3)).priced(GATEWAY);
    }

    @Test
    void aNameTheGatewayDoesNotListIsAskedAboutOncePerRead() {
        when(litellm.priced(GATEWAY, "anthropic/claude-new")).thenReturn(Optional.of(false));
        when(litellm.priced(GATEWAY, "anthropic/claude-dated")).thenReturn(Optional.of(true));
        assertThat(of("anthropic/claude-new")).isEqualTo(Priced.NO);
        assertThat(of("anthropic/claude-dated")).isEqualTo(Priced.YES);
        assertThat(of("not-served")).isEqualTo(Priced.UNKNOWN);
        later(Duration.ofSeconds(30));
        assertThat(of("anthropic/claude-new")).isEqualTo(Priced.NO);
        assertThat(of("not-served")).isEqualTo(Priced.UNKNOWN);
        verify(litellm, times(1)).priced(GATEWAY, "anthropic/claude-new");
        verify(litellm, times(1)).priced(GATEWAY, "not-served");
        verify(litellm, times(1)).priced(GATEWAY);
        verify(litellm, never()).priced(GATEWAY, "claude-x");
    }

    @Test
    void theGatewayIsAskedAboutTwoHundredNamesPerRead() {
        for (int i = 0; i < 200; i++) {
            assertThat(of("made-up-" + i)).isEqualTo(Priced.UNKNOWN);
        }
        assertThat(of("made-up-200")).isEqualTo(Priced.NO);
        verify(litellm, never()).priced(GATEWAY, "made-up-200");
        // What was asked before, and what the gateway lists, is still known.
        assertThat(of("made-up-0")).isEqualTo(Priced.UNKNOWN);
        assertThat(of("claude-x")).isEqualTo(Priced.YES);
        later(Duration.ofMinutes(1));
        assertThat(of("made-up-200")).isEqualTo(Priced.UNKNOWN);
    }

    @Test
    void requestsAtTheSameTimeAskAboutNoMoreNames() throws Exception {
        AtomicInteger asked = new AtomicInteger();
        CountDownLatch answers = new CountDownLatch(1);
        when(litellm.priced(any(), anyString())).thenAnswer(call -> {
            asked.incrementAndGet();
            answers.await();
            return Optional.empty();
        });
        List<Future<Priced>> requests = new ArrayList<>();
        try (ExecutorService threads = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 230; i++) {
                String model = "made-up-" + i;
                requests.add(threads.submit(() -> of(model)));
            }
            // The 30 over the limit are refused while the gateway still owes every answer.
            await().atMost(Duration.ofSeconds(10)).until(() -> requests.stream().filter(Future::isDone).count() == 30);
            answers.countDown();
        }
        assertThat(asked).hasValue(200);
        assertThat(requests.stream().map(Future::resultNow).filter(Priced.NO::equals)).hasSize(30);
    }

    @Test
    void requestsForOneNameAtTheSameTimeAskOnce() throws Exception {
        AtomicInteger asked = new AtomicInteger();
        CountDownLatch answers = new CountDownLatch(1);
        when(litellm.priced(GATEWAY, "anthropic/claude-new")).thenAnswer(call -> {
            asked.incrementAndGet();
            answers.await();
            return Optional.of(true);
        });
        List<Future<Priced>> requests = new ArrayList<>();
        try (ExecutorService threads = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 230; i++) {
                requests.add(threads.submit(() -> of("anthropic/claude-new")));
            }
            await().atMost(Duration.ofSeconds(10)).until(() -> asked.get() == 1);
            // They leave the other names their places.
            assertThat(of("not-served")).isEqualTo(Priced.UNKNOWN);
            answers.countDown();
        }
        assertThat(asked).hasValue(1);
        assertThat(requests.stream().map(Future::resultNow)).containsOnly(Priced.YES);
    }

    @Test
    void aListThatCannotBeReadRefusesNothingAndIsNotAskedForAtEveryRequest() {
        when(litellm.priced(GATEWAY)).thenThrow(LiteLlmException.unreachable("LiteLLM cannot be reached"));
        assertThat(of("llama-3")).isEqualTo(Priced.UNKNOWN);
        assertThat(of("claude-x")).isEqualTo(Priced.UNKNOWN);
        assertThat(pricing.withoutPrice(COMPANY, SETTINGS, GATEWAY)).isEmpty();
        verify(litellm, times(1)).priced(GATEWAY);
        later(Duration.ofMinutes(1));
        of("claude-x");
        verify(litellm, times(2)).priced(GATEWAY);
    }

    @Test
    void theLastListIsKeptWhenALaterReadFailsAndForItsSettingsOnly() {
        assertThat(of("llama-3")).isEqualTo(Priced.NO);
        when(litellm.priced(GATEWAY)).thenThrow(LiteLlmException.unreachable("LiteLLM cannot be reached"));
        later(Duration.ofHours(2));
        assertThat(of("llama-3")).isEqualTo(Priced.NO);
        assertThat(of("claude-x")).isEqualTo(Priced.YES);
        // Another gateway's list says nothing of this one's models.
        assertThat(pricing.of(COMPANY, SETTINGS.plusSeconds(1), GATEWAY, "llama-3")).isEqualTo(Priced.UNKNOWN);
    }

    @Test
    void aFailedReadDoesNotPutOffTheFirstReadOfAnotherGateway() {
        Gateway next = new Gateway("http://next.test", "sk-TEST-ONLY-next", false);
        when(litellm.priced(GATEWAY)).thenThrow(LiteLlmException.unreachable("LiteLLM cannot be reached"));
        when(litellm.priced(next)).thenReturn(Map.of("llama-3", false));
        assertThat(of("llama-3")).isEqualTo(Priced.UNKNOWN);
        later(Duration.ofSeconds(1));
        assertThat(pricing.of(COMPANY, SETTINGS.plusSeconds(1), next, "llama-3")).isEqualTo(Priced.NO);
    }

    @Test
    void theModelsWithoutAPriceAreListedSorted() {
        when(litellm.priced(GATEWAY)).thenReturn(Map.of("z", false, "claude-x", true, "a", false));
        assertThat(pricing.withoutPrice(COMPANY, SETTINGS, GATEWAY)).containsExactly("a", "z");
    }

    @Test
    void aGatewayWhoseKeysItsTeamProvidesIsNotAsked() {
        Gateway provided = Gateway.provided("http://bifrost.test", GatewayVendor.GENERIC);
        assertThat(pricing.of(COMPANY, SETTINGS, provided, "llama-3")).isEqualTo(Priced.UNKNOWN);
        assertThat(pricing.withoutPrice(COMPANY, SETTINGS, provided)).isEmpty();
        verifyNoInteractions(litellm);
    }
}
