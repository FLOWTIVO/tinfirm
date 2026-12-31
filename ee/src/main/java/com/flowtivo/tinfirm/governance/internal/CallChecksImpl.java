package com.flowtivo.tinfirm.governance.internal;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.CallChecks;
import com.flowtivo.tinfirm.conversation.ConversationWords;
import com.flowtivo.tinfirm.shared.api.model.RunReviewCallRule;
import com.flowtivo.tinfirm.shared.licence.Feature;
import com.flowtivo.tinfirm.shared.licence.Licensing;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.Systems;

import jakarta.annotation.PreDestroy;
import tools.jackson.databind.node.ObjectNode;

/**
 * The checks of tool calls ({@code RUN_REVIEW}, ADR-0142), as the company set them ({@link RunReviewSettingsStore}):
 * <ol>
 * <li>Before the call runs, which waits for it: the fixed rules ({@link CallRules}), and the model, if one is chosen, at
 * every call or only at one that a rule flagged. A second model, if one is chosen, looks again at a call that did not
 * pass. The last model that answered decides. A credential needs no model: a person decides.</li>
 * <li>After it, which nothing waits for: another model, if one is chosen, at every call that ran. Only the record says
 * what it found.</li>
 * </ol>
 * A check is recorded when something was flagged or could not be checked ({@code run_review.checked}): an everyday call
 * leaves no event of its own beside {@code tool.called}.
 */
@Component
class CallChecksImpl implements CallChecks {

    private static final Logger log = LoggerFactory.getLogger(CallChecksImpl.class);

    /** How long the check after a call waits for its model: nobody waits for it. */
    static final Duration UNHURRIED = Duration.ofSeconds(30);

    /** How many checks after a call are under way on this replica at most. */
    static final int MOST_LATER = 100;

    /** A model that did not answer about a call is left alone so long, unless a rule flags one: the next need not wait. */
    static final Duration PAUSE = Duration.ofSeconds(30);

    /** The code of a check nobody was asked about: the rules flagged the call, and no model is chosen. */
    static final String NO_MODEL = "NO_MODEL";

    /** The code of a check after a call when too many were under way. */
    static final String BUSY = "BUSY";

    /** What a model that names no risk adds to the flags. */
    static final String MODEL = "MODEL";

    private static final Verdict RUNS = new Verdict.Runs(() -> {
    });

    private final RunReviewSettingsStore settings;

    private final CallRules rules;

    private final ConversationWords words;

    private final Systems systems;

    private final RunReviewJudge judge;

    private final Licensing licensing;

    private final SystemTransactions transactions;

    private final ExecutorService executor = Executors
        .newThreadPerTaskExecutor(Thread.ofVirtual().name("call-checks-", 0).factory());

    private final Semaphore room = new Semaphore(MOST_LATER);

    /** The models that did not answer about a call, by company, and until when they are left alone. */
    private final Map<String, Long> paused = new ConcurrentHashMap<>();

    /** The calls nothing flagged that could not be checked, by run, model and code: recorded once each. */
    private final Recent unchecked = new Recent();

    CallChecksImpl(RunReviewSettingsStore settings, CallRules rules, ConversationWords words, Systems systems,
            RunReviewJudge judge, Licensing licensing, SystemTransactions transactions) {
        this.settings = settings;
        this.rules = rules;
        this.words = words;
        this.systems = systems;
        this.judge = judge;
        this.licensing = licensing;
        this.transactions = transactions;
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }

    /**
     * A call to check.
     *
     * @param flags what the rules that the company chose found: it waits for a person, unless the model finds it ordinary
     * @param isNew what a model that looks at it afterwards is told, and the review of the run needs to know: the agent
     *              has not used the tool before
     * @param words what was said; null when no model is to be asked
     */
    private record Look(RunReviewSettingsStore.SettingsRow row, List<CallRules.Flag> flags, List<CallRules.Flag> isNew,
            ConversationWords.@Nullable Words words, @Nullable ObjectNode content) {

        RunReviewSettingsStore.Checks checks() {
            return row.checks();
        }

        boolean credential() {
            return flags.stream().anyMatch(flag -> flag.rule() == RunReviewCallRule.SECRET);
        }

        /** The model that looks at the call before it runs; null when none does. */
        @Nullable String before() {
            return checks().everyCall() || !flags.isEmpty() ? checks().beforeModel() : null;
        }
    }

    @Override
    public Verdict check(Call call, Duration within) {
        if (!licensing.has(Feature.RUN_REVIEW)) {
            return RUNS;
        }
        Look look = transactions.inCompany(call.companyId(), () -> look(call)).orElse(null);
        if (look == null) {
            return RUNS;
        }
        Outcome before = before(call, look, within);
        if (before.hold() != null) {
            return new Verdict.Held(before.hold());
        }
        String after = look.checks().afterModel();
        // The same model would only say again what it said a moment ago.
        if (after != null && !before.answered().contains(after)) {
            return new Verdict.Runs(() -> later(call, look, after));
        }
        return RUNS;
    }

    /** What is to be checked of the call: empty when no rule flags it and no model looks at it. */
    private Optional<Look> look(Call call) {
        RunReviewSettingsStore.SettingsRow row = settings.of(call.companyId());
        RunReviewSettingsStore.Checks checks = row.checks();
        if (checks.off()) {
            return Optional.empty();
        }
        List<CallRules.Flag> flags = rules.flags(call, checks.rules());
        List<CallRules.Flag> isNew = checks.afterModel() == null ? List.of()
                : rules.flags(call, List.of(RunReviewCallRule.NEW_TOOL));
        Look bare = new Look(row, flags, isNew, null, null);
        if (bare.credential() || bare.before() == null && checks.afterModel() == null) {
            return flags.isEmpty() ? Optional.empty() : Optional.of(bare);
        }
        return words.of(call.companyId(), call.conversationId())
            .map(said -> new Look(row, flags, isNew, said, RunReviewJudge.call(systems
                .find(call.companyId(), call.systemId()).map(SystemInfo::name).orElse(""), call.tool(), call.what(),
                    call.arguments())));
    }

    /**
     * What the checks before a call came to.
     *
     * @param hold     why a person decides whether it runs; null when it runs
     * @param answered the models that judged it
     */
    private record Outcome(@Nullable String hold, Set<String> answered) {
    }

    /** Checks a call before it runs, and records what was found. */
    private Outcome before(Call call, Look look, Duration within) {
        long deadline = System.nanoTime() + within.toNanos();
        String why = String.join(" ", look.flags().stream().map(CallRules.Flag::why).toList());
        if (look.credential()) {
            record(call, names(look.flags()), RunReviewJudge.Verdict.SUSPICIOUS, null, null, true);
            return new Outcome(why, Set.of());
        }
        String model = look.before();
        if (model == null) {
            if (look.flags().isEmpty()) {
                return new Outcome(null, Set.of());
            }
            record(call, names(look.flags()), RunReviewJudge.Verdict.NOT_JUDGED, null, NO_MODEL, true);
            return new Outcome(why, Set.of());
        }
        String second = look.checks().secondModel();
        List<String> doubts = new ArrayList<>(look.flags().stream().map(CallRules.Flag::why).toList());
        RunReviewJudge.Judgement judged = ask(call, look, model, doubts, second != null ? within.dividedBy(2) : within);
        Set<String> answered = new HashSet<>();
        List<String> flags = new ArrayList<>(names(look.flags()));
        doubted(judged, flags);
        if (judged.answered()) {
            answered.add(model);
        }
        if (second != null && unsettled(look, judged)) {
            if (judged.verdict() == RunReviewJudge.Verdict.SUSPICIOUS) {
                doubts.add("A first model says: " + judged.reason());
            }
            RunReviewJudge.Judgement again = ask(call, look, second, doubts,
                    Duration.ofNanos(Math.max(1, deadline - System.nanoTime())));
            doubted(again, flags);
            if (again.answered()) {
                answered.add(second);
            }
            // The last model that answered decides.
            if (again.answered() || !judged.answered()) {
                judged = again;
                model = second;
            }
        }
        boolean held = judged.verdict() == RunReviewJudge.Verdict.SUSPICIOUS
                || !judged.answered() && !look.flags().isEmpty();
        record(call, flags, model, judged, held);
        if (!held) {
            return new Outcome(null, answered);
        }
        return new Outcome(judged.answered() ? "An AI model found it suspicious: " + judged.reason()
                : why + " No AI model gave an answer about it.", answered);
    }

    /**
     * Whether the second model looks at the call: the first one doubts it, or a rule does and the first one did not
     * settle that. One that looks at every call settles no rule's doubt, since it is chosen for how fast it is.
     */
    private static boolean unsettled(Look look, RunReviewJudge.Judgement first) {
        return first.verdict() == RunReviewJudge.Verdict.SUSPICIOUS
                || !look.flags().isEmpty() && (look.checks().everyCall() || !first.answered());
    }

    /** Adds what a model that finds the call suspicious flags: the risks it saw, else itself when nothing else did. */
    private static void doubted(RunReviewJudge.Judgement judged, List<String> flags) {
        if (judged.verdict() == RunReviewJudge.Verdict.SUSPICIOUS) {
            judged.risks().stream().filter(risk -> !flags.contains(risk)).forEach(flags::add);
            if (flags.isEmpty()) {
                flags.add(MODEL);
            }
        }
    }

    /** Checks a call that ran, and holds nobody up. A server that stops meanwhile loses the check. */
    private void later(Call call, Look look, String model) {
        if (!room.tryAcquire()) {
            record(call, names(look.isNew()), model, RunReviewJudge.Judgement.notJudged(BUSY,
                    "Too many calls were being checked"), false);
            return;
        }
        try {
            executor.execute(() -> {
                try {
                    RunReviewJudge.Judgement judged = ask(call, look, model, look.isNew().stream()
                        .map(CallRules.Flag::why).toList(), UNHURRIED);
                    List<String> flags = new ArrayList<>(names(look.isNew()));
                    doubted(judged, flags);
                    record(call, flags, model, judged, false);
                }
                catch (RuntimeException ex) {
                    log.warn("A call of {} of conversation {} could not be checked", call.name(),
                            call.conversationId(), ex);
                }
                finally {
                    room.release();
                }
            });
        }
        catch (RejectedExecutionException ex) {
            // The server is stopping.
            room.release();
        }
    }

    /**
     * What the model says of the call: at once that it gave no answer, soon after it gave none and nothing speaks
     * against the call.
     *
     * @param doubts what the rules and a model before it say against the call, in sentences
     */
    private RunReviewJudge.Judgement ask(Call call, Look look, String model, List<String> doubts, Duration within) {
        String key = call.companyId() + " " + model;
        Long until = paused.get(key);
        if (doubts.isEmpty() && until != null && System.nanoTime() - until < 0) {
            return RunReviewJudge.Judgement.notJudged("FAILED", "It did not answer a moment ago");
        }
        RunReviewJudge.Judgement judged = judge.judge(step(call), look.row(), model,
                Objects.requireNonNull(look.words()), Objects.requireNonNull(look.content()),
                List.copyOf(doubts), within);
        if ("FAILED".equals(judged.code())) {
            paused.put(key, System.nanoTime() + PAUSE.toNanos());
        }
        else {
            paused.remove(key);
        }
        return judged;
    }

    /**
     * Records what a model said of a call: when anything flagged it or, once for each run, model and code, when it gave
     * no answer.
     */
    private void record(Call call, List<String> flags, String model, RunReviewJudge.Judgement judged, boolean held) {
        if (!flags.isEmpty()
                || !judged.answered() && unchecked.add(call.runId() + " " + model + " " + judged.code())) {
            record(call, flags, judged.verdict(), model, judged.code(), held);
        }
    }

    private void record(Call call, List<String> flags, RunReviewJudge.Verdict verdict, @Nullable String model,
            @Nullable String code, boolean held) {
        judge.record(step(call), flags, verdict, model, code, held);
    }

    private static List<String> names(List<CallRules.Flag> flags) {
        return flags.stream().map(flag -> flag.rule().name()).toList();
    }

    private static RunReviewJudge.Step step(Call call) {
        return new RunReviewJudge.Step(RunReviewJudge.Kind.TOOL_CALL, call.companyId(), call.conversationId(),
                call.runId(), call.agentId(), call.systemId(), call.tool(), 0);
    }
}
