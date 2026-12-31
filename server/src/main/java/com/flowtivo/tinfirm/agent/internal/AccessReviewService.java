package com.flowtivo.tinfirm.agent.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import com.flowtivo.tinfirm.agent.AccessReviews;
import com.flowtivo.tinfirm.agent.AgentAccess;
import com.flowtivo.tinfirm.agent.AgentAccessUsage;
import com.flowtivo.tinfirm.agent.AgentDefinition;
import com.flowtivo.tinfirm.agent.AgentTriggers;
import com.flowtivo.tinfirm.agent.RepositoryAccess;
import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.company.CompanyDirectory;
import com.flowtivo.tinfirm.principal.PrincipalInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.access.CompanyRole;
import com.flowtivo.tinfirm.shared.api.model.AccessReview;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewItem;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewItemKind;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewMarkRequest;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewRemovalRequest;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewSettings;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewTrigger;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewUsage;
import com.flowtivo.tinfirm.shared.api.model.AgentRepositoryAccess;
import com.flowtivo.tinfirm.shared.api.model.AgentToolMode;
import com.flowtivo.tinfirm.shared.api.model.DueAccessReview;
import com.flowtivo.tinfirm.shared.api.model.DueAccessReviews;
import com.flowtivo.tinfirm.shared.api.model.TriggerStatus;
import com.flowtivo.tinfirm.shared.directory.UserDisplayNames;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.tenant.TenantContext;
import com.flowtivo.tinfirm.shared.tenant.TenantContextHolder;
import com.flowtivo.tinfirm.shared.tenant.TenantScope;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;

/**
 * Access reviews for agents (ADR-0128, CONVENTIONS §15.30): what an agent can reach with what is known of its use of
 * each, from the aggregate {@code agent_access_usage}, whose rows a transaction writes at its commit in one order; the
 * removal of one item, a narrowing by {@link AgentService}; the review that is due every interval of the company's,
 * "Mark as reviewed" of the version shown, and the admins' list of what is due. Whoever may
 * edit the agent reads, removes and marks; an agent the caller does not see is 404.
 */
@Service
class AccessReviewService implements AgentAccessUsage, AccessReviews {

    /** The days {@code recentUses} counts. */
    static final int WINDOW_DAYS = 90;

    static final int MIN_INTERVAL_DAYS = 30;

    static final int MAX_INTERVAL_DAYS = 365;

    private static final int DUE_LIMIT = 200;

    private final AccessReviewStore reviews;

    private final AgentStore store;

    private final AgentService agents;

    private final AgentCallers callers;

    private final CompanyAccessGuard companyAccess;

    private final ObjectProvider<AgentTriggers> triggers;

    private final Principals principals;

    private final UserDisplayNames users;

    private final AuditLog auditLog;

    private final TimeSource time;

    private final CompanyDirectory companies;

    private final TenantScope tenants;

    AccessReviewService(AccessReviewStore reviews, AgentStore store, AgentService agents, AgentCallers callers,
            CompanyAccessGuard companyAccess, ObjectProvider<AgentTriggers> triggers, Principals principals,
            UserDisplayNames users, AuditLog auditLog, TimeSource time, CompanyDirectory companies,
            TenantScope tenants) {
        this.companies = companies;
        this.tenants = tenants;
        this.reviews = reviews;
        this.store = store;
        this.agents = agents;
        this.callers = callers;
        this.companyAccess = companyAccess;
        this.triggers = triggers;
        this.principals = principals;
        this.users = users;
        this.auditLog = auditLog;
        this.time = time;
    }

    // ---- usage, beside the audit records ---------------------------------------------------------------------------

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void toolCalled(UUID companyId, UUID agentId, UUID systemId, String tool) {
        // A tool of a person's own MCP server may carry a name no agent lists: not an item of any review.
        if (tool.length() <= 64) {
            count(new UsageKey(agentId, AccessReviewStore.TOOL, systemId, tool, today()), companyId);
        }
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean calledSince(UUID companyId, UUID agentId, UUID systemId, String tool, LocalDate since) {
        return reviews.usedSince(companyId, agentId, AccessReviewStore.TOOL, systemId, tool, since);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void pushed(UUID companyId, UUID agentId, UUID systemId, UUID repositoryId) {
        count(new UsageKey(agentId, AccessReviewStore.REPOSITORY, systemId, repositoryId.toString(), today()),
                companyId);
    }

    /** A row of {@code agent_access_usage}, in the one order every transaction writes its rows in. */
    private record UsageKey(UUID agentId, String kind, UUID systemId, String item, LocalDate day)
            implements Comparable<UsageKey> {

        private static final Comparator<UsageKey> ORDER = Comparator.comparing(UsageKey::agentId)
            .thenComparing(UsageKey::kind)
            .thenComparing(UsageKey::systemId)
            .thenComparing(UsageKey::item)
            .thenComparing(UsageKey::day);

        @Override
        public int compareTo(UsageKey other) {
            return ORDER.compare(this, other);
        }
    }

    /** What a transaction counted for one row, and the tenant context it counted in. */
    private static final class Counted {

        private final UUID companyId;

        private final TenantContext context;

        private int uses;

        private Instant last;

        private Counted(UUID companyId, TenantContext context, Instant at) {
            this.companyId = companyId;
            this.context = context;
            this.last = at;
        }
    }

    /**
     * Keeps the use for the transaction's commit. A usage row is shared by every conversation of its agent and stays
     * locked until the commit, so a transaction that wrote its rows as it went would hold them while it locks other
     * rows, and two that counted the same tools in another order would deadlock. Instead the transaction writes them
     * once, after everything else it locks but the audit chain's head, in the order of {@link UsageKey}.
     */
    private void count(UsageKey key, UUID companyId) {
        @SuppressWarnings("unchecked")
        TreeMap<UsageKey, Counted> pending = (TreeMap<UsageKey, Counted>) TransactionSynchronizationManager
            .getResource(this);
        if (pending == null) {
            TreeMap<UsageKey, Counted> counts = new TreeMap<>();
            pending = counts;
            TransactionSynchronizationManager.bindResource(this, counts);
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {

                @Override
                public int getOrder() {
                    // After every other synchronization's writes; the audit log appends after all of them (§8).
                    return LOWEST_PRECEDENCE;
                }

                @Override
                public void beforeCommit(boolean readOnly) {
                    tenants.eachIn(List.copyOf(counts.entrySet()), entry -> entry.getValue().context,
                            entry -> reviews.count(entry.getValue().companyId, entry.getKey().agentId(),
                                    entry.getKey().kind(), entry.getKey().systemId(), entry.getKey().item(),
                                    entry.getValue().uses, entry.getValue().last));
                    counts.clear();
                }

                @Override
                public void afterCompletion(int status) {
                    TransactionSynchronizationManager.unbindResourceIfPossible(AccessReviewService.this);
                }
            });
        }
        Instant now = time.now();
        Counted counted = pending.computeIfAbsent(key,
                absent -> new Counted(companyId, TenantContextHolder.current(), now));
        counted.uses++;
        if (now.isAfter(counted.last)) {
            counted.last = now;
        }
    }

    private LocalDate today() {
        return LocalDate.ofInstant(time.now(), ZoneOffset.UTC);
    }

    // ---- the review ------------------------------------------------------------------------------------------------

    /** {@code GET /agents/{agentId}/access-review}. */
    @Transactional(readOnly = true)
    public AccessReview get(UUID companyId, UUID agentId) {
        return view(companyId, editable(companyId, agentId, false));
    }

    /** {@code POST /agents/{agentId}/access-review/removals}. */
    @Transactional
    public AccessReview remove(UUID companyId, UUID agentId, AccessReviewRemovalRequest request) {
        editable(companyId, agentId, false);
        AccessRemoval removal = switch (request.getKind()) {
            case TOOL -> new AccessRemoval.Tool(required(request.getSystemId(), "systemId"),
                    required(request.getTool(), "tool"));
            case SYSTEM -> new AccessRemoval.WholeSystem(required(request.getSystemId(), "systemId"));
            case REPOSITORY -> new AccessRemoval.Repository(required(request.getRepositoryId(), "repositoryId"));
            case HOST -> new AccessRemoval.Host(required(request.getHost(), "host"));
        };
        agents.removeAccess(companyId, agentId, removal);
        return view(companyId, editable(companyId, agentId, false));
    }

    /**
     * {@code POST /agents/{agentId}/access-review}: "Mark as reviewed", of the version the reviewer saw. An agent
     * changed since (an approval for good that added a host, another editor) is {@code 409 AGENT_VERSION_CHANGED}:
     * nobody attests what they were not shown.
     */
    @Transactional
    public AccessReview markReviewed(UUID companyId, UUID agentId, AccessReviewMarkRequest request) {
        Editable edit = editable(companyId, agentId, true);
        if (edit.row().version() != request.getVersion()) {
            throw ApiException.conflict(ProblemCode.AGENT_VERSION_CHANGED, "The agent changed since you opened its "
                    + "review: it is at version " + edit.row().version() + ". Look at it again, then mark it",
                    Map.<String, Object>of("details", Map.of("version", edit.row().version())));
        }
        Instant now = time.now();
        List<AccessReviewItem> items = items(companyId, edit.row().id(), store.definition(companyId, agentId), now)
            .stream()
            .filter(item -> item.getKind() != AccessReviewItemKind.SYSTEM)
            .toList();
        reviews.reviewed(companyId, agentId, now, edit.caller().userId());
        auditLog.record(AuditRecord.company(companyId, AuditAction.AGENT_ACCESS_REVIEWED, CurrentActor.actor())
            .target(AgentVersions.TARGET, agentId)
            .detail("version", edit.row().version())
            .detail("intervalDays", reviews.intervalDays(companyId))
            .detail("items", items.size())
            .detail("unused", count(items, AccessReviewUsage.NEVER_USED) + count(items, AccessReviewUsage.NOT_IN_90_DAYS))
            .detail("notRecorded", count(items, AccessReviewUsage.NOT_RECORDED))
            .build());
        return view(companyId, edit);
    }

    /** {@code GET /access-reviews}: what is due in the company, for OWNER and ADMIN. */
    @Transactional(readOnly = true)
    public DueAccessReviews listDue(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_AGENTS);
        int interval = reviews.intervalDays(companyId);
        Instant startedBy = time.now().minus(Duration.ofDays(interval));
        List<AccessReviewStore.DueRow> rows = reviews.due(companyId, startedBy, null, DUE_LIMIT);
        Map<UUID, String> owners = principals.displayNames(companyId,
                rows.stream().map(AccessReviewStore.DueRow::ownerPrincipalId).filter(Objects::nonNull).distinct().toList());
        List<DueAccessReview> items = new ArrayList<>();
        for (AccessReviewStore.DueRow row : rows) {
            items.add(new DueAccessReview(row.agentId(), row.name(), ts(row.from().plus(Duration.ofDays(interval))))
                .ownerPrincipalId(row.ownerPrincipalId())
                .ownerName(row.ownerPrincipalId() != null ? owners.get(row.ownerPrincipalId()) : null)
                .lastReviewedAt(ts(row.reviewedAt())));
        }
        return new DueAccessReviews(items, rows.size() < DUE_LIMIT ? rows.size() : reviews.countDue(companyId, startedBy));
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public List<Due> due(UUID companyId, @Nullable UUID principalId, boolean admin, int limit) {
        Map<UUID, Boolean> acts = new HashMap<>();
        boolean readerActs = principalId != null && canAct(companyId, principalId, acts);
        if (!admin && !readerActs) {
            return List.of();
        }
        Duration interval = Duration.ofDays(reviews.intervalDays(companyId));
        Instant startedBy = time.now().minus(interval);
        List<AccessReviewStore.DueRow> rows;
        if (admin) {
            // An admin also gets the reviews whose owner cannot act: no owner, a suspended one, a Viewer. Who cannot
            // is decided per owner of a due review first, so that the query's limit cuts only what the reader gets.
            // Two lookups for all of them, whatever their number: their principals, and the company's Viewers.
            List<UUID> owners = reviews.dueOwners(companyId, startedBy);
            Map<UUID, PrincipalInfo> known = principals.findAll(companyId, owners);
            java.util.Set<UUID> viewers = owners.isEmpty() ? java.util.Set.of()
                    : companies.usersWithRole(companyId, CompanyRole.VIEWER);
            List<UUID> theirs = new ArrayList<>();
            for (UUID owner : owners) {
                PrincipalInfo info = known.get(owner);
                boolean ownerActs = info != null && info.active() && info.userId() != null
                        && !viewers.contains(info.userId());
                if (owner.equals(principalId) ? readerActs : !ownerActs) {
                    theirs.add(owner);
                }
            }
            rows = reviews.dueOfOwnersOrNone(companyId, startedBy, theirs, limit);
        }
        else {
            rows = reviews.due(companyId, startedBy, principalId, limit);
        }
        return rows.stream()
            .map(row -> new Due(row.agentId(), row.name(), row.ownerPrincipalId(), row.from().plus(interval),
                    row.reviewedAt()))
            .toList();
    }

    /** Whether the principal can review an agent it owns: an active member who is no Viewer. */
    private boolean canAct(UUID companyId, UUID principalId, Map<UUID, Boolean> known) {
        return known.computeIfAbsent(principalId, id -> principals.find(companyId, id)
            .filter(PrincipalInfo::active)
            .map(PrincipalInfo::userId)
            .flatMap(userId -> companies.roleOf(companyId, userId))
            .filter(role -> role != CompanyRole.VIEWER)
            .isPresent());
    }

    // ---- settings --------------------------------------------------------------------------------------------------

    /** {@code GET /access-review-settings}. */
    @Transactional(readOnly = true)
    public AccessReviewSettings settings(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_AGENTS);
        return new AccessReviewSettings(reviews.intervalDays(companyId));
    }

    /** {@code PUT /access-review-settings}. */
    @Transactional
    public AccessReviewSettings putSettings(UUID companyId, AccessReviewSettings request) {
        companyAccess.require(companyId, CompanyPermission.MANAGE_AGENTS);
        int days = Objects.requireNonNull(request.getIntervalDays(), "intervalDays");
        if (days < MIN_INTERVAL_DAYS || days > MAX_INTERVAL_DAYS) {
            throw ApiException.invalid("The interval is from " + MIN_INTERVAL_DAYS + " to " + MAX_INTERVAL_DAYS
                    + " days", "intervalDays");
        }
        int previous = reviews.intervalDays(companyId);
        if (days != previous) {
            reviews.setIntervalDays(companyId, days, time.now(), CurrentActor.requireUser().id());
            auditLog.record(AuditRecord
                .company(companyId, AuditAction.ACCESS_REVIEW_SETTINGS_CHANGED, CurrentActor.actor())
                .target("access_review_settings", companyId)
                .detail("intervalDays", days)
                .detail("previousIntervalDays", previous)
                .build());
        }
        return new AccessReviewSettings(days);
    }

    // ---- rules -----------------------------------------------------------------------------------------------------

    /** A caller who may edit the agent, and its row. */
    private record Editable(AgentCallers.Caller caller, AgentStore.AgentRow row) {
    }

    /** As {@code AgentService}'s edit right: 404 for an agent the caller does not see, 403 for one they only see. */
    private Editable editable(UUID companyId, UUID agentId, boolean lock) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        AgentCallers.Caller caller = callers.current(access);
        AgentStore.AgentRow row = (lock ? store.lockLive(companyId, agentId) : store.findLive(companyId, agentId))
            .orElseThrow(AgentService::notFound);
        AgentAccess rights = AgentCallers.access(caller, row.ownerPrincipalId(), row.builtIn(),
                store.shares(companyId, agentId));
        if (!rights.sees()) {
            throw AgentService.notFound();
        }
        if (row.builtIn()) {
            throw ApiException.forbidden(ProblemCode.AGENT_NOT_EDITABLE,
                    "Tinfirm defines this agent, and it reaches no system, repository or host to review");
        }
        if (!rights.edits()) {
            throw ApiException.forbidden(ProblemCode.AGENT_NOT_EDITABLE,
                    "Only the agent's owner and the company's admins review what it can reach");
        }
        return new Editable(caller, row);
    }

    private AccessReview view(UUID companyId, Editable edit) {
        UUID agentId = edit.row().id();
        Instant now = time.now();
        AgentStore.AgentRow row = store.findLive(companyId, agentId).orElseThrow(AgentService::notFound);
        AgentDefinition definition = store.definition(companyId, agentId);
        AccessReviewStore.Review review = reviews.review(companyId, agentId).orElseThrow(AgentService::notFound);
        int interval = reviews.intervalDays(companyId);
        Instant dueAt = reaches(definition) ? review.from().plus(Duration.ofDays(interval)) : null;

        List<AccessReviewTrigger> seen = new ArrayList<>();
        int hidden = 0;
        AgentTriggers uses = triggers.getIfAvailable();
        if (uses != null) {
            for (AgentTriggers.Use use : uses.using(companyId, agentId)) {
                AgentCallers.Caller caller = edit.caller();
                boolean sees = caller.admin() || use.authorPrincipalId().equals(caller.principalId())
                        || (use.teamGroupId() != null && caller.groupIds().contains(use.teamGroupId()));
                if (sees) {
                    seen.add(new AccessReviewTrigger(use.id(), use.name(),
                            use.paused() ? TriggerStatus.PAUSED : TriggerStatus.ACTIVE));
                }
                else {
                    hidden++;
                }
            }
        }
        UUID by = review.reviewedBy();
        return new AccessReview(agentId, row.version(), WINDOW_DAYS, interval, dueAt != null && !dueAt.isAfter(now),
                items(companyId, agentId, definition, now), seen, hidden)
            .lastReviewedAt(ts(review.reviewedAt()))
            .lastReviewedBy(by)
            .lastReviewedByName(by != null ? users.displayNames(List.of(by)).get(by) : null)
            .dueAt(ts(dueAt));
    }

    /** Whether the agent can reach anything: a system (its tools and repositories) or a network host. */
    static boolean reaches(AgentDefinition definition) {
        return !definition.systems().isEmpty() || !definition.hosts().isEmpty();
    }

    /** One item per system, tool, repository and host of the definition, with its usage. */
    private List<AccessReviewItem> items(UUID companyId, UUID agentId, AgentDefinition definition, Instant now) {
        LocalDate since = LocalDate.ofInstant(now, ZoneOffset.UTC).minusDays(WINDOW_DAYS - 1L);
        Map<String, AccessReviewStore.Usage> usage = new HashMap<>();
        for (AccessReviewStore.Usage row : reviews.usage(companyId, agentId, since)) {
            usage.put(key(row.kind(), row.systemId(), row.item()), row);
        }
        List<AccessReviewItem> items = new ArrayList<>();
        for (AgentDefinition.SystemEntry system : definition.systems()) {
            long recent = 0;
            Instant last = null;
            List<AccessReviewItem> tools = new ArrayList<>();
            for (AgentDefinition.ToolEntry tool : system.tools()) {
                AccessReviewStore.Usage calls = usage.get(key(AccessReviewStore.TOOL, system.systemId(), tool.name()));
                if (calls != null) {
                    recent += calls.recent();
                    last = last == null || calls.lastUsed().isAfter(last) ? calls.lastUsed() : last;
                }
                tools.add(used(new AccessReviewItem().kind(AccessReviewItemKind.TOOL)
                    .systemId(system.systemId())
                    .tool(tool.name())
                    .mode(AgentToolMode.fromValue(tool.mode().name())), calls));
            }
            // The system as a whole: its tools' calls together. Without tools it serves its repositories only, and
            // nothing is known of it.
            AccessReviewItem whole = new AccessReviewItem().kind(AccessReviewItemKind.SYSTEM)
                .systemId(system.systemId());
            items.add(system.tools().isEmpty() ? whole.usage(AccessReviewUsage.NOT_RECORDED)
                    : used(whole, last == null ? null
                            : new AccessReviewStore.Usage(AccessReviewStore.TOOL, system.systemId(), "", recent,
                                    last)));
            items.addAll(tools);
        }
        for (AgentDefinition.RepositoryEntry repository : definition.repositories()) {
            AccessReviewItem item = new AccessReviewItem().kind(AccessReviewItemKind.REPOSITORY)
                .systemId(repository.systemId())
                .repositoryId(repository.repositoryId())
                .access(AgentRepositoryAccess.fromValue(repository.access().name()));
            AccessReviewStore.Usage pushes = usage.get(key(AccessReviewStore.REPOSITORY, repository.systemId(),
                    repository.repositoryId().toString()));
            // The audit log records pushes, never reads: a repository without a push lately may be read every night,
            // so it is never "unused". What is known is said: its pushes, and the last one.
            int recent = pushes != null ? (int) Math.min(Integer.MAX_VALUE, pushes.recent()) : 0;
            item.usage(recent > 0 ? AccessReviewUsage.USED : AccessReviewUsage.NOT_RECORDED);
            if (pushes != null || repository.access() == RepositoryAccess.WRITE) {
                item.recentUses(recent).lastUsedAt(pushes != null ? ts(pushes.lastUsed()) : null);
            }
            items.add(item);
        }
        for (String host : definition.hosts()) {
            items.add(new AccessReviewItem().kind(AccessReviewItemKind.HOST)
                .host(host)
                .usage(AccessReviewUsage.NOT_RECORDED));
        }
        return items;
    }

    private static AccessReviewItem used(AccessReviewItem item, AccessReviewStore.@Nullable Usage usage) {
        if (usage == null) {
            return item.usage(AccessReviewUsage.NEVER_USED).recentUses(0);
        }
        int recent = (int) Math.min(Integer.MAX_VALUE, usage.recent());
        return item.usage(recent > 0 ? AccessReviewUsage.USED : AccessReviewUsage.NOT_IN_90_DAYS)
            .recentUses(recent)
            .lastUsedAt(ts(usage.lastUsed()));
    }

    private static int count(List<AccessReviewItem> items, AccessReviewUsage usage) {
        return (int) items.stream().filter(item -> item.getUsage() == usage).count();
    }

    private static String key(String kind, UUID systemId, String item) {
        return kind + ':' + systemId + ':' + item;
    }

    private static <T> T required(@Nullable T value, String field) {
        if (value == null) {
            throw ApiException.invalid("A removal of this kind names " + field, field);
        }
        return value;
    }
}
