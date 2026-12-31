package com.flowtivo.tinfirm.shared.web;

import java.io.IOException;
import java.time.Duration;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.function.Function;

import lombok.extern.slf4j.Slf4j;
import org.jspecify.annotations.Nullable;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.security.SessionWatch;
import com.flowtivo.tinfirm.shared.tenant.TenantContext;
import com.flowtivo.tinfirm.shared.tenant.TenantContextHolder;

/**
 * Server-Sent Events that one caller watches: one virtual thread in the tenant context the access check granted, woken
 * by signals, that reads the database again at each of them and at each keep-alive. Every read checks again, as the
 * caller, that they still may see it ({@link CompanyAccessGuard#recheck} and the stream's own check), and that the
 * browser session the stream was opened with lives ({@link SessionWatch}); when not, the stream ends without another
 * frame. Made on the request's thread, whose authentication the stream keeps.
 */
@Slf4j
public abstract class WatchedStream {

    /** The access a stream was granted, and the tenant context it was granted in. */
    public record Granted(CompanyAccess access, TenantContext context) {

        public static Granted now(CompanyAccess access) {
            return new Granted(access, TenantContextHolder.current());
        }
    }

    /** What the log calls the stream. */
    private final String name;

    private final Duration keepAlive;

    private final CompanyAccessGuard companyAccess;

    private final TransactionTemplate readOnly;

    private final TenantContext context;

    private final @Nullable Authentication caller = SecurityContextHolder.getContext().getAuthentication();

    private final SessionWatch session;

    private final SseEmitter emitter;

    private final Semaphore signal = new Semaphore(0);

    private volatile boolean closed;

    private CompanyAccess access;

    protected WatchedStream(String name, Duration timeout, Duration keepAlive, CompanyAccessGuard companyAccess,
            TransactionTemplate readOnly, Granted granted, SessionWatch session) {
        this.name = name;
        this.keepAlive = keepAlive;
        this.companyAccess = companyAccess;
        this.readOnly = readOnly;
        this.context = granted.context();
        this.access = granted.access();
        this.session = session;
        this.emitter = new SseEmitter(timeout.toMillis());
    }

    /** Starts the stream on the thread the starter gives it. */
    public final SseEmitter start(Consumer<Runnable> starter) {
        emitter.onCompletion(this::close);
        emitter.onTimeout(this::close);
        emitter.onError(error -> close());
        starter.accept(this::pump);
        return emitter;
    }

    /** Has {@link #signal} called at every change until it is closed. */
    protected abstract AutoCloseable subscribe();

    /** Sends the frames until the stream is over; the first read is its own. */
    protected abstract void follow() throws IOException, InterruptedException;

    protected final void signal() {
        signal.release();
    }

    protected final boolean closed() {
        return closed;
    }

    /** Ends the stream after the frames sent so far. */
    public final void complete() {
        emitter.complete();
    }

    protected final void completeUnseen() {
        log.debug("{} ended: the caller no longer sees it", name);
        emitter.complete();
    }

    protected final void send(String event, Object data) throws IOException {
        emitter.send(SseEmitter.event().name(event).data(data, MediaType.APPLICATION_JSON));
    }

    protected final void send(String event, String id, Object data) throws IOException {
        emitter.send(SseEmitter.event().name(event).id(id).data(data, MediaType.APPLICATION_JSON));
    }

    /** Waits for a signal, or sends a comment, which keeps the connection open through proxies. */
    protected final void awaitSignal() throws IOException, InterruptedException {
        if (!signal.tryAcquire(keepAlive.toMillis(), TimeUnit.MILLISECONDS)) {
            emitter.send(SseEmitter.event().comment("keep-alive"));
        }
        signal.drainPermits();
    }

    /**
     * What the read answers while the caller still may see it; null when not, which ends the stream. The session is
     * checked outside the transaction: the session store may delete an expired one.
     */
    protected final <T> @Nullable T read(Function<CompanyAccess, T> read) {
        if (session.ended()) {
            return null;
        }
        try {
            return readOnly.execute(status -> {
                access = companyAccess.recheck(access, CompanyPermission.VIEW_COMPANY);
                return read.apply(access);
            });
        }
        catch (ApiException | AuthenticationException ex) {
            // Caught outside the transaction, which the guard's refusal marked for rollback.
            return null;
        }
    }

    private void close() {
        closed = true;
        signal.release();
    }

    private void pump() {
        // The caller's authentication on the stream's thread, for the checks of every read.
        SecurityContext acting = SecurityContextHolder.createEmptyContext();
        acting.setAuthentication(caller);
        SecurityContextHolder.setContext(acting);
        try (TenantContextHolder.Scope scope = TenantContextHolder.open(context);
                AutoCloseable subscription = subscribe()) {
            follow();
        }
        catch (IOException | IllegalStateException ex) {
            // The client went away or the stream timed out.
            log.debug("{} ended: {}", name, ex.getClass().getSimpleName());
        }
        catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            emitter.complete();
        }
        catch (Exception ex) {
            log.warn("{} failed", name, ex);
            emitter.completeWithError(ex);
        }
        finally {
            SecurityContextHolder.clearContext();
        }
    }
}
