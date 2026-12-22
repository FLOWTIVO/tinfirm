package com.flowtivo.tinfirm.trigger.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.company.CompanySwitches;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.security.Sha256;
import com.flowtivo.tinfirm.shared.security.SystemContext;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.NoTransaction;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.Feeds;
import com.flowtivo.tinfirm.system.WebhookSystems;
import com.flowtivo.tinfirm.trigger.TriggerInfo;

import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The feeds' reads (ADR-0129): on {@code worker} replicas every {@code tinfirm.trigger.feed-tick}, the feeds
 * {@code feed_poll_due} returns, one after the other. A pass of a feed:
 * <ol>
 * <li><b>claims</b> it ({@code FOR UPDATE SKIP LOCKED}, a lease of {@code tinfirm.trigger.lease}), its row made by its
 * first pass;</li>
 * <li>reads nothing while its system is paused or no trigger on it is active, and forgets its seeding, so that what
 * the feed lists meanwhile never fires: a paused webhook fires nothing, then or later (the package 5 contract,
 * §5.14), and a trigger fires nothing that happened before it was armed (T16);</li>
 * <li><b>reads</b> the feed ({@link Feeds}) outside any transaction, conditional on the last read's validators;</li>
 * <li><b>seeds</b> it when no read seeded it since it was last idle, or its URL changed: every item is recorded, none
 * delivered. While the company's runs are stopped its items are recorded the same way (the package 6 contract, §5.4:
 * polls go on, the gate fires nothing and records nothing);</li>
 * <li><b>delivers</b> each item it has not recorded, oldest first, at most {@value #MAX_DELIVERIES} a pass, each in a
 * transaction of its own: the item recorded ({@code feed_item}, once), then a delivery of the system whose body is the
 * item ({@link #body}) and whose id is the item's ({@link WebhookReceiver}: stored, mapped, and fired to the system's
 * {@code FEED} triggers as a webhook's posted delivery is to its {@code WEBHOOK} triggers). A stop or a pause committed meanwhile ({@link WebhookFirings.Held}) rolls
 * the item back for the next pass, and ends this one;</li>
 * <li>keeps the items still in the feed and forgets those it has not listed for {@link #KEPT}; sets the next read
 * after the system's interval, or after a minute when it left items for the next pass.</li>
 * </ol>
 * A read that fails is said in {@code last_error} and waits 1, 2, 4… minutes up to 30, never less than the interval,
 * and as long as a {@code Retry-After} asks, up to an hour.
 */
@Component
class FeedPolls {

    private static final Logger log = LoggerFactory.getLogger(FeedPolls.class);

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** Feeds a tick reads at most. */
    static final int BATCH = 50;

    /** Items a pass delivers at most; the rest wait for the next pass, a minute later. */
    static final int MAX_DELIVERIES = 50;

    /** How long an item no longer in the feed is remembered: listed again within it, it is not delivered again. */
    static final Duration KEPT = Duration.ofDays(90);

    /** The longest wait after failures. */
    static final Duration MAX_BACKOFF = Duration.ofMinutes(30);

    /** The longest wait a {@code Retry-After} is followed for. */
    static final Duration MAX_RETRY_AFTER = Duration.ofHours(1);

    /** The next pass after one that left items for it. */
    static final Duration SOON = Duration.ofMinutes(1);

    private final FeedStore store;

    private final Feeds feeds;

    private final WebhookSystems webhookSystems;

    private final WebhookReceiver receiver;

    private final CompanySwitches switches;

    private final SystemTransactions transactions;

    private final JdbcClient jdbc;

    private final PollProperties properties;

    private final boolean worker;

    private final TimeSource time;

    FeedPolls(FeedStore store, Feeds feeds, WebhookSystems webhookSystems, WebhookReceiver receiver,
            CompanySwitches switches, SystemTransactions transactions, JdbcClient jdbc, PollProperties properties,
            TinfirmProperties tinfirm, TimeSource time) {
        this.store = store;
        this.feeds = feeds;
        this.webhookSystems = webhookSystems;
        this.receiver = receiver;
        this.switches = switches;
        this.transactions = transactions;
        this.jdbc = jdbc;
        this.properties = properties;
        this.worker = tinfirm.hasRole(TinfirmProperties.WORKER_ROLE);
        this.time = time;
    }

    /**
     * What a pass did.
     *
     * @param status    {@code READ}, {@code SEEDED} (recorded without delivering), {@code NOT_MODIFIED},
     *                  {@code IDLE} (no active trigger), {@code PAUSED}, {@code FAILED}
     * @param items     the items the feed listed
     * @param delivered the new items delivered
     * @param firings   the triggers those deliveries started or continued a conversation of
     */
    record Outcome(String status, int items, int delivered, int firings, @Nullable String error) {
    }

    @Scheduled(fixedDelayString = "${tinfirm.trigger.feed-tick:PT30S}",
            initialDelayString = "${tinfirm.trigger.feed-tick:PT30S}")
    void tick() {
        if (worker) {
            try {
                readDue();
            }
            catch (RuntimeException ex) {
                log.warn("The feed tick failed", ex);
            }
        }
    }

    /** Reads every feed that is due, one after the other; safe on several replicas at once. */
    int readDue() {
        Instant now = time.now();
        List<UUID[]> due = transactions.unscoped(() -> jdbc.sql(
                "SELECT system_id, company_id FROM feed_poll_due(?, ?)")
            .params(ts(now), BATCH)
            .query((rs, n) -> new UUID[] {rs.getObject("system_id", UUID.class),
                    rs.getObject("company_id", UUID.class)})
            .list());
        int read = 0;
        for (UUID[] ref : due) {
            try {
                if (SystemContext.callInCompany(ref[1], () -> read(ref[1], ref[0], false)) != null) {
                    read++;
                }
            }
            catch (RuntimeException ex) {
                log.warn("The read of feed {} failed", ref[0], ex);
            }
        }
        return read;
    }

    /**
     * One pass of the feed, outside any transaction, in the company's tenant context.
     *
     * @param force read although the feed is not due (another pass holding it still wins)
     * @return what it did, or null when it did not run
     */
    @Nullable Outcome read(UUID companyId, UUID systemId, boolean force) {
        NoTransaction.require("A feed's read");
        Instant startedAt = time.now();
        FeedStore.Poll poll = transactions.inCompany(companyId, () -> store.claim(companyId, systemId, startedAt,
                startedAt.plus(properties.lease()), force).orElse(null));
        if (poll == null) {
            return null;
        }
        try {
            return pass(companyId, poll, startedAt);
        }
        catch (RuntimeException ex) {
            log.warn("The read of feed {} failed", systemId, ex);
            transactions.runInCompany(companyId, () -> store.failed(companyId, systemId, startedAt,
                    startedAt.plus(backoff(poll.failures() + 1, Feeds.DEFAULT_INTERVAL, null)), "The read failed ("
                            + ex.getClass().getSimpleName() + ")"));
            return new Outcome("FAILED", 0, 0, 0, ex.getClass().getSimpleName());
        }
    }

    private Outcome pass(UUID companyId, FeedStore.Poll poll, Instant startedAt) {
        UUID systemId = poll.systemId();
        WebhookSystems.WebhookSystem system = transactions.inCompany(companyId,
                () -> webhookSystems.find(companyId, systemId).orElse(null));
        if (system == null || !system.feed() || system.feedUrl() == null) {
            // A kind never changes: a system that is gone, or never was a feed, has nothing to read.
            transactions.runInCompany(companyId, () -> store.idle(companyId, systemId, startedAt.plus(MAX_BACKOFF)));
            return new Outcome("IDLE", 0, 0, 0, null);
        }
        Duration interval = Objects.requireNonNullElse(system.feedInterval(), Feeds.DEFAULT_INTERVAL);
        if (system.paused()) {
            transactions.runInCompany(companyId, () -> store.idle(companyId, systemId, startedAt.plus(interval)));
            return new Outcome("PAUSED", 0, 0, 0, null);
        }
        boolean serving = transactions.inCompany(companyId, () -> receiver.webhookTriggers(companyId, systemId)
            .stream()
            .anyMatch(TriggerInfo::active));
        if (!serving) {
            transactions.runInCompany(companyId, () -> store.idle(companyId, systemId, startedAt.plus(interval)));
            return new Outcome("IDLE", 0, 0, 0, null);
        }
        boolean validators = poll.seededAt() != null && system.feedUrl().equals(poll.feedUrl());
        CallResult<Feeds.Read> read = feeds.read(companyId, systemId, validators ? poll.etag() : null,
                validators ? poll.lastModified() : null);
        Instant readAt = time.now();
        if (!read.succeeded()) {
            CallResult.Failure failure = Objects.requireNonNull(read.failure());
            if (failure.kind() == CallResult.Kind.OTHER) {
                // Paused by an admin since the system was read above: as paused.
                transactions.runInCompany(companyId, () -> store.idle(companyId, systemId, readAt.plus(interval)));
                return new Outcome("PAUSED", 0, 0, 0, null);
            }
            Duration wait = backoff(poll.failures() + 1, interval, failure.retryAfter());
            transactions.runInCompany(companyId, () -> store.failed(companyId, systemId, readAt, readAt.plus(wait),
                    failure.message()));
            return new Outcome("FAILED", 0, 0, 0, failure.message());
        }
        // The URL the read asked, which an admin may have changed since the system was read above: another URL is
        // another feed, seeded by this read.
        String url = Objects.requireNonNull(read.value()).url();
        boolean seeded = validators && url.equals(poll.feedUrl());
        if (!(read.value() instanceof Feeds.Read.Changed changed)) {
            if (!seeded) {
                // A 304 to a read without validators: there is nothing to seed from.
                transactions.runInCompany(companyId, () -> store.failed(companyId, systemId, readAt,
                        readAt.plus(backoff(poll.failures() + 1, interval, null)), "The feed answered 304 Not "
                                + "Modified to a read without validators"));
                return new Outcome("FAILED", 0, 0, 0, "Not modified");
            }
            transactions.runInCompany(companyId, () -> store.read(companyId, systemId, readAt, readAt.plus(interval),
                    url, poll.seededAt(), poll.etag(), poll.lastModified()));
            return new Outcome("NOT_MODIFIED", 0, 0, 0, null);
        }
        Feeds.Feed feed = changed.feed();
        Map<String, Feeds.Item> items = new LinkedHashMap<>();
        for (Feeds.Item item : oldestFirst(feed.items())) {
            items.putIfAbsent(deliveryId(item), item);
        }
        boolean stopped = transactions.inCompany(companyId, () -> switches.runsStopped(companyId).isPresent());
        Set<String> known = transactions.inCompany(companyId, () -> {
            Set<String> found = store.known(companyId, systemId, items.keySet());
            store.touch(companyId, systemId, found, readAt);
            return found;
        });
        List<String> fresh = items.keySet().stream().filter(id -> !known.contains(id)).toList();
        int delivered = 0;
        int firings = 0;
        boolean left = false;
        // A new item may have been in the feed since the read before this one: a trigger armed since fires nothing on
        // it (T16), so that nothing of a pause, a stop or a time before the trigger existed fires later.
        Instant armedBy = Objects.requireNonNullElse(poll.lastReadAt(), readAt);
        if (!seeded || stopped) {
            // Recorded, never delivered: the feed's items as they are now (a first read, a new URL, the company's stop).
            transactions.runInCompany(companyId, () -> fresh.forEach(id -> store.record(companyId, systemId, id,
                    readAt, false)));
        }
        else {
            for (String id : fresh) {
                if (delivered >= MAX_DELIVERIES) {
                    left = true;
                    break;
                }
                Integer took;
                try {
                    took = transactions.inCompany(companyId, () -> deliver(system, url, feed, id,
                            Objects.requireNonNull(items.get(id)), readAt, armedBy));
                }
                catch (WebhookFirings.Held | Moved held) {
                    // A stop, a pause or a new URL committed after the checks above: this item waits for the next
                    // pass, which reads the new URL as another feed, seeding it.
                    left = true;
                    break;
                }
                if (took != null) {
                    delivered++;
                    firings += took;
                }
            }
        }
        boolean whole = !left;
        Instant next = readAt.plus(whole ? interval : SOON.compareTo(interval) < 0 ? SOON : interval);
        transactions.runInCompany(companyId, () -> {
            // A read that left items keeps no validator: the next one reads the feed whole again.
            store.read(companyId, systemId, readAt, next, url, seeded ? poll.seededAt() : readAt,
                    whole ? changed.etag() : null, whole ? changed.lastModified() : null);
            store.forget(companyId, systemId, readAt.minus(KEPT));
        });
        return new Outcome(seeded ? "READ" : "SEEDED", items.size(), delivered, firings, null);
    }

    /**
     * One item, in its transaction: recorded once, then delivered. Null when another pass recorded it meanwhile; else
     * the triggers it started or continued a conversation of.
     *
     * @param armedBy the read before this one: a trigger armed after it fires nothing on the item
     * @throws Moved when the system's URL is no longer the one read: what the old URL lists fires nothing
     */
    private @Nullable Integer deliver(WebhookSystems.WebhookSystem system, String url, Feeds.Feed feed, String id,
            Feeds.Item item, Instant readAt, Instant armedBy) {
        boolean same = webhookSystems.find(system.companyId(), system.id())
            .map(now -> url.equals(now.feedUrl()))
            .orElse(false);
        if (!same) {
            throw new Moved();
        }
        if (!store.record(system.companyId(), system.id(), id, readAt, true)) {
            return null;
        }
        ObjectNode tree = body(item, feed, url);
        String raw = JSON.writeValueAsString(tree);
        WebhookReceiver.Received received = receiver.receive(system, WebhookMapping.map(system, tree), id, null, readAt,
                raw, raw.getBytes(StandardCharsets.UTF_8).length, tree, armedBy);
        return received instanceof WebhookReceiver.Received.Accepted accepted ? accepted.firings() : 0;
    }

    /** The system's URL changed after the read (ADR-0129): the old URL's items wait, and the next pass seeds the new. */
    static final class Moved extends RuntimeException {

        private static final long serialVersionUID = 1L;

        Moved() {
            super("The feed's URL changed during the read", null, false, false);
        }
    }

    /**
     * The delivery's body an item makes, the fields it has: {@code id}, {@code title}, {@code link},
     * {@code published}, {@code updated}, {@code author}, {@code summary}, {@code category} (the first),
     * {@code categories}, and {@code feed} ({@code title}, {@code link}, {@code url}).
     */
    static ObjectNode body(Feeds.Item item, Feeds.Feed feed, String url) {
        ObjectNode body = JSON.createObjectNode();
        body.put("id", item.id());
        put(body, "title", item.title());
        put(body, "link", item.link());
        put(body, "published", item.published() != null ? item.published().toString() : null);
        put(body, "updated", item.updated() != null ? item.updated().toString() : null);
        put(body, "author", item.author());
        put(body, "summary", item.summary());
        put(body, "category", item.categories().isEmpty() ? null : item.categories().getFirst());
        ArrayNode categories = body.putArray("categories");
        item.categories().forEach(categories::add);
        ObjectNode source = body.putObject("feed");
        put(source, "title", feed.title());
        put(source, "link", feed.link());
        source.put("url", url);
        return body;
    }

    private static void put(ObjectNode node, String field, @Nullable String value) {
        if (value != null) {
            node.put(field, value);
        }
    }

    /** The item's delivery id: its id where that is 1 to 200 printable characters, else the id's SHA-256. */
    static String deliveryId(Feeds.Item item) {
        return WebhookMapping.DELIVERY_ID.matcher(item.id()).matches() ? item.id()
                : Sha256.hex(item.id());
    }

    /**
     * The items oldest first: by their dates (published, else updated) when every one has one, else in the reverse of
     * the document's order, the newest first as feeds list them.
     */
    static List<Feeds.Item> oldestFirst(List<Feeds.Item> items) {
        List<Feeds.Item> reversed = new ArrayList<>(items.reversed());
        if (reversed.stream().allMatch(item -> date(item) != null)) {
            reversed.sort(Comparator.comparing(item -> Objects.requireNonNull(date(item))));
        }
        return reversed;
    }

    private static @Nullable Instant date(Feeds.Item item) {
        return item.published() != null ? item.published() : item.updated();
    }

    /**
     * The wait after the failures in a row: 1, 2, 4… minutes up to {@link #MAX_BACKOFF}, never less than the interval,
     * and as long as the feed asked ({@code Retry-After}) up to {@link #MAX_RETRY_AFTER}.
     */
    static Duration backoff(int failures, Duration interval, @Nullable Duration retryAfter) {
        Duration growing = Duration.ofMinutes(1L << Math.clamp(failures - 1, 0, 5));
        Duration wait = growing.compareTo(MAX_BACKOFF) > 0 ? MAX_BACKOFF : growing;
        if (interval.compareTo(wait) > 0) {
            wait = interval;
        }
        if (retryAfter != null && retryAfter.compareTo(wait) > 0) {
            wait = retryAfter.compareTo(MAX_RETRY_AFTER) > 0 ? MAX_RETRY_AFTER : retryAfter;
        }
        return wait;
    }
}
