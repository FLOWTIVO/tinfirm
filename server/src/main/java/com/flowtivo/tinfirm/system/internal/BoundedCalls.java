package com.flowtivo.tinfirm.system.internal;

import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BiFunction;
import java.util.function.Supplier;

import lombok.extern.slf4j.Slf4j;

import com.flowtivo.tinfirm.system.CallResult;

/** Calls to systems, each on a virtual thread of its own and waited for at most the timeout. */
@Slf4j
final class BoundedCalls implements AutoCloseable {

    private final ExecutorService executor;

    private final Duration timeout;

    /** @param threads the start of the threads' names */
    BoundedCalls(String threads, Duration timeout) {
        this.executor = Executors.newThreadPerTaskExecutor(Thread.ofVirtual().name(threads, 0).factory());
        this.timeout = timeout;
    }

    /**
     * Runs the work and waits for it at most the timeout; past it, or should the work fail inside Tinfirm, the answer
     * of {@code failed} with the kind of failure, {@code UNAVAILABLE} or {@code OTHER}, and what happened ("did not
     * finish within 60 s."). The thread that waits is interrupted only when its own caller interrupts it.
     *
     * @param what the work, for the log
     */
    <T> T call(Supplier<T> work, BiFunction<CallResult.Kind, String, T> failed, UUID systemId, String what) {
        Future<T> future = executor.submit(work::get);
        try {
            return future.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        }
        catch (TimeoutException ex) {
            future.cancel(true);
            log.warn("{} on system {} did not finish within {} ms", what, systemId, timeout.toMillis());
            return failed.apply(CallResult.Kind.UNAVAILABLE,
                    "did not finish within " + Math.max(1, timeout.toSeconds()) + " s.");
        }
        catch (InterruptedException ex) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            return failed.apply(CallResult.Kind.UNAVAILABLE, "was interrupted.");
        }
        catch (ExecutionException ex) {
            Throwable cause = ex.getCause() != null ? ex.getCause() : ex;
            // The exception's class only: a message could quote a header, a header could hold the token.
            log.warn("{} on system {} failed inside Tinfirm: {}", what, systemId, cause.getClass().getName());
            return failed.apply(CallResult.Kind.OTHER,
                    "failed inside Tinfirm (" + cause.getClass().getSimpleName() + ").");
        }
    }

    @Override
    public void close() {
        executor.shutdownNow();
    }
}
