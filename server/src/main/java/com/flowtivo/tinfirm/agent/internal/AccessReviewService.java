package com.flowtivo.tinfirm.agent.internal;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AccessReviews;
import com.flowtivo.tinfirm.agent.AgentAccess;
import com.flowtivo.tinfirm.agent.AgentAccessUsage;
import com.flowtivo.tinfirm.agent.AgentDefinition;
import com.flowtivo.tinfirm.agent.AgentTriggers;
import com.flowtivo.tinfirm.agent.RepositoryAccess;
import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.AccessReview;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewItem;
import com.flowtivo.tinfirm.shared.api.model.AccessReviewItemKind;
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
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;

/**
 * Access reviews for agents (ADR-0122, CONVENTIONS §15.30): what an agent can reach with how much it used each, from
 * the aggregate {@code agent_access_usage}; the removal of one item, a narrowing by {@link AgentService}; the review
 * that is due every interval of the company's, "Mark as reviewed", and the admins' list of what is due. Whoever may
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

    AccessReviewService(AccessReviewStore reviews, AgentStore store, AgentService agents, AgentCallers callers,
            CompanyAccessGuard companyAccess, ObjectProvider<AgentTriggers> triggers, Principals principals,
            UserDisplayNames users, AuditLog auditLog, TimeSource time) {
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
            reviews.count(companyId, agentId, AccessReviewStore.TOOL, systemId, tool, time.now());
        }
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void pushed(UUID companyId, UUID agentId, UUID systemId, UUID repositoryId) {
        reviews.count(companyId, agentId, AccessReviewStore.REPOSITORY, systemId, repositoryId.toString(),
                time.now());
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

    /** {@code POST /agents/{agentId}/access-review}: "Mark as reviewed". */
    @Transactional
    public AccessReview markReviewed(UUID companyId, UUID agentId) {
        Editable edit = editable(companyId, agentId, true);
        Instant now = time.now();
        List<AccessReviewItem> items = items(companyId, edit.row().id(), store.definition(companyId, agentId), now);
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
        List<AccessReviewStore.DueRow> rows = reviews.due(companyId, startedBy, true, null, false, DUE_LIMIT);
        Map<UUID, String> owners = principals.displayNames(companyId,
                rows.stream().map(AccessReviewStore.DueRow::ownerPrincipalId).filter(Objects::nonNull).distinct().toList());
        List<DueAccessReview> items = new ArrayList<>();
        for (AccessReviewStore.DueRow row : rows) {
            items.add(new DueAccessReview(row.agentId(), row.name(), ts(row.from().plus(Duration.ofDays(interval))))
                .ownerPrincipalId(row.ownerPrincipalId())
                .ownerName(row.ownerPrincipalId() != null ? owners.get(row.ownerPrincipalId()) : null)
                .lastReviewedAt(nullableTs(row.reviewedAt())));
        }
        return new DueAccessReviews(items, rows.size() < DUE_LIMIT ? rows.size() : reviews.countDue(companyId, startedBy));
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public List<Due> due(UUID companyId, @Nullable UUID ownerPrincipalId, boolean unowned, int limit) {
        if (ownerPrincipalId == null && !unowned) {
            return List.of();
        }
        Duration interval = Duration.ofDays(reviews.intervalDays(companyId));
        return reviews.due(companyId, time.now().minus(interval), false, ownerPrincipalId, unowned, limit)
            .stream()
            .map(row -> new Due(row.agentId(), row.name(), row.ownerPrincipalId(), row.from().plus(interval),
                    row.reviewedAt()))
            .toList();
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
        AgentAccess rights = AgentCallers.access(caller, row.ownerPrincipalId(), store.shares(companyId, agentId));
        if (!rights.sees()) {
            throw AgentService.notFound();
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
        boolean reaches = !definition.systems().isEmpty() || !definition.hosts().isEmpty();
        Instant dueAt = reaches ? review.from().plus(Duration.ofDays(interval)) : null;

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
            .lastReviewedAt(nullableTs(review.reviewedAt()))
            .lastReviewedBy(by)
            .lastReviewedByName(by != null ? users.displayNames(List.of(by)).get(by) : null)
            .dueAt(nullableTs(dueAt));
    }

    /** One item per tool, repository and host of the definition, with its usage. */
    private List<AccessReviewItem> items(UUID companyId, UUID agentId, AgentDefinition definition, Instant now) {
        LocalDate since = LocalDate.ofInstant(now, ZoneOffset.UTC).minusDays(WINDOW_DAYS - 1L);
        Map<String, AccessReviewStore.Usage> usage = new HashMap<>();
        for (AccessReviewStore.Usage row : reviews.usage(companyId, agentId, since)) {
            usage.put(key(row.kind(), row.systemId(), row.item()), row);
        }
        List<AccessReviewItem> items = new ArrayList<>();
        for (AgentDefinition.SystemEntry system : definition.systems()) {
            for (AgentDefinition.ToolEntry tool : system.tools()) {
                items.add(used(new AccessReviewItem().kind(AccessReviewItemKind.TOOL)
                    .systemId(system.systemId())
                    .tool(tool.name())
                    .mode(AgentToolMode.fromValue(tool.mode().name())),
                        usage.get(key(AccessReviewStore.TOOL, system.systemId(), tool.name()))));
            }
        }
        for (AgentDefinition.RepositoryEntry repository : definition.repositories()) {
            AccessReviewItem item = new AccessReviewItem().kind(AccessReviewItemKind.REPOSITORY)
                .systemId(repository.systemId())
                .repositoryId(repository.repositoryId())
                .access(AgentRepositoryAccess.fromValue(repository.access().name()));
            AccessReviewStore.Usage pushes = usage.get(key(AccessReviewStore.REPOSITORY, repository.systemId(),
                    repository.repositoryId().toString()));
            // The audit log records pushes, never reads: nothing is known of a repository the agent only reads, unless
            // it pushed to it while it could.
            items.add(repository.access() == RepositoryAccess.WRITE || pushes != null ? used(item, pushes)
                    : item.usage(AccessReviewUsage.NOT_RECORDED));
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

    private static OffsetDateTime ts(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    private static @Nullable OffsetDateTime nullableTs(@Nullable Instant instant) {
        return instant != null ? ts(instant) : null;
    }
}
