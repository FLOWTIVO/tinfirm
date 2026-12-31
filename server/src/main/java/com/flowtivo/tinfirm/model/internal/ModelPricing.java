package com.flowtivo.tinfirm.model.internal;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Predicate;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.model.PlatformModel;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.NoTransaction;

/**
 * Whether the company's gateway has a price for a model (ADR-0135). LiteLLM answers a request for a model it knows no
 * price of, and counts no spend for it: no budget limits such a model, so the relay refuses it ({@link
 * ModelRelayService}), and so does a request on the company's own key ({@link PlatformModelService}), unless an admin
 * allowed it by its name ({@link ModelsWithoutPriceService}). The same list says which models are decision models
 * ({@link #traits}, ADR-0142).
 * <p>
 * Each replica keeps what the gateway lists per company, for the settings it was read under. A price it lists counts
 * for {@link #KEEP}; anything else is read again after {@link #RECHECK}, so that a price an operator adds counts within
 * a minute. Only what the gateway says plainly is {@link Priced#NO}: a list that cannot be read, a gateway that shows
 * no prices (one whose keys its team provides, ADR-0094) and a name the gateway does not know are {@link
 * Priced#UNKNOWN}, which nobody refuses. Every call is made outside a transaction, one read of a company at a time.
 */
@Component
class ModelPricing {

    private static final Logger log = LoggerFactory.getLogger(ModelPricing.class);

    /** How long a price the gateway listed counts without asking again. */
    static final Duration KEEP = Duration.ofHours(1);

    /** How long a missing price, or a read that failed, counts without asking again. */
    static final Duration RECHECK = Duration.ofMinutes(1);

    /** How long a model the gateway does not list as a decision model is taken for none without asking again. */
    static final Duration KEEP_TRAITS = Duration.ofMinutes(10);

    private static final PlatformModel.Traits UNKNOWN_TRAITS = new PlatformModel.Traits(false, null);

    /** How many names the gateway did not list it is asked about, per read of its list. */
    private static final int MAX_ASKED = 200;

    /** Whether a model has a price: a price of 0 is one. */
    enum Priced {
        YES, NO, UNKNOWN
    }

    /**
     * What the gateway listed under the settings of {@code updatedAt}, and what it answered for names it does not list.
     *
     * @param asked its answer for each such name, not there yet while it is being asked
     * @param asks  how many more names it is asked about
     */
    private record Listed(Instant updatedAt, Instant readAt, Map<String, GatewayAdapter.Listing> models,
            Map<String, CompletableFuture<Priced>> asked, Semaphore asks) {

        /** What the list says of the model; null when the gateway was not asked about it yet. */
        @Nullable Priced of(String model) {
            GatewayAdapter.Listing listed = models.get(model);
            if (listed != null) {
                return listed.priced() ? Priced.YES : Priced.NO;
            }
            CompletableFuture<Priced> answer = asked.get(model);
            return answer != null ? answer.getNow(null) : null;
        }
    }

    private final GatewayAdapter adapter;

    private final TimeSource time;

    private final Map<UUID, Listed> lists = new ConcurrentHashMap<>();

    /** A read of the list under the settings of {@code updatedAt} that failed. */
    private record Failure(Instant updatedAt, Instant at) {
    }

    /** The last failed read of each company's list. */
    private final Map<UUID, Failure> failed = new ConcurrentHashMap<>();

    private final Map<UUID, ReentrantLock> reads = new ConcurrentHashMap<>();

    ModelPricing(GatewayAdapter adapter, TimeSource time) {
        this.adapter = adapter;
        this.time = time;
    }

    /**
     * Whether the gateway has a price for the model.
     *
     * @param settingsAt the identity of the settings that name the gateway ({@code model_settings.updated_at}): a list
     *                   read under others is not used
     */
    Priced of(UUID companyId, Instant settingsAt, Gateway gateway, String model) {
        NoTransaction.require("Reading the gateway's model prices");
        if (!gateway.managed()) {
            return Priced.UNKNOWN;
        }
        Instant now = time.now();
        Listed kept = kept(companyId, settingsAt);
        Priced known = kept != null ? kept.of(model) : null;
        if (known != null && now.isBefore(kept.readAt().plus(known == Priced.YES ? KEEP : RECHECK))) {
            return known;
        }
        Listed list = list(companyId, settingsAt, gateway, now);
        if (list == null) {
            return Priced.UNKNOWN;
        }
        Priced priced = list.of(model);
        return priced != null ? priced : asked(list, gateway, model);
    }

    /**
     * What the gateway lists of the model beside its price. A gateway that lists nothing, a list that cannot be read and
     * a name the gateway does not list, as one only a wildcard serves, say nothing: such a model is asked as any other.
     *
     * @param settingsAt as for {@link #of}
     */
    PlatformModel.Traits traits(UUID companyId, Instant settingsAt, Gateway gateway, String model) {
        NoTransaction.require("Reading the gateway's models");
        if (!gateway.managed()) {
            return UNKNOWN_TRAITS;
        }
        Instant now = time.now();
        Listed kept = kept(companyId, settingsAt);
        GatewayAdapter.Listing known = kept != null ? kept.models().get(model) : null;
        if (kept == null || !now.isBefore(kept.readAt().plus(known != null && known.decides() ? KEEP : KEEP_TRAITS))) {
            Listed list = list(companyId, settingsAt, gateway, now);
            known = list != null ? list.models().get(model) : null;
        }
        return known != null ? new PlatformModel.Traits(known.decides(), known.maxTokens()) : UNKNOWN_TRAITS;
    }

    /**
     * What the gateway says of a name it does not list, one that only a wildcard of it serves ({@code anthropic/*}) or
     * that it does not serve at all: asked once per read of the list, also when several requests name it at once.
     */
    private Priced asked(Listed list, Gateway gateway, String model) {
        CompletableFuture<Priced> answer = new CompletableFuture<>();
        CompletableFuture<Priced> first = list.asked().putIfAbsent(model, answer);
        if (first != null) {
            return first.join();
        }
        // Only a run that makes names up asks for so many. Another one is refused until the list is read again, within
        // a minute: to let it through would let a model without a price through, and to ask would let one run send the
        // gateway a request of Tinfirm's for each of its own.
        if (!list.asks().tryAcquire()) {
            list.asked().remove(model);
            answer.complete(Priced.NO);
            return Priced.NO;
        }
        Priced priced = Priced.UNKNOWN;
        try {
            priced = ask(gateway, model);
        }
        finally {
            answer.complete(priced);
        }
        return priced;
    }

    /** The models the gateway lists without a price, sorted; none when its list cannot be read. */
    List<String> withoutPrice(UUID companyId, Instant settingsAt, Gateway gateway) {
        return those(companyId, settingsAt, gateway, listing -> !listing.priced());
    }

    /** The decision models the gateway lists (ADR-0142), sorted; none when its list cannot be read. */
    List<String> deciding(UUID companyId, Instant settingsAt, Gateway gateway) {
        return those(companyId, settingsAt, gateway, GatewayAdapter.Listing::decides);
    }

    private List<String> those(UUID companyId, Instant settingsAt, Gateway gateway,
            Predicate<GatewayAdapter.Listing> which) {
        NoTransaction.require("Reading the gateway's models");
        if (!gateway.managed()) {
            return List.of();
        }
        Listed list = list(companyId, settingsAt, gateway, time.now());
        return list == null ? List.of()
                : list.models().entrySet().stream().filter(model -> which.test(model.getValue())).map(Map.Entry::getKey)
                    .sorted().toList();
    }

    /** The list kept for the settings, however old; null without one. */
    private @Nullable Listed kept(UUID companyId, Instant settingsAt) {
        Listed kept = lists.get(companyId);
        return kept != null && kept.updatedAt().equals(settingsAt) ? kept : null;
    }

    /**
     * The gateway's list as of at most {@link #RECHECK} ago, read now when the one kept is older; the one kept when it
     * cannot be read, and null when none is. A read that failed under other settings does not put off this one: the
     * gateway they named is not this one.
     */
    private @Nullable Listed list(UUID companyId, Instant settingsAt, Gateway gateway, Instant now) {
        ReentrantLock lock = reads.computeIfAbsent(companyId, ignored -> new ReentrantLock());
        lock.lock();
        try {
            Listed kept = kept(companyId, settingsAt);
            Failure failure = failed.get(companyId);
            if (kept != null && now.isBefore(kept.readAt().plus(RECHECK))
                    || failure != null && failure.updatedAt().equals(settingsAt)
                            && now.isBefore(failure.at().plus(RECHECK))) {
                return kept;
            }
            try {
                Listed read = new Listed(settingsAt, now, Map.copyOf(adapter.listed(gateway)),
                        new ConcurrentHashMap<>(), new Semaphore(MAX_ASKED));
                lists.put(companyId, read);
                failed.remove(companyId);
                return read;
            }
            catch (LiteLlmException ex) {
                log.info("Which models of company {} have a price could not be read: {}", companyId, ex.getMessage());
                failed.put(companyId, new Failure(settingsAt, now));
                return kept;
            }
        }
        finally {
            lock.unlock();
        }
    }

    private Priced ask(Gateway gateway, String model) {
        try {
            return adapter.priced(gateway, model).map(priced -> priced ? Priced.YES : Priced.NO)
                .orElse(Priced.UNKNOWN);
        }
        catch (LiteLlmException ex) {
            return Priced.UNKNOWN;
        }
    }

    /** Why a budget does not pay for the model, for people and runtimes, without a final stop. */
    static String refusal(String model) {
        return "The model " + model + " has no price in the company's model gateway, so no budget can limit it: choose "
                + "another model, or ask an admin to add its price to the gateway (0 for a model that costs nothing) or to "
                + "allow this model without one under Model access";
    }
}
