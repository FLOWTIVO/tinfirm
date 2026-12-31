package com.flowtivo.tinfirm.governance.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.model.PlatformModel;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.api.model.RunFinding;
import com.flowtivo.tinfirm.shared.api.model.RunFindingPage;
import com.flowtivo.tinfirm.shared.api.model.RunFindingSeverity;
import com.flowtivo.tinfirm.shared.api.model.RunFindingStatus;
import com.flowtivo.tinfirm.shared.api.model.RunFindingStatusChange;
import com.flowtivo.tinfirm.shared.api.model.RunReviewAfterCall;
import com.flowtivo.tinfirm.shared.api.model.RunReviewBeforeCall;
import com.flowtivo.tinfirm.shared.api.model.RunReviewCheckFailure;
import com.flowtivo.tinfirm.shared.api.model.RunReviewJob;
import com.flowtivo.tinfirm.shared.api.model.RunReviewJobRequest;
import com.flowtivo.tinfirm.shared.api.model.RunReviewRule;
import com.flowtivo.tinfirm.shared.api.model.RunReviewSettings;
import com.flowtivo.tinfirm.shared.api.model.RunReviewSettingsRequest;
import com.flowtivo.tinfirm.shared.api.model.RunReviewStatus;
import com.flowtivo.tinfirm.shared.directory.AgentDisplayNames;
import com.flowtivo.tinfirm.shared.directory.UserDisplayNames;
import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.licence.Feature;
import com.flowtivo.tinfirm.shared.licence.Licensing;
import com.flowtivo.tinfirm.shared.pagination.Page;
import com.flowtivo.tinfirm.shared.pagination.PageRequest;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.text.Texts;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.trigger.TriggerDirectory;

import tools.jackson.databind.json.JsonMapper;

/**
 * The security review of runs as its readers use it (ADR-0125, {@code RUN_REVIEW}; CONVENTIONS §15.33), in the
 * caller's transaction after its access check ({@link RunReviewService}): the findings with what the caller may see
 * of them, their status, the rules, and the jobs over past runs, which {@link RunReviewWorker} runs.
 * <p>
 * A finding never widens who reads a conversation (decision 8): its conversation's key is answered only to a caller
 * who may open the conversation ({@link Conversations#maySee}); everyone else gets the id, as the audit log shows it.
 */
@Component
class RunReviewsImpl implements RunReviews {

    /** The longest period one job covers. */
    static final Duration MAX_PERIOD = Duration.ofDays(366);

    static final int MAX_NOTE = 500;

    static final int JOBS_SHOWN = 20;

    static final String JOB_TARGET = "run_review_job";

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final RunReviewStore store;

    private final RunRules rules;

    private final RunReviewSettingsStore settings;

    private final PlatformModel platform;

    private final Conversations conversations;

    private final AgentDisplayNames agents;

    private final UserDisplayNames users;

    private final TriggerDirectory triggers;

    private final ObjectProvider<AuditRunEvents> events;

    private final AuditLog auditLog;

    private final Licensing licensing;

    private final TimeSource time;

    RunReviewsImpl(RunReviewStore store, RunRules rules, RunReviewSettingsStore settings, PlatformModel platform,
            Conversations conversations, AgentDisplayNames agents,
            UserDisplayNames users, TriggerDirectory triggers, ObjectProvider<AuditRunEvents> events,
            AuditLog auditLog, Licensing licensing, TimeSource time) {
        this.store = store;
        this.rules = rules;
        this.settings = settings;
        this.platform = platform;
        this.conversations = conversations;
        this.agents = agents;
        this.users = users;
        this.triggers = triggers;
        this.events = events;
        this.auditLog = auditLog;
        this.licensing = licensing;
        this.time = time;
    }

    @Override
    public RunFindingPage findings(CompanyAccess access, @Nullable RunFindingStatus status,
            @Nullable RunFindingSeverity severity, @Nullable UUID agentId, @Nullable String ruleId,
            @Nullable Integer limit, @Nullable String cursor) {
        licensing.require(Feature.RUN_REVIEW);
        PageRequest request = PageRequest.of(limit, cursor);
        Instant beforeAt = request.firstPage() ? null : request.instantKey(0, 2);
        UUID beforeId = request.firstPage() ? null : request.uuidKey(1, 2);
        Page<RunReviewStore.FindingRow> page = Page.of(
                store.findings(status != null ? status.name() : null, severity != null ? severity.name() : null,
                        agentId, ruleId, beforeAt, beforeId, request.fetchSize()),
                request, row -> List.of(row.detectedAt().toString(), row.id().toString()));
        return new RunFindingPage(dtos(access, page.items())).nextCursor(page.nextCursor());
    }

    @Override
    public RunFinding finding(CompanyAccess access, UUID findingId) {
        licensing.require(Feature.RUN_REVIEW);
        RunReviewStore.FindingRow row = store.finding(findingId, false).orElseThrow(RunReviewsImpl::notFound);
        return dtos(access, List.of(row)).getFirst()
            .evidenceEvents(events.getObject().shown(access.companyId(), access, row.evidenceEventIds()));
    }

    @Override
    public RunFinding setStatus(CompanyAccess access, UUID findingId, RunFindingStatusChange change) {
        licensing.require(Feature.RUN_REVIEW);
        UUID userId = CurrentActor.requireUser().id();
        String note = change.getNote() != null ? change.getNote().strip() : "";
        if (note.length() > MAX_NOTE) {
            throw ApiException.invalid("note must be at most " + MAX_NOTE + " characters", "note");
        }
        RunReviewStore.FindingRow row = store.finding(findingId, true).orElseThrow(RunReviewsImpl::notFound);
        String status = change.getStatus().name();
        String stored = note.isEmpty() ? null : note;
        if (!row.status().equals(status) || !Objects.equals(row.note(), stored)) {
            store.setStatus(row.id(), status, userId, time.now(), stored);
            // The note stays on the row, as a hold's reason does: free text is never in the chain.
            auditLog.record(AuditRecord
                .company(access.companyId(), AuditAction.RUN_FINDING_STATUS_CHANGED, CurrentActor.actor())
                .target(RunReviewEvaluator.TARGET, row.id())
                .detail("ruleId", row.ruleId())
                .detail("runId", row.runId().toString())
                .detail("conversationId", row.conversationId().toString())
                .detail("from", row.status())
                .detail("to", status)
                .build());
            row = store.finding(findingId, false).orElseThrow();
        }
        return dtos(access, List.of(row)).getFirst();
    }

    @Override
    public List<RunReviewRule> rules() {
        licensing.require(Feature.RUN_REVIEW);
        return rules.all().stream()
            .map(rule -> new RunReviewRule(rule.id(), rule.version(), rule.severity(), rule.title(),
                    rule.description(), thresholds(rule)))
            .toList();
    }

    @Override
    public List<RunReviewJob> jobs(UUID companyId) {
        licensing.require(Feature.RUN_REVIEW);
        List<RunReviewStore.JobRow> rows = store.latestJobs(companyId, JOBS_SHOWN);
        Map<UUID, String> names = users.displayNames(rows.stream()
            .map(RunReviewStore.JobRow::requestedBy)
            .filter(Objects::nonNull)
            .distinct()
            .toList());
        return rows.stream().map(row -> dto(row, names)).toList();
    }

    @Override
    public RunReviewJob startJob(UUID companyId, RunReviewJobRequest request) {
        licensing.require(Feature.RUN_REVIEW);
        UUID userId = CurrentActor.requireUser().id();
        RunRule rule = rules.find(request.getRuleId())
            .orElseThrow(() -> ApiException.invalid("ruleId is not one of the rules", "ruleId"));
        Instant now = time.now();
        Instant from = request.getFrom().toInstant();
        Instant to = request.getTo().toInstant();
        if (!from.isBefore(to)) {
            throw ApiException.invalid("from must be before to", "from", "to");
        }
        if (to.isAfter(now)) {
            throw ApiException.invalid("The period must have ended: to is not in the future", "to");
        }
        if (Duration.between(from, to).compareTo(MAX_PERIOD) > 0) {
            throw ApiException.invalid("The period is at most " + MAX_PERIOD.toDays() + " days", "from", "to");
        }
        if (store.activeJob(companyId).isPresent()) {
            throw active();
        }
        RunReviewStore.JobRow job = new RunReviewStore.JobRow(Ids.newId(), companyId, rule.id(), rule.version(),
                from, to, "QUEUED", 0, 0, 0, 0, userId, now, null, null);
        try {
            store.insertJob(job);
        }
        catch (DuplicateKeyException ex) {
            // Another admin started one at the same moment (run_review_job_active_uq).
            throw active();
        }
        auditLog.record(AuditRecord.company(companyId, AuditAction.RUN_REVIEW_JOB_STARTED, CurrentActor.actor())
            .target(JOB_TARGET, job.id())
            .detail("ruleId", rule.id())
            .detail("ruleVersion", rule.version())
            .detail("from", from.toString())
            .detail("to", to.toString())
            .build());
        return dto(job, users.displayNames(List.of(userId)));
    }

    @Override
    public RunReviewJob cancelJob(UUID companyId, UUID jobId) {
        licensing.require(Feature.RUN_REVIEW);
        RunReviewStore.JobRow job = store.job(jobId, true)
            .orElseThrow(() -> ApiException.notFound("Job not found"));
        if (store.finish(job.id(), "CANCELLED", time.now(), null)) {
            auditLog.record(AuditRecord.company(companyId, AuditAction.RUN_REVIEW_JOB_CANCELLED, CurrentActor.actor())
                .target(JOB_TARGET, job.id())
                .detail("ruleId", job.ruleId())
                .detail("runsChecked", job.runsChecked())
                .build());
            job = store.job(jobId, false).orElseThrow();
        }
        RunReviewStore.JobRow answered = job;
        return dto(answered, users.displayNames(answered.requestedBy() != null ? List.of(answered.requestedBy())
                : List.of()));
    }

    @Override
    public RunReviewStatus status(UUID companyId) {
        licensing.require(Feature.RUN_REVIEW);
        return store.review(companyId)
            .map(review -> new RunReviewStatus(review.runsSkipped())
                .reviewedAt(review.reviewedAt().atOffset(ZoneOffset.UTC)))
            .orElseGet(() -> new RunReviewStatus(0L));
    }

    @Override
    public RunReviewSettings settings(UUID companyId) {
        licensing.require(Feature.RUN_REVIEW);
        RunReviewSettingsStore.SettingsRow row = settings.of(companyId);
        RunReviewSettingsStore.Checks checks = row.checks();
        RunReviewSettings answer = new RunReviewSettings(
                new RunReviewBeforeCall(new ArrayList<>(checks.rules()), checks.everyCall())
                    .model(checks.beforeModel())
                    .secondModel(checks.secondModel()),
                new RunReviewAfterCall().model(checks.afterModel()), new ArrayList<>(checks.models().stream()
                    .filter(model -> !platform.allows(companyId, model))
                    .toList()));
        RunReviewSettingsStore.Failure failure = row.failure();
        if (failure != null) {
            answer.lastFailure(new RunReviewCheckFailure(failure.at().atOffset(ZoneOffset.UTC), failure.model(),
                    failure.code(), failure.detail()));
        }
        return answer;
    }

    @Override
    public RunReviewSettings choose(UUID companyId, RunReviewSettingsRequest request) {
        licensing.require(Feature.RUN_REVIEW);
        RunReviewBeforeCall beforeCall = request.getBefore();
        RunReviewSettingsStore.Checks checks = new RunReviewSettingsStore.Checks(beforeCall.getRules(),
                Texts.stripToNull(beforeCall.getModel()), beforeCall.getEveryCall(),
                Texts.stripToNull(beforeCall.getSecondModel()), Texts.stripToNull(request.getAfter().getModel()));
        if (checks.beforeModel() != null && !checks.everyCall() && checks.rules().isEmpty()) {
            throw ApiException.invalid("No rule is chosen, so the model before a call would never be asked: choose a "
                    + "rule, or let it look at every call", "before.rules", "before.everyCall");
        }
        if (checks.secondModel() != null
                && (checks.beforeModel() == null || checks.secondModel().equals(checks.beforeModel()))) {
            throw ApiException.invalid("The second model looks again at what the first one says of a call: choose a "
                    + "first model, and another one here", "before.model", "before.secondModel");
        }
        RunReviewSettingsStore.Checks before = settings.of(companyId).checks();
        for (String model : checks.models()) {
            // One the key no longer allows does not keep an admin from changing the rest; it is not asked.
            if (!platform.allows(companyId, model) && !before.models().contains(model)) {
                throw ApiException.badRequest(ProblemCode.MODEL_NOT_ALLOWED, "The company's own key does not allow "
                        + model + ": choose one of its models, or widen them under Model access");
            }
        }
        if (!checks.equals(before)) {
            settings.put(companyId, checks, time.now(), CurrentActor.requireUser().id());
            auditLog.record(AuditRecord
                .company(companyId, AuditAction.RUN_REVIEW_SETTINGS_CHANGED, CurrentActor.actor())
                .target("run_review_settings", companyId)
                .detail("from", before.details())
                .detail("to", checks.details())
                .build());
        }
        return settings(companyId);
    }

    /** The findings as the API shows them to the caller: with the names it may see. */
    private List<RunFinding> dtos(CompanyAccess access, List<RunReviewStore.FindingRow> rows) {
        UUID companyId = access.companyId();
        UUID userId = CurrentActor.requireUser().id();
        Map<UUID, String> agentNames = agents.names(rows.stream().map(RunReviewStore.FindingRow::agentId)
            .distinct().toList());
        Map<UUID, String> triggerNames = triggers.names(companyId, rows.stream()
            .map(RunReviewStore.FindingRow::triggerId).filter(Objects::nonNull).distinct().toList());
        Map<UUID, String> userNames = users.displayNames(rows.stream().map(RunReviewStore.FindingRow::statusBy)
            .filter(Objects::nonNull).distinct().toList());
        Map<UUID, Optional<String>> keys = new HashMap<>();
        return rows.stream().map(row -> {
            // Decision 8: the key, and with it the link, only for a caller who may open the conversation.
            Optional<String> key = keys.computeIfAbsent(row.conversationId(),
                    id -> conversations.find(companyId, id)
                        .filter(conversation -> conversations.maySee(access, userId, conversation))
                        .map(ConversationInfo::key));
            return new RunFinding(row.id(), row.ruleId(), row.ruleVersion(),
                    rules.find(row.ruleId()).map(RunRule::title).orElse(row.ruleId()),
                    RunFindingSeverity.fromValue(row.severity()), row.runId(), row.conversationId(), row.agentId(),
                    row.runEndedAt().atOffset(ZoneOffset.UTC), row.detectedAt().atOffset(ZoneOffset.UTC),
                    facts(row), row.evidenceEventIds(), RunFindingStatus.fromValue(row.status()))
                .conversationKey(key.orElse(null))
                .agentName(agentNames.get(row.agentId()))
                .triggerId(row.triggerId())
                .triggerName(row.triggerId() != null ? triggerNames.get(row.triggerId()) : null)
                .jobId(row.jobId())
                .statusBy(row.statusBy())
                .statusByName(row.statusBy() != null ? userNames.get(row.statusBy()) : null)
                .statusAt(ts(row.statusAt()))
                .note(row.note());
        }).toList();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> facts(RunReviewStore.FindingRow row) {
        return JSON.readValue(row.factsJson(), LinkedHashMap.class);
    }

    private static Map<String, java.math.BigDecimal> thresholds(RunRule rule) {
        Map<String, java.math.BigDecimal> thresholds = new java.util.TreeMap<>();
        rule.thresholds().forEach((name, value) -> thresholds.put(name, new java.math.BigDecimal(value.toString())));
        return thresholds;
    }

    private static RunReviewJob dto(RunReviewStore.JobRow row, Map<UUID, String> names) {
        return new RunReviewJob(row.id(), row.ruleId(), row.ruleVersion(), row.from().atOffset(ZoneOffset.UTC),
                row.to().atOffset(ZoneOffset.UTC), RunReviewJob.StatusEnum.fromValue(row.status()),
                row.runsChecked(), row.findingsRaised(), row.runsFailed(), row.requestedAt().atOffset(ZoneOffset.UTC))
            .requestedBy(row.requestedBy())
            .requestedByName(row.requestedBy() != null ? names.get(row.requestedBy()) : null)
            .finishedAt(ts(row.finishedAt()))
            .failure(row.failure());
    }

    private static ApiException notFound() {
        return ApiException.notFound("Finding not found");
    }

    private static ApiException active() {
        return ApiException.conflict(ProblemCode.RUN_REVIEW_JOB_ACTIVE,
                "A rule is already running over the company's past runs: wait until it is done");
    }
}
