package com.flowtivo.tinfirm.conversation.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import jakarta.annotation.PreDestroy;

import lombok.extern.slf4j.Slf4j;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.ConversationView;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.ConversationChanged;
import com.flowtivo.tinfirm.shared.api.model.ConversationEndedReason;
import com.flowtivo.tinfirm.shared.api.model.ConversationState;
import com.flowtivo.tinfirm.shared.api.model.ConversationStatus;
import com.flowtivo.tinfirm.shared.api.model.ConversationStreamPart;
import com.flowtivo.tinfirm.shared.api.model.ConversationTurnStatus;
import com.flowtivo.tinfirm.shared.api.model.ConversationWaitingOn;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.security.SessionWatch;
import com.flowtivo.tinfirm.shared.security.SessionWatches;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.WatchedStream;

/**
 * {@code GET /conversations/{id}/stream}: a conversation's changes as Server-Sent Events, signals only, never its
 * content. A stream is one virtual thread in the caller's tenant context, established by the same check as
 * {@code GET /conversations/{id}} (the app's view; nobody else learns the conversation exists), but opening it records
 * no {@code conversation.read}: the client reads the conversation again on each signal, and that read records as a
 * poll's read does. It sends {@code conversation-status} first (the state, what it waits on, the active run), then,
 * after each committed change ({@link ConversationSignals}), {@code conversation-changed} with the parts that changed,
 * and {@code conversation-status} again when that summary changed. A comment every
 * {@code tinfirm.run.stream-keep-alive} (15 s) keeps it open through proxies. It closes with a final
 * {@code conversation-status} once the conversation ended, after {@code tinfirm.run.stream-timeout} (30 minutes; the
 * client then opens it again and reads the conversation), or without another frame as soon as the caller no longer sees
 * it: every signal and every keep-alive checks again, as the caller, the company's access
 * ({@link CompanyAccessGuard#recheck}: a member removed or suspended, a role lowered, a user deactivated) and the
 * conversation's visibility, and that the browser session it was opened with still exists and is within its absolute
 * lifetime ({@link SessionWatch}: logout, a password change and the timeouts end it). In process, on one replica, like
 * the run stream.
 */
@Service
@Slf4j
class ConversationStreams {

    private final ConversationStore store;

    private final ConversationsImpl conversations;

    private final ConversationSignals signals;

    private final CompanyAccessGuard companyAccess;

    private final TransactionTemplate transactions;

    private final TransactionTemplate readOnly;

    private final Duration timeout;

    private final Duration keepAlive;

    private final SessionWatches sessionWatches;

    private final ExecutorService pumps = Executors.newThreadPerTaskExecutor(Thread.ofVirtual()
        .name("conversation-stream-", 0)
        .factory());

    ConversationStreams(ConversationStore store, ConversationsImpl conversations, ConversationSignals signals,
            CompanyAccessGuard companyAccess, PlatformTransactionManager transactionManager,
            @Value("${tinfirm.run.stream-timeout:PT30M}") Duration timeout,
            @Value("${tinfirm.run.stream-keep-alive:PT15S}") Duration keepAlive, SessionWatches sessionWatches) {
        this.store = store;
        this.conversations = conversations;
        this.signals = signals;
        this.companyAccess = companyAccess;
        this.transactions = new TransactionTemplate(transactionManager);
        this.readOnly = new TransactionTemplate(transactionManager);
        this.readOnly.setReadOnly(true);
        this.timeout = timeout;
        this.keepAlive = keepAlive;
        this.sessionWatches = sessionWatches;
    }

    @PreDestroy
    void stop() {
        pumps.shutdownNow();
    }

    /** Opens the stream: 404 for a conversation the caller does not see in the app, as its read answers. */
    SseEmitter stream(UUID companyId, UUID conversationId) {
        UUID userId = CurrentActor.requireUser().id();
        WatchedStream.Granted granted = transactions.execute(status -> {
            CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_COMPANY);
            seen(access, userId, conversationId);
            return WatchedStream.Granted.now(access);
        });
        // The session of this request, from its thread: the stream's own thread has no request.
        Stream stream = new Stream(conversationId, userId, granted, sessionWatches.open());
        return stream.start(pump -> {
            try {
                pumps.execute(pump);
            }
            catch (RuntimeException ex) {
                log.debug("The stream of conversation {} could not start", conversationId, ex);
                stream.complete();
            }
        });
    }

    /** The conversation, when the caller sees it in the app; 404 otherwise. */
    private ConversationStore.ConversationRow seen(CompanyAccess access, UUID userId, UUID conversationId) {
        ConversationsImpl.Caller caller = conversations.caller(access, userId);
        ConversationStore.ConversationRow row = store.find(access.companyId(), conversationId)
            .orElseThrow(() -> ApiException.notFound("Conversation not found"));
        if (!caller.sees(row.info(), ConversationView.APP)) {
            throw ApiException.notFound("Conversation not found");
        }
        return row;
    }

    /** A {@code conversation-status} frame: what it reports of the conversation. */
    static ConversationStatus status(ConversationInfo info) {
        return new ConversationStatus(info.id(), ConversationState.fromValue(info.state().name()),
                ConversationWaitingOn.fromValue(info.waitingOn().name()), info.turnCount())
            .endedReason(info.endedReason() != null ? ConversationEndedReason.fromValue(info.endedReason().name())
                    : null)
            .turnStatus(info.turnStatus() != null ? ConversationTurnStatus.fromValue(info.turnStatus().name()) : null)
            .waitingReason(info.waitingReason())
            .waitingSince(ts(info.waitingSince()))
            .activeRunId(info.activeRunId());
    }

    private final class Stream extends WatchedStream {

        private final UUID conversationId;

        private final UUID userId;

        /** The parts signalled since the last {@code conversation-changed}. */
        private final Set<ConversationSignals.Part> pending = EnumSet.noneOf(ConversationSignals.Part.class);

        Stream(UUID conversationId, UUID userId, Granted granted, SessionWatch session) {
            super("The stream of conversation " + conversationId, timeout, keepAlive, companyAccess, readOnly, granted,
                    session);
            this.conversationId = conversationId;
            this.userId = userId;
        }

        @Override
        protected AutoCloseable subscribe() {
            return signals.subscribe(conversationId, parts -> {
                synchronized (pending) {
                    pending.addAll(parts);
                }
                signal();
            });
        }

        private Set<ConversationSignals.Part> takePending() {
            synchronized (pending) {
                Set<ConversationSignals.Part> taken = pending.isEmpty() ? EnumSet.noneOf(ConversationSignals.Part.class)
                        : EnumSet.copyOf(pending);
                pending.clear();
                return taken;
            }
        }

        @Override
        protected void follow() throws IOException, InterruptedException {
            ConversationInfo now = read();
            if (now == null) {
                complete();
                return;
            }
            ConversationStatus shown = status(now);
            sendStatus(shown);
            if (!now.open()) {
                // Ended already: its status is the final one.
                complete();
                return;
            }
            while (!closed() && now.open()) {
                awaitSignal();
                if (closed()) {
                    break;
                }
                // Checked again at every signal and every keep-alive: the caller may no longer see it.
                now = read();
                if (now == null) {
                    completeUnseen();
                    return;
                }
                Set<ConversationSignals.Part> parts = takePending();
                if (!parts.isEmpty()) {
                    send("conversation-changed", new ConversationChanged(new ArrayList<>(parts.stream()
                        .map(part -> ConversationStreamPart.fromValue(part.name()))
                        .toList())));
                }
                ConversationStatus status = status(now);
                if (!status.equals(shown) && now.open()) {
                    sendStatus(status);
                    shown = status;
                }
            }
            if (!closed()) {
                // Ended: the final status, then the stream closes.
                sendStatus(status(now));
                complete();
            }
        }

        private @Nullable ConversationInfo read() {
            return read(access -> seen(access, userId, conversationId).info());
        }

        private void sendStatus(ConversationStatus status) throws IOException {
            send("conversation-status", status);
        }
    }
}
