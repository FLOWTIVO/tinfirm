package com.flowtivo.tinfirm.agent.internal;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AgentDefinition;
import com.flowtivo.tinfirm.agent.AgentEvents;
import com.flowtivo.tinfirm.agent.AgentStatus;
import com.flowtivo.tinfirm.agent.BuiltInAgents;
import com.flowtivo.tinfirm.agent.Handles;
import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.runner.RuntimeKind;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * Makes each company's Setup assistant and keeps it at the shipped definition (ADR-0127): the name
 * {@value #NAME} (else {@value #FALLBACK_NAME} while a member's agent has it), the handle {@code setup} (else the next
 * free one), every runtime with Claude Code first, turns of {@value #TURN_MINUTES} minutes, no memory, an empty
 * ceiling (no systems, repositories or hosts, which nobody can add: nobody edits it) and the instructions of
 * {@code agent/setup-assistant.md}. The worker visits every company 30 seconds after a start and every 10 minutes; a
 * change of the shipped definition reaches each company as a new version of the agent, audited as {@code agent.changed}
 * by SYSTEM. Concurrent visits of two replicas meet at the unique index of V102, and the loser's visit fails and is
 * logged.
 */
@Component
class BuiltInAgentsImpl implements BuiltInAgents {

    private static final Logger log = LoggerFactory.getLogger(BuiltInAgentsImpl.class);

    static final String NAME = "Setup assistant";

    static final String FALLBACK_NAME = "Tinfirm Setup assistant";

    static final String DESCRIPTION = "Helps you set up Tinfirm: agents, triggers, your own MCP servers and accounts. "
            + "It drafts the changes; you apply them.";

    static final int TURN_MINUTES = 10;

    static final List<RuntimeKind> RUNTIMES = List.of(RuntimeKind.CLAUDE_CODE, RuntimeKind.CODEX,
            RuntimeKind.OPENCODE, RuntimeKind.PI);

    static final String INSTRUCTIONS = shipped("/agent/setup-assistant.md");

    private final AgentStore store;

    private final AgentVersions versions;

    private final AuditLog auditLog;

    private final ApplicationEventPublisher events;

    private final SystemTransactions transactions;

    private final TimeSource time;

    private final boolean worker;

    BuiltInAgentsImpl(AgentStore store, AgentVersions versions, AuditLog auditLog, ApplicationEventPublisher events,
            SystemTransactions transactions, TimeSource time, TinfirmProperties tinfirm) {
        this.store = store;
        this.versions = versions;
        this.auditLog = auditLog;
        this.events = events;
        this.transactions = transactions;
        this.time = time;
        this.worker = tinfirm.hasRole(TinfirmProperties.WORKER_ROLE);
    }

    @Scheduled(fixedDelayString = "${tinfirm.assistant.reconcile-interval:PT10M}",
            initialDelayString = "${tinfirm.assistant.reconcile-initial-delay:PT30S}")
    void scheduledVisit() {
        if (worker) {
            visitAll();
        }
    }

    /** Visits every company; answers how many it visited without a failure. */
    int visitAll() {
        int visited = 0;
        for (UUID companyId : transactions.unscoped(store::allCompanies)) {
            try {
                transactions.inCompany(companyId, () -> ensure(companyId));
                visited++;
            }
            catch (RuntimeException ex) {
                log.warn("The Setup assistant of company {} could not be made or updated", companyId, ex);
            }
        }
        return visited;
    }

    @Override
    @Transactional
    public UUID ensure(UUID companyId) {
        Optional<AgentStore.AgentRow> existing = store.findBuiltIn(companyId, SETUP);
        return existing.isPresent() ? update(existing.get()) : create(companyId);
    }

    /**
     * The name it takes: {@code Setup assistant}, else {@code Tinfirm Setup assistant}, else that with the first number
     * from 2 that no other live agent of the company has (names are unique per company, {@code agent_name_uq}).
     */
    private String freeName(UUID companyId, @Nullable UUID exceptId) {
        if (!store.nameTaken(companyId, NAME, exceptId)) {
            return NAME;
        }
        String name = FALLBACK_NAME;
        for (int n = 2; store.nameTaken(companyId, name, exceptId); n++) {
            name = FALLBACK_NAME + " " + n;
        }
        return name;
    }

    /** Whether the name is one {@link #freeName} gives. */
    private static boolean ours(String name) {
        return name.equals(NAME) || name.equals(FALLBACK_NAME) || name.startsWith(FALLBACK_NAME + " ");
    }

    private UUID create(UUID companyId) {
        String name = freeName(companyId, null);
        String handle = Handles.unique(SETUP, store.handlesLike(companyId, SETUP, null));
        Instant now = time.now();
        AgentStore.AgentRow row = new AgentStore.AgentRow(Ids.newId(), companyId, name, handle, DESCRIPTION,
                INSTRUCTIONS, RUNTIMES, TURN_MINUTES, false, null, AgentStatus.ACTIVE, null, null, 1, null, now, now,
                null, null, SETUP);
        store.insert(row);
        versions.first(companyId, row.id(), name, handle, RUNTIMES, AgentDefinition.EMPTY, now);
        auditLog.record(audit(AuditAction.AGENT_CREATED, row).build());
        events.publishEvent(new AgentEvents.AgentCreated(companyId, row.id()));
        return row.id();
    }

    private UUID update(AgentStore.AgentRow row) {
        List<String> changed = new ArrayList<>();
        String name = row.name();
        // A fallback name goes back to Setup assistant once that is free; another name is never kept.
        if (!ours(name) || !name.equals(NAME) && !store.nameTaken(row.companyId(), NAME, row.id())) {
            name = freeName(row.companyId(), row.id());
        }
        if (!name.equals(row.name())) {
            changed.add("name");
        }
        if (!DESCRIPTION.equals(row.description())) {
            changed.add("description");
        }
        if (!INSTRUCTIONS.equals(row.instructions())) {
            changed.add("instructions");
        }
        if (!RUNTIMES.equals(row.runtimes())) {
            changed.add("runtimes");
        }
        if (row.turnTimeLimitMinutes() == null || row.turnTimeLimitMinutes() != TURN_MINUTES) {
            changed.add("turnTimeLimitMinutes");
        }
        if (row.memoryAllowed()) {
            changed.add("memoryAllowed");
        }
        if (row.notificationsAllowed()) {
            changed.add("notificationsAllowed");
        }
        if (row.isolationLevel() != null) {
            changed.add("isolation");
        }
        if (changed.isEmpty()) {
            return row.id();
        }
        Instant now = time.now();
        AgentDefinition before = store.definition(row.companyId(), row.id());
        store.update(row.companyId(), row.id(), name, row.handle(), DESCRIPTION, INSTRUCTIONS, RUNTIMES,
                TURN_MINUTES, false, false, null, now);
        AgentVersions.Versioned versioned = versions.next(row, before, name, row.handle(), RUNTIMES, null, now);
        AgentStore.AgentRow after = store.findLive(row.companyId(), row.id()).orElseThrow();
        auditLog.record(audit(AuditAction.AGENT_CHANGED, after).detail("changed", changed).build());
        versions.announce(row.companyId(), row.id(), row.version(), versioned, null);
        return row.id();
    }

    private static AuditRecord.Builder audit(AuditAction action, AgentStore.AgentRow row) {
        return AuditRecord.company(row.companyId(), action, CurrentActor.actor())
            .target(AgentVersions.TARGET, row.id())
            .detail("name", row.name())
            .detail("handle", row.handle())
            .detail("runtimes", row.runtimes().stream().map(Enum::name).toList())
            .detail("turnTimeLimitMinutes", row.turnTimeLimitMinutes())
            .detail("memoryAllowed", row.memoryAllowed())
            .detail("notificationsAllowed", row.notificationsAllowed())
            .detail("isolation", AgentIsolations.audited(row.isolationLevel()))
            .detail("ownerPrincipalId", null)
            .detail("builtIn", row.builtinKey())
            .detail("version", row.version());
    }

    private static String shipped(String resource) {
        try (InputStream in = BuiltInAgentsImpl.class.getResourceAsStream(resource)) {
            if (in == null) {
                throw new IllegalStateException("The shipped instructions " + resource + " are missing");
            }
            return new String(in.readAllBytes(), StandardCharsets.UTF_8).strip();
        }
        catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
    }
}
