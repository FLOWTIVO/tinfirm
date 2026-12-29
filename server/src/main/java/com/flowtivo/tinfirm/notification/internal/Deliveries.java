package com.flowtivo.tinfirm.notification.internal;

import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.company.CompanyDirectory;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.level.SecurityLevel;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

import jakarta.annotation.PreDestroy;

/**
 * Sends the notifications out of Tinfirm (ADR-0133), on worker replicas: every few seconds the due deliveries, each
 * claimed by one replica, sent outside any transaction and then recorded. One that the mail server or a chat does not
 * take now is tried again after {@link #WAITS}, or as late as they ask, and given up {@link #KEPT} after its
 * notification: news that old misleads. What the member would get is decided at each try: nothing once the channel is
 * off or they stopped acting in the company, and no content once the conversation is above {@code STANDARD}
 * (ADR-0131). A company whose runs are stopped sends nothing until the stop is lifted (V106).
 * <p>
 * A replica that dies between the send and its record sends the notification once more: at least once, never lost.
 */
@Component
class Deliveries {

    private static final Logger log = LoggerFactory.getLogger(Deliveries.class);

    /** The waits after the first tries; the last one repeats. */
    static final List<Duration> WAITS = List.of(Duration.ofSeconds(30), Duration.ofMinutes(2), Duration.ofMinutes(10),
            Duration.ofHours(1));

    static final Duration KEPT = Duration.ofHours(24);

    /** The longest one try takes: longer than a connection, a sign-in and a message at the longest timeout. */
    private static final Duration LEASE = Duration.ofMinutes(10);

    static final int BATCH = 50;

    /** The most batches of one tick: a delivery that fails before its claim stays due. */
    private static final int BATCHES = 20;

    private static final int SENDERS = 8;

    private final NotificationStore store;

    private final Audience audience;

    private final Conversations conversations;

    private final Agents agents;

    private final CompanyDirectory companies;

    private final Map<ChannelKind, Channel> channels;

    private final SystemTransactions transactions;

    private final TinfirmProperties properties;

    private final TimeSource time;

    /** A few at a time, so that a mail server that does not answer holds up nobody's chat. */
    private final ExecutorService senders = Executors.newFixedThreadPool(SENDERS,
            Thread.ofVirtual().name("notification-", 0).factory());

    Deliveries(NotificationStore store, Audience audience, Conversations conversations,
            Agents agents, CompanyDirectory companies, List<Channel> channels, SystemTransactions transactions,
            TinfirmProperties properties, TimeSource time) {
        this.store = store;
        this.audience = audience;
        this.conversations = conversations;
        this.agents = agents;
        this.companies = companies;
        this.channels = channels.stream().collect(Collectors.toMap(Channel::kind, Function.identity()));
        if (!this.channels.keySet().containsAll(Arrays.asList(ChannelKind.values()))) {
            throw new IllegalStateException("A notification channel has no sender");
        }
        this.transactions = transactions;
        this.properties = properties;
        this.time = time;
    }

    @Scheduled(fixedDelayString = "${tinfirm.notification.tick:PT5S}",
            initialDelayString = "${tinfirm.notification.tick:PT5S}")
    void tick() {
        if (properties.hasRole(TinfirmProperties.WORKER_ROLE)) {
            try {
                sendDue();
            }
            catch (RuntimeException ex) {
                log.warn("Sending the notifications failed", ex);
            }
        }
    }

    /** Sends every due delivery, a few at a time; safe on several replicas at once. */
    void sendDue() {
        List<NotificationStore.Due> due;
        int batches = 0;
        do {
            Instant now = time.now();
            due = transactions.unscoped(() -> store.due(now, BATCH));
            List<CompletableFuture<Void>> sending = due.stream()
                .map(one -> CompletableFuture.runAsync(() -> deliverSafely(one), senders))
                .toList();
            sending.forEach(CompletableFuture::join);
        }
        while (due.size() == BATCH && ++batches < BATCHES);
    }

    private void deliverSafely(NotificationStore.Due one) {
        try {
            deliver(one.companyId(), one.deliveryId());
        }
        catch (RuntimeException ex) {
            // Its lease ends by itself, and it is tried again.
            log.warn("Delivery {} of a notification failed", one.deliveryId(), ex);
        }
    }

    @PreDestroy
    void stop() {
        senders.shutdownNow();
    }

    /** A delivery as it is sent now. */
    private record Ready(NotificationStore.Delivery delivery, UUID principalId, List<Channel.Target> targets,
            Outgoing outgoing) {
    }

    private void deliver(UUID companyId, UUID deliveryId) {
        Ready ready = transactions.inCompany(companyId, () -> ready(companyId, deliveryId));
        if (ready == null) {
            return;
        }
        NotificationStore.Delivery delivery = ready.delivery();
        Channel channel = Objects.requireNonNull(channels.get(delivery.channel()));
        List<Channel.Sent> sent = ready.targets().stream().map(to -> channel.send(to, ready.outgoing())).toList();
        transactions.runInCompany(companyId, () -> record(companyId, ready, sent));
    }

    /** The delivery, claimed, with what it says and to whom; null when there is nothing to send. */
    private @Nullable Ready ready(UUID companyId, UUID deliveryId) {
        Instant now = time.now();
        NotificationStore.Delivery delivery = store.claim(companyId, deliveryId, now, now.plus(LEASE)).orElse(null);
        if (delivery == null) {
            return null;
        }
        if (delivery.createdAt().isBefore(now.minus(KEPT))) {
            store.end(companyId, deliveryId, NotificationStore.End.FAILED, "It could not be sent within "
                    + KEPT.toHours() + " hours", now);
            return null;
        }
        NotificationStore.Row notification = store.find(companyId, delivery.notificationId()).orElseThrow();
        List<Channel.Target> targets = audience.targets(companyId, notification.principalId(), delivery.channel(),
                "notification:" + notification.id());
        ConversationInfo conversation = conversations.find(companyId, notification.conversationId()).orElse(null);
        if (targets.isEmpty() || conversation == null) {
            store.end(companyId, deliveryId, NotificationStore.End.SKIPPED, null, now);
            return null;
        }
        return new Ready(delivery, notification.principalId(), targets,
                outgoing(companyId, delivery, notification, conversation));
    }

    private Outgoing outgoing(UUID companyId, NotificationStore.Delivery delivery, NotificationStore.Row notification,
            ConversationInfo conversation) {
        boolean withheld = conversation.securityLevel().above(SecurityLevel.STANDARD);
        return new Outgoing(delivery.id(),
                agents.find(companyId, conversation.agentId()).map(AgentInfo::name).orElse("An agent"),
                companyName(companyId), conversation.id(), withheld ? null : conversation.title(),
                withheld ? null : notification.title(), withheld ? null : notification.message(),
                withheld ? conversation.securityLevel().label() : null,
                properties.conversationUrl(companyId, conversation.id()), properties.notificationsUrl(companyId),
                delivery.createdAt().plus(KEPT));
    }

    String companyName(UUID companyId) {
        return companies.find(companyId).map(CompanyDirectory.CompanySummary::name).orElse("your company");
    }

    private void record(UUID companyId, Ready ready, List<Channel.Sent> all) {
        Instant now = time.now();
        UUID id = ready.delivery().id();
        for (int i = 0; i < all.size(); i++) {
            if (all.get(i).result() == Channel.Result.GONE) {
                audience.gone(companyId, ready.principalId(), ready.delivery().channel(), ready.targets().get(i),
                        problem(all.get(i)), now);
            }
        }
        Channel.Sent sent = Channel.Sent.of(all);
        String problem = problem(sent);
        switch (sent.result()) {
            case ARRIVED -> store.end(companyId, id, NotificationStore.End.SENT, null, now);
            case REFUSED, GONE -> store.end(companyId, id, NotificationStore.End.FAILED, problem, now);
            case LATER -> {
                Duration wait = WAITS.get(Math.min(ready.delivery().attempts(), WAITS.size()) - 1);
                if (sent.retryAfter() != null && sent.retryAfter().compareTo(wait) > 0) {
                    wait = sent.retryAfter();
                }
                store.retry(companyId, id, problem, now.plus(wait), now);
            }
        }
    }

    static String problem(Channel.Sent sent) {
        return Objects.requireNonNullElse(sent.problem(), "It did not arrive");
    }
}
