package com.flowtivo.tinfirm.system.internal;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.security.SystemContext;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.NoTransaction;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemAccounts;
import com.flowtivo.tinfirm.system.SystemCalls;
import com.flowtivo.tinfirm.system.SystemCatalogues;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.internal.CatalogueReadStore.Read;
import com.flowtivo.tinfirm.system.internal.CatalogueReadStore.With;
import com.flowtivo.tinfirm.system.internal.CatalogueWriter.Reader;
import com.flowtivo.tinfirm.system.internal.mcp.McpClient;

import jakarta.annotation.PreDestroy;

/**
 * Tinfirm's own reads of MCP servers' catalogues (ADR-0134), on {@code worker} replicas: every
 * {@code tinfirm.system.catalogue-read-tick} the servers {@code catalogue_read_due} returns, a few at a time. A server
 * is due when it was never read, when a credential on it became usable ({@link SystemCatalogues}), when it moved, and
 * {@code tinfirm.system.catalogue-read-interval} after the last read. A read:
 * <ol>
 * <li><b>claims</b> the server ({@code FOR UPDATE SKIP LOCKED}, then a lease of {@link #LEASE});</li>
 * <li>chooses what to read it <b>with</b> ({@link #reader}), and sends nothing when there is nothing to read it
 * with;</li>
 * <li><b>reads</b> the catalogue outside any transaction, as a refresh does ({@link McpClient#listTools}, with its
 * caps);</li>
 * <li><b>stores</b> what changed ({@link CatalogueWriter}), the system locked, unless it went or moved meanwhile, or
 * somebody's refresh read it later. A server that lists no tool at all where it had some keeps its catalogue, and says
 * so: a refresh takes the empty list over.</li>
 * </ol>
 * A read that fails is said in {@code last_error} and as the system's status, and waits 5, 10, 20… minutes, up to the
 * interval, and as long as a {@code Retry-After} asks, up to the interval too.
 */
@Component
class CatalogueReads implements SystemCatalogues {

    private static final Logger log = LoggerFactory.getLogger(CatalogueReads.class);

    /** The servers read at once by a replica. */
    static final int READERS = 8;

    /** Longer than the longest read: a session of a few requests and pages, each at the outbound client's timeout. */
    static final Duration LEASE = Duration.ofMinutes(10);

    /** The wait after the first failure; each one more in a row doubles it. */
    static final Duration FIRST_WAIT = Duration.ofMinutes(5);

    private final CatalogueReadStore store;

    private final CatalogueStore catalogue;

    private final CatalogueWriter writer;

    private final SystemStore systems;

    private final SystemClients clients;

    private final SystemAccounts accounts;

    private final Principals principals;

    private final SystemTransactions transactions;

    private final CatalogueReadProperties properties;

    private final boolean worker;

    private final TimeSource time;

    private final Semaphore free = new Semaphore(READERS);

    private final ExecutorService readers = Executors.newThreadPerTaskExecutor(
            Thread.ofVirtual().name("catalogue-read-", 0).factory());

    CatalogueReads(CatalogueReadStore store, CatalogueStore catalogue, CatalogueWriter writer, SystemStore systems,
            SystemClients clients, SystemAccounts accounts, Principals principals, SystemTransactions transactions,
            CatalogueReadProperties properties, TinfirmProperties tinfirm, TimeSource time) {
        this.store = store;
        this.catalogue = catalogue;
        this.writer = writer;
        this.systems = systems;
        this.clients = clients;
        this.accounts = accounts;
        this.principals = principals;
        this.transactions = transactions;
        this.properties = properties;
        this.worker = tinfirm.hasRole(TinfirmProperties.WORKER_ROLE);
        this.time = time;
    }

    @Scheduled(fixedDelayString = "${tinfirm.system.catalogue-read-tick:PT5S}",
            initialDelayString = "${tinfirm.system.catalogue-read-tick:PT5S}")
    void tick() {
        if (worker && properties.on()) {
            try {
                readDue();
            }
            catch (RuntimeException ex) {
                log.warn("The catalogue read tick failed", ex);
            }
        }
    }

    /**
     * Starts the reads of the servers that are due, as many as there are free readers, and waits for none: a server
     * that does not answer holds up no other. Safe on several replicas at once.
     */
    List<CompletableFuture<Void>> readDue() {
        int limit = free.availablePermits();
        if (limit == 0) {
            return List.of();
        }
        Instant now = time.now();
        return transactions.unscoped(() -> store.due(now, limit)).stream().map(this::start).toList();
    }

    private CompletableFuture<Void> start(CatalogueReadStore.Due due) {
        free.acquireUninterruptibly();
        try {
            return CompletableFuture.runAsync(() -> {
                try {
                    SystemContext.runInCompany(due.companyId(), () -> read(due.companyId(), due.systemId()));
                }
                catch (RuntimeException ex) {
                    // Its lease ends by itself, and it is tried again.
                    log.warn("The read of the catalogue of system {} failed", due.systemId(), ex);
                }
                finally {
                    free.release();
                }
            }, readers);
        }
        catch (RuntimeException ex) {
            free.release();
            throw ex;
        }
    }

    @PreDestroy
    void stop() {
        readers.shutdownNow();
    }

    /** One read, outside any transaction, in the company's tenant context; whether it ran: another may hold it. */
    boolean read(UUID companyId, UUID systemId) {
        NoTransaction.require("A catalogue's read");
        Instant startedAt = time.now();
        Read claimed = transactions.inCompany(companyId, () -> store.claim(companyId, systemId, startedAt,
                startedAt.plus(LEASE)).orElse(null));
        if (claimed == null) {
            return false;
        }
        Instant next;
        try {
            next = pass(claimed, startedAt);
        }
        catch (RuntimeException ex) {
            // A fault of Tinfirm's, not of the server: the system's status stays.
            log.warn("The read of the catalogue of system {} failed", systemId, ex);
            transactions.runInCompany(companyId, () -> store.failed(companyId, systemId, time.now(),
                    "The read failed (" + ex.getClass().getSimpleName() + ")"));
            next = time.now().plus(backoff(claimed.failures() + 1, properties.catalogueReadInterval(), null));
        }
        Instant then = next;
        transactions.runInCompany(companyId, () -> store.released(claimed, then));
        return true;
    }

    /** What a read uses: the system as it was then, the reader, and whose own account it is, if one's. */
    private record Plan(SystemStore.SystemRow system, Reader reader, @Nullable UUID ownerUserId) {
    }

    /** The read claimed: what it found is stored; answers when the next one is. */
    private Instant pass(Read claimed, Instant startedAt) {
        UUID companyId = claimed.companyId();
        UUID systemId = claimed.systemId();
        Plan plan = transactions.inCompany(companyId, () -> systems.find(companyId, systemId)
            .filter(system -> !system.paused())
            .flatMap(system -> plan(system, claimed))
            .orElse(null));
        if (plan == null) {
            return writer.next(startedAt);
        }
        SystemStore.SystemRow system = plan.system();
        Reader reader = plan.reader();
        String purpose = "system-tools:" + systemId;
        Optional<SystemAccounts.OwnCredential> revealed = switch (reader.with()) {
            case NONE -> Optional.empty();
            case CREDENTIAL -> accounts.revealCredential(companyId, Objects.requireNonNull(reader.credentialId()),
                    purpose);
            case OWN -> accounts.ownCredential(companyId, systemId, Objects.requireNonNull(plan.ownerUserId()),
                    purpose);
        };
        if (reader.with() != With.NONE && revealed.isEmpty()) {
            // It stopped working, or its grant could not be renewed now. Nothing was sent, so the system's status
            // stays, as after a refresh with such a credential.
            transactions.runInCompany(companyId, () -> store.failed(companyId, systemId, startedAt,
                    (reader.with() == With.OWN ? "Your account" : "The credential") + " on " + system.name()
                            + " could not be used: it may have to be signed in again"));
            return startedAt.plus(backoff(claimed.failures() + 1, properties.catalogueReadInterval(), null));
        }
        if (revealed.isPresent() && !revealed.get().endpoint().is(system.kind(), system.baseUrl(), system.network())) {
            // Moved meanwhile: nothing goes to the old endpoint.
            return startedAt;
        }
        SystemCalls.Credential credential = revealed.map(SystemAccounts.OwnCredential::credential).orElse(null);
        CallResult<McpClient.Listed> listed = clients.mcp(system)
            .listTools(new McpClient.Target(Objects.requireNonNull(system.baseUrl()),
                    credential != null && !credential.oauth() ? system.authHeader() : null,
                    credential != null ? credential.token() : null));
        return transactions.inCompany(companyId, () -> stored(claimed, system, reader, listed, startedAt));
    }

    /** Stores what the server answered, the system locked, in the transaction after the read. */
    private Instant stored(Read claimed, SystemStore.SystemRow read, Reader reader,
            CallResult<McpClient.Listed> listed, Instant startedAt) {
        UUID companyId = read.companyId();
        Instant now = time.now();
        SystemStore.SystemRow system = systems.lock(companyId, read.id()).orElse(null);
        if (system == null) {
            return now;
        }
        if (!Objects.equals(system.baseUrl(), read.baseUrl()) || !Objects.equals(system.network(), read.network())) {
            // What the old endpoint answered says nothing of the new one, which is due.
            return now;
        }
        boolean refreshed = store.find(companyId, read.id())
            .map(Read::readAt)
            .filter(at -> at.isAfter(startedAt))
            .isPresent();
        if (refreshed) {
            return writer.next(now);
        }
        CallResult.Failure failure = listed.failure();
        if (failure == null) {
            McpClient.Listed tools = Objects.requireNonNull(listed.value());
            if (!tools.tools().isEmpty() || catalogue.tools(companyId, read.id()).isEmpty()) {
                writer.listed(system, tools, reader);
                return writer.next(now);
            }
            String reason = system.name() + " listed no tools at all, so the ones it had stay. Refresh the tools to "
                    + "remove them";
            systems.updateStatus(companyId, read.id(), "ERROR", reason);
            store.failed(companyId, read.id(), now, reason);
            return now.plus(backoff(claimed.failures() + 1, properties.catalogueReadInterval(), null));
        }
        CatalogueWriter.Failed failed = writer.failed(system, failure, reader);
        if (failed.asked()) {
            return writer.next(now);
        }
        store.failed(companyId, read.id(), now, failed.reason());
        return now.plus(backoff(claimed.failures() + 1, properties.catalogueReadInterval(), failure.retryAfter()));
    }

    /**
     * What Tinfirm reads the server with by itself, in the caller's transaction; empty when it has nothing. A personal
     * server is read while its owner acts in the company and may have one: with their own {@code OK} account. A company
     * server is read with the system's credential that read it last while that is usable, else with the oldest usable
     * one; never with a member's own account, which acts for its member only when they ask (I3). Without any of them the
     * server is asked without a credential, unless it is known to want one.
     */
    private Optional<Plan> plan(SystemStore.SystemRow system, @Nullable Read last) {
        UUID companyId = system.companyId();
        UUID ownerId = system.ownerPrincipalId();
        PrincipalInfo owner = null;
        if (ownerId != null) {
            owner = principals.find(companyId, ownerId).filter(PrincipalInfo::active).orElse(null);
            if (owner == null || !systems.personalSystemsOn(companyId)) {
                return Optional.empty();
            }
        }
        Plan nothing = new Plan(system, new Reader(With.NONE, null, true), null);
        if (!system.accountsRequired()) {
            return Optional.of(nothing);
        }
        if (owner != null) {
            if (accounts.holdsUsable(companyId, system.id(), owner.id())) {
                return Optional.of(new Plan(system, new Reader(With.OWN, null, true), owner.userId()));
            }
        }
        else {
            List<UUID> usable = accounts.usableCredentials(companyId, system.id());
            if (!usable.isEmpty()) {
                UUID credential = last != null && last.credentialId() != null && usable.contains(last.credentialId())
                        ? last.credentialId() : usable.getFirst();
                return Optional.of(new Plan(system, new Reader(With.CREDENTIAL, credential, true), null));
            }
        }
        boolean answersWithout = last == null
                || (!last.credentialRequired() && (last.with() == null || last.with() == With.NONE));
        return answersWithout ? Optional.of(nothing) : Optional.empty();
    }

    /**
     * When Tinfirm reads the catalogue next by itself.
     *
     * @param at      null when it does not: its reads are off, the system is paused, or there is nothing to read it with
     * @param pending whether that read is due, or running
     */
    record Next(@Nullable Instant at, boolean pending) {

        static final Next NEVER = new Next(null, false);
    }

    /** When the system's catalogue is read next, in the caller's transaction. */
    Next next(SystemStore.SystemRow system, @Nullable Read last) {
        if (!properties.on() || system.paused() || plan(system, last).isEmpty()) {
            return Next.NEVER;
        }
        Instant now = time.now();
        Instant at = last != null ? last.nextReadAt() : now;
        return new Next(at, !at.isAfter(now));
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void accountUsable(UUID companyId, UUID systemId, @Nullable UUID principalId) {
        boolean reads = systems.find(companyId, systemId)
            .filter(system -> system.kind() == SystemKind.MCP)
            .filter(system -> principalId == null ? !system.personal()
                    : principalId.equals(system.ownerPrincipalId()))
            .isPresent();
        if (reads) {
            store.due(companyId, systemId, time.now());
        }
    }

    /** The wait after the failures in a row: 5, 10, 20… minutes, or what the server asked, up to the interval. */
    static Duration backoff(int failures, Duration interval, @Nullable Duration retryAfter) {
        Duration wait = FIRST_WAIT.multipliedBy(1L << Math.clamp(failures - 1, 0, 10));
        if (retryAfter != null && retryAfter.compareTo(wait) > 0) {
            wait = retryAfter;
        }
        return wait.compareTo(interval) > 0 ? interval : wait;
    }
}
