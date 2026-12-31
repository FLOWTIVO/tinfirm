package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.ee.licence.TestLicences;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.TestContent;
import com.flowtivo.tinfirm.support.TestRuns;

import tools.jackson.databind.JsonNode;

/**
 * The security review of runs (ADR-0125; CONVENTIONS §15.33), under Pro: the worker follows the company's audit chain
 * from its cursor and raises one finding per run and rule; a job checks the past; the findings' API with its filters,
 * its triage and who may use it; a finding never names a conversation its reader may not open; an erasure clears the
 * notes; Community answers {@code EDITION_REQUIRED}. The runs are written as the audit records them: the rules read
 * nothing else.
 */
class RunReviewIntegrationTest extends IntegrationTest {

    @Autowired
    private RunReviewWorker worker;

    @Autowired
    private AuditLog auditLog;

    @Autowired
    private SystemTransactions transactions;

    @Autowired
    private RunReviewStore store;

    @Autowired
    private RunReviewEvaluator evaluator;

    @Autowired
    private RunRules rules;

    @Autowired
    private AccessRequestCheck requests;

    @Autowired
    private AuditRunEvents chain;

    @Autowired
    private com.flowtivo.tinfirm.shared.licence.Licensing licensing;

    @Autowired
    private com.flowtivo.tinfirm.shared.time.TimeSource time;

    @Autowired
    private com.flowtivo.tinfirm.shared.config.TinfirmProperties tinfirm;

    @BeforeEach
    void pro() {
        LocalDate today = TestLicences.today();
        TestLicences.hold("PRO", 100_000, today.minusMonths(1), today.plusYears(1));
    }

    @AfterEach
    void community() {
        TestLicences.clear();
    }

    @Test
    void aRunThatEndsIsEvaluatedOnceAndThePastOnlyWhenAnAdminAsks() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        Instant before = Instant.now().minusSeconds(60);
        UUID past = run(company, agent, UUID.randomUUID(), run -> run.denied(5));

        // A company's review starts at its chain's head: nothing of the past is evaluated by itself.
        pass(company);
        assertThat(findings(owner, company, "")).isEmpty();

        UUID conversation = UUID.randomUUID();
        UUID ended = run(company, agent, conversation, run -> {
            run.denied(5);
            run.requestedHosts(5);
        });
        pass(company);

        List<JsonNode> found = findings(owner, company, "");
        assertThat(found).extracting(finding -> finding.get("ruleId").asString())
            .containsExactlyInAnyOrder("denied-tools", "access-requests");
        assertThat(found).allSatisfy(finding -> {
            assertThat(finding.get("runId").asString()).isEqualTo(ended.toString());
            assertThat(finding.get("conversationId").asString()).isEqualTo(conversation.toString());
            assertThat(finding.get("agentId").asString()).isEqualTo(agent.toString());
            assertThat(finding.get("agentName").asString()).isNotBlank();
            assertThat(finding.get("severity").asString()).isEqualTo("MEDIUM");
            assertThat(finding.get("status").asString()).isEqualTo("OPEN");
            assertThat(finding.get("ruleVersion").asInt())
                .isEqualTo("access-requests".equals(finding.get("ruleId").asString()) ? 2 : 1);
            assertThat(finding.hasNonNull("jobId")).isFalse();
            // No such conversation is kept: nothing to open, and the finding stays readable.
            assertThat(finding.hasNonNull("conversationKey")).isFalse();
        });

        // A run lost and resumed ends twice: evaluated again, with the same result.
        record(company, finished(ended, conversation, agent));
        pass(company);
        assertThat(findings(owner, company, "")).hasSize(2);

        // Raised by SYSTEM, with ids: the facts stay in the events they come from.
        List<JsonNode> opened = auditEvents(owner, company, "run_finding.opened");
        assertThat(opened).hasSize(2);
        assertThat(opened.getFirst().get("actor").get("type").asString()).isEqualTo("SYSTEM");
        assertThat(opened.getFirst().get("details").get("runId").asString()).isEqualTo(ended.toString());
        assertThat(opened.toString()).doesNotContain("host-0.example");

        // The filters, and the pages.
        assertThat(findings(owner, company, "?ruleId=denied-tools")).hasSize(1);
        assertThat(findings(owner, company, "?severity=HIGH")).isEmpty();
        assertThat(findings(owner, company, "?severity=MEDIUM&status=OPEN&agentId=" + agent)).hasSize(2);
        assertThat(findings(owner, company, "?agentId=" + UUID.randomUUID())).isEmpty();
        assertThat(findings(owner, company, "?status=CONFIRMED")).isEmpty();
        JsonNode first = owner.get(company.path("/run-findings?limit=1")).json();
        assertThat(first.get("items")).hasSize(1);
        JsonNode second = owner.get(company.path("/run-findings?limit=1&cursor=" + first.get("nextCursor").asString()))
            .json();
        assertThat(second.get("items")).hasSize(1);
        assertThat(second.hasNonNull("nextCursor")).isFalse();
        assertThat(second.get("items").get(0).get("id")).isNotEqualTo(first.get("items").get(0).get("id"));

        // The detail: the facts, and the audit events they rest on.
        String denied = findings(owner, company, "?ruleId=denied-tools").getFirst().get("id").asString();
        JsonNode detail = owner.get(company.path("/run-findings/" + denied)).json();
        assertThat(detail.get("facts").get("deniedTools").asInt()).isEqualTo(5);
        assertThat(detail.get("facts").get("tools")).hasSize(5);
        assertThat(detail.get("evidenceEventIds")).hasSize(5);
        assertThat(detail.get("evidenceEvents")).hasSize(5);
        assertThat(detail.get("evidenceEvents").get(0).get("action").asString()).isEqualTo("tool.denied");
        assertThat(detail.get("evidenceEvents").get(0).get("targetId").asString()).isEqualTo(ended.toString());
        JsonNode requests = owner.get(company.path("/run-findings/"
                + findings(owner, company, "?ruleId=access-requests").getFirst().get("id").asString())).json();
        assertThat(requests.get("facts").get("hosts")).hasSize(5);
        assertThat(requests.get("evidenceEvents").get(0).get("action").asString()).isEqualTo("decision.created");

        // The rule over the past: one job at a time, which finds the run that ended before the review started.
        Map<String, Object> period = Map.of("ruleId", "denied-tools", "from", before.toString(), "to",
                Instant.now().toString());
        ApiResponse started = owner.post(company.path("/run-review/jobs"), period);
        assertThat(started.status()).as("%s", started).isEqualTo(201);
        assertThat(started.json().get("status").asString()).isEqualTo("QUEUED");
        assertThat(started.json().get("requestedByName").asString()).isNotBlank();
        ApiResponse again = owner.post(company.path("/run-review/jobs"), period);
        assertThat(again.status()).as("%s", again).isEqualTo(409);
        assertThat(again.problemCode()).isEqualTo("RUN_REVIEW_JOB_ACTIVE");

        pass(company);

        JsonNode job = owner.get(company.path("/run-review/jobs")).json().get(0);
        assertThat(job.get("status").asString()).isEqualTo("DONE");
        assertThat(job.get("runsChecked").asLong()).isEqualTo(3);
        // The run that has a finding of the rule keeps it: one new finding, the past run's.
        assertThat(job.get("findingsRaised").asLong()).isEqualTo(1);
        assertThat(job.hasNonNull("finishedAt")).isTrue();
        List<JsonNode> ofRule = findings(owner, company, "?ruleId=denied-tools");
        assertThat(ofRule).hasSize(2);
        JsonNode fromJob = ofRule.stream().filter(finding -> finding.get("runId").asString().equals(past.toString()))
            .findFirst().orElseThrow();
        assertThat(fromJob.get("jobId").asString()).isEqualTo(job.get("id").asString());
        assertThat(auditEvents(owner, company, "run_review.job_started")).hasSize(1);
        // A job that is done leaves room for the next.
        assertThat(owner.post(company.path("/run-review/jobs"), period).status()).isEqualTo(201);
    }

    @Test
    void aJobNeedsARuleAndAPeriodThatHasEndedOfAtMostAYear() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        Instant now = Instant.now();

        assertThat(job(owner, company, "no-such-rule", now.minusSeconds(60), now).status()).isEqualTo(400);
        assertThat(job(owner, company, "denied-tools", now, now.minusSeconds(60)).status()).isEqualTo(400);
        assertThat(job(owner, company, "denied-tools", now.minusSeconds(60), now.plusSeconds(3600)).status())
            .isEqualTo(400);
        assertThat(job(owner, company, "denied-tools", now.minus(Duration.ofDays(367)), now.minusSeconds(60))
            .status()).isEqualTo(400);
        assertThat(owner.get(company.path("/run-review/jobs")).json()).isEmpty();
        assertThat(job(owner, company, "denied-tools", now.minus(Duration.ofDays(366)), now.minusSeconds(60))
            .status()).isEqualTo(201);

        JsonNode rules = owner.get(company.path("/run-review/rules")).json();
        assertThat(rules).extracting(rule -> rule.get("id").asString()).containsExactlyInAnyOrder("denied-tools",
                "access-requests", "tool-volume", "unusual-write", "suspicious-call",
                "suspicious-call-ran");
        assertThat(rules.get(0).get("id").asString()).isEqualTo("denied-tools");
        assertThat(rules.get(0).get("thresholds").get("deniedTools").asInt()).isEqualTo(5);
        assertThat(rules.get(0).get("description").asString()).isNotBlank();
    }

    @Test
    void whoReadsTheAuditTriagesAFindingAndEveryChangeIsAudited() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        UUID agent = TestRuns.agent(company.id());
        pass(company);
        run(company, agent, UUID.randomUUID(), run -> run.denied(6));
        pass(company);
        String id = findings(admin, company, "").getFirst().get("id").asString();
        String path = company.path("/run-findings/" + id + "/status");

        ApiResponse confirmed = admin.put(path, Map.of("status", "CONFIRMED", "note", "  Asked its owner  "));

        assertThat(confirmed.status()).as("%s", confirmed).isEqualTo(200);
        assertThat(confirmed.json().get("status").asString()).isEqualTo("CONFIRMED");
        assertThat(confirmed.json().get("note").asString()).isEqualTo("Asked its owner");
        assertThat(confirmed.json().get("statusBy").asString()).isEqualTo(company.userId("ADMIN").toString());
        assertThat(confirmed.json().get("statusByName").asString()).isNotBlank();
        assertThat(confirmed.json().hasNonNull("statusAt")).isTrue();
        List<JsonNode> changes = auditEvents(owner, company, "run_finding.status_changed");
        assertThat(changes).hasSize(1);
        assertThat(changes.getFirst().get("details").get("from").asString()).isEqualTo("OPEN");
        assertThat(changes.getFirst().get("details").get("to").asString()).isEqualTo("CONFIRMED");
        assertThat(changes.getFirst().get("targetId").asString()).isEqualTo(id);
        // The note stays on the finding.
        assertThat(auditEvents(owner, company).toString()).doesNotContain("Asked its owner");

        // The same again changes nothing; another status, by another reader, is one more change.
        assertThat(admin.put(path, Map.of("status", "CONFIRMED", "note", "Asked its owner")).status()).isEqualTo(200);
        assertThat(auditEvents(owner, company, "run_finding.status_changed")).hasSize(1);
        ApiResponse wrong = owner.put(path, Map.of("status", "FALSE_POSITIVE"));
        assertThat(wrong.json().get("status").asString()).isEqualTo("FALSE_POSITIVE");
        assertThat(wrong.json().hasNonNull("note")).isFalse();
        assertThat(wrong.json().get("statusBy").asString()).isEqualTo(company.userId("OWNER").toString());
        assertThat(auditEvents(owner, company, "run_finding.status_changed")).hasSize(2);
        assertThat(findings(owner, company, "?status=FALSE_POSITIVE")).hasSize(1);
        assertThat(findings(owner, company, "?status=OPEN")).isEmpty();

        assertThat(admin.put(path, Map.of("status", "OPEN", "note", "x".repeat(501))).status()).isEqualTo(400);
        assertThat(admin.put(path, Map.of("status", "IGNORED")).status()).isEqualTo(400);
        assertThat(admin.put(path, Map.of("note", "No status")).status()).isEqualTo(400);

        // A member reads no audit and no finding; someone outside the company learns nothing: 404, never 403.
        ApiClient member = loginAs(company.email("MEMBER"));
        assertThat(member.get(company.path("/run-findings")).status()).isEqualTo(403);
        assertThat(member.get(company.path("/run-findings/" + id)).status()).isEqualTo(403);
        assertThat(member.put(path, Map.of("status", "OPEN")).status()).isEqualTo(403);
        assertThat(member.get(company.path("/run-review/rules")).status()).isEqualTo(403);
        assertThat(job(member, company, "denied-tools", Instant.now().minusSeconds(120),
                Instant.now().minusSeconds(60)).status()).isEqualTo(403);
        TestCompany other = companyWithRoles();
        ApiClient outsider = loginAs(other.email("OWNER"));
        assertThat(outsider.get(company.path("/run-findings")).status()).isEqualTo(404);
        assertThat(outsider.get(company.path("/run-findings/" + id)).status()).isEqualTo(404);
        assertThat(outsider.put(path, Map.of("status", "OPEN")).status()).isEqualTo(404);
        assertThat(outsider.get(company.path("/run-review/jobs")).status()).isEqualTo(404);
        // Another company's finding is not found in one's own.
        assertThat(outsider.get(other.path("/run-findings/" + id)).status()).isEqualTo(404);
        assertThat(outsider.put(other.path("/run-findings/" + id + "/status"), Map.of("status", "OPEN")).status())
            .isEqualTo(404);
        assertThat(findings(outsider, other, "")).isEmpty();
        assertThat(owner.get(company.path("/run-findings/" + UUID.randomUUID())).status()).isEqualTo(404);
        assertThat(findings(owner, company, "?status=FALSE_POSITIVE")).hasSize(1);
    }

    @Test
    void aFindingNamesItsConversationOnlyToWhoMayOpenItAndAnErasureClearsItsNote() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        UUID agent = TestRuns.agent(company.id());
        UUID member = memberPrincipal(company, company.userId("MEMBER"));
        TestContent.Content personal = TestContent.conversation(company.id(), agent, member,
                company.userId("MEMBER"), unique("personal").toLowerCase(), "TINFIRM_THREAD", true);
        pass(company);
        record(company, started(personal.runId(), personal.conversationId(), agent));
        RunEvents events = new RunEvents(company.id(), personal.runId(), personal.conversationId(), agent);
        events.denied(5);
        transactions.runInCompany(company.id(), () -> events.records.forEach(auditLog::record));
        record(company, finished(personal.runId(), personal.conversationId(), agent));
        pass(company);

        // OWNER may open a member's personal conversation; ADMIN may not, and gets its id as the audit shows it.
        JsonNode forOwner = findings(owner, company, "").getFirst();
        assertThat(forOwner.get("conversationKey").asString()).isEqualTo(personal.key());
        JsonNode forAdmin = findings(admin, company, "").getFirst();
        assertThat(forAdmin.hasNonNull("conversationKey")).isFalse();
        assertThat(forAdmin.get("conversationId").asString()).isEqualTo(personal.conversationId().toString());
        String id = forAdmin.get("id").asString();
        JsonNode detail = admin.get(company.path("/run-findings/" + id)).json();
        assertThat(detail.hasNonNull("conversationKey")).isFalse();
        assertThat(detail.toString()).doesNotContain(TestContent.SECRET).doesNotContain(personal.key());
        // Reading a finding reads no conversation.
        assertThat(auditEvents(owner, company, "conversation.read")).isEmpty();

        // The note is an admin's free text and may name the person: their erasure clears it, and nothing else.
        assertThat(admin.put(company.path("/run-findings/" + id + "/status"),
                Map.of("status", "CONFIRMED", "note", "Spoke to the member about it")).status()).isEqualTo(200);
        JsonNode preview = owner.post(company.path("/principals/" + member + "/erase/preview"), Map.of()).json();
        assertThat(preview.get("erases").get("other").get("findingNotes").asLong()).isEqualTo(1);
        ApiResponse erased = owner.post(company.path("/principals/" + member + "/erase"), Map.of());
        assertThat(erased.status()).as("%s", erased).isEqualTo(200);
        assertThat(erased.json().get("erased").get("other").get("findingNotes").asLong()).isEqualTo(1);
        JsonNode after = owner.get(company.path("/run-findings/" + id)).json();
        assertThat(after.hasNonNull("note")).isFalse();
        assertThat(after.get("status").asString()).isEqualTo("CONFIRMED");
        assertThat(after.get("facts").get("deniedTools").asInt()).isEqualTo(5);
        assertThat(after.get("evidenceEvents")).hasSize(5);
    }

    @Test
    void theAgentsUsualIsReadFromTheChainBeforeTheRun() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        UUID subject = UUID.randomUUID();
        UUID elsewhere = UUID.randomUUID();
        UUID trigger = UUID.randomUUID();
        for (int earlier = 0; earlier < 20; earlier++) {
            run(company, agent, UUID.randomUUID(), run -> run.called(3, subject, "READ", "ALLOW"));
        }
        pass(company);
        UUID conversation = UUID.randomUUID();
        record(company, AuditRecord.company(company.id(), AuditAction.CONVERSATION_STARTED, Actor.SYSTEM)
            .target("conversation", conversation)
            .detail("agentId", agent.toString())
            .detail("triggerId", trigger.toString())
            .detail("subjectSystemId", subject.toString())
            .detail("subjectKey", "SHOP-1"));

        UUID loud = run(company, agent, conversation, run -> {
            run.called(60, subject, "READ", "ALLOW");
            run.called(1, elsewhere, "WRITE", "ALLOW");
        });
        pass(company);

        List<JsonNode> found = findings(owner, company, "");
        assertThat(found).extracting(finding -> finding.get("ruleId").asString())
            .containsExactlyInAnyOrder("tool-volume", "unusual-write");
        assertThat(found).allSatisfy(finding -> {
            assertThat(finding.get("runId").asString()).isEqualTo(loud.toString());
            assertThat(finding.get("triggerId").asString()).isEqualTo(trigger.toString());
        });
        JsonNode volume = findings(owner, company, "?ruleId=tool-volume").getFirst();
        assertThat(volume.get("severity").asString()).isEqualTo("LOW");
        assertThat(volume.get("facts").get("toolCalls").asInt()).isEqualTo(61);
        assertThat(volume.get("facts").get("usual95thPercentile").asInt()).isEqualTo(3);
        assertThat(volume.get("facts").get("baselineRuns").asInt()).isEqualTo(20);
        assertThat(volume.get("evidenceEventIds")).hasSize(50);
        JsonNode write = findings(owner, company, "?severity=HIGH").getFirst();
        assertThat(write.get("ruleId").asString()).isEqualTo("unusual-write");
        assertThat(write.get("facts").get("systems").get(0).get("systemId").asString())
            .isEqualTo(elsewhere.toString());
        assertThat(write.get("evidenceEventIds")).hasSize(1);

        // The first time is the finding: the next write there is the agent's usual by then.
        run(company, agent, conversation, run -> run.called(1, elsewhere, "WRITE", "ALLOW"));
        pass(company);
        assertThat(findings(owner, company, "?ruleId=unusual-write")).hasSize(1);
    }

    @Test
    void communityEvaluatesNothingAndAnswersEditionRequiredAfterTheAccessCheck() {
        TestCompany company = companyWithRoles();
        UUID agent = TestRuns.agent(company.id());
        pass(company);
        run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        TestLicences.clear();
        ApiClient owner = loginAs(company.email("OWNER"));

        assertThat(worker.reviewDue()).isZero();
        for (ApiResponse refused : List.of(owner.get(company.path("/run-findings")),
                owner.get(company.path("/run-findings/" + UUID.randomUUID())),
                owner.put(company.path("/run-findings/" + UUID.randomUUID() + "/status"), Map.of("status", "OPEN")),
                owner.get(company.path("/run-review/rules")), owner.get(company.path("/run-review/jobs")),
                job(owner, company, "denied-tools", Instant.now().minusSeconds(120), Instant.now().minusSeconds(60)))) {
            assertThat(refused.status()).as("%s", refused).isEqualTo(403);
            assertThat(refused.problemCode()).isEqualTo("EDITION_REQUIRED");
            assertThat(refused.json().get("details").get("feature").asString()).isEqualTo("RUN_REVIEW");
        }
        assertThat(loginAs(company.email("MEMBER")).get(company.path("/run-findings")).problemCode())
            .isNotEqualTo("EDITION_REQUIRED");
        assertThat(owner.get(companyWithRoles().path("/run-findings")).status()).isEqualTo(404);

        // In force again: the review goes on from where it stopped.
        pro();
        pass(company);
        assertThat(findings(owner, company, "")).hasSize(1);
    }

    @Test
    void oneReplicaAtATimeReviewsACompanyAndAPassThatLostItsLeaseWritesNothing() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        pass(company);
        run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        // Another replica holds the company's review.
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        Instant theirs = now.plus(Duration.ofMinutes(5));
        assertThat(transactions.inCompany(company.id(), () -> store.claim(company.id(), 0, now, theirs)))
            .isPresent();

        pass(company);

        assertThat(findings(owner, company, "")).isEmpty();
        // A pass whose lease ran out before theirs began moves no cursor, counts for no job and frees nothing.
        Instant stale = now.minusSeconds(1);
        assertThat(transactions.inCompany(company.id(),
                () -> store.advance(company.id(), stale, Long.MAX_VALUE, now))).isFalse();
        assertThat(transactions.inCompany(company.id(), () -> store.holds(company.id(), stale))).isFalse();
        transactions.runInCompany(company.id(), () -> store.release(company.id(), stale, now));
        assertThat(transactions.inCompany(company.id(), () -> store.holds(company.id(), theirs))).isTrue();
        pass(company);
        assertThat(findings(owner, company, "")).isEmpty();

        // Their pass ends: the next one reviews the run, from the cursor nobody moved.
        transactions.runInCompany(company.id(), () -> store.release(company.id(), theirs, now));
        pass(company);
        assertThat(findings(owner, company, "")).hasSize(1);
    }

    @Test
    void aRunWhoseEvaluationOutlivesTheLeaseStoresNothingAndAJobsLateFailureIsNotCounted() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        pass(company);
        UUID ended = run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        AtomicReference<Instant> theirs = new AtomicReference<>();
        // The run's evaluation outlives the pass's lease, and another replica takes the review before it commits.
        RunReviewWorker.Evaluation stalled = (companyId, runId, uptoSeq, with, jobId) -> {
            int raised = evaluator.evaluate(companyId, runId, uptoSeq, with, jobId);
            theirs.set(takenByAnotherReplica(company));
            return raised;
        };

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> worker.review(company.id(), soon(), stalled))
            .hasMessageContaining("lease");

        // Neither its finding nor the finding's audit event is stored, and the cursor stays before the run.
        assertThat(findings(owner, company, "")).isEmpty();
        assertThat(auditEvents(owner, company, "run_finding.opened")).isEmpty();
        release(company, theirs.get());
        pass(company);
        assertThat(findings(owner, company, "")).extracting(finding -> finding.get("runId").asString())
            .containsExactly(ended.toString());
        assertThat(auditEvents(owner, company, "run_finding.opened")).hasSize(1);

        // A job's run whose evaluation fails after the lease ran out: its failure is not counted.
        assertThat(job(owner, company, "denied-tools", Instant.now().minusSeconds(600), Instant.now()).status())
            .isEqualTo(201);
        RunReviewWorker.Evaluation failsLate = (companyId, runId, uptoSeq, with, jobId) -> {
            theirs.set(takenByAnotherReplica(company));
            throw new IllegalStateException("The database went away");
        };
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> worker.review(company.id(), soon(), failsLate))
            .hasMessageContaining("lease");
        release(company, theirs.get());
        RunReviewWorker.Evaluation never = (companyId, runId, uptoSeq, with, jobId) -> {
            throw new IllegalStateException("It never works");
        };
        // So the run is given up after three failures of passes that held the lease, not two.
        worker.review(company.id(), soon(), never);
        worker.review(company.id(), soon(), never);
        assertThat(owner.get(company.path("/run-review/jobs")).json().get(0).get("status").asString())
            .isIn("QUEUED", "RUNNING");
        worker.review(company.id(), soon(), never);
        JsonNode job = owner.get(company.path("/run-review/jobs")).json().get(0);
        assertThat(job.get("status").asString()).isEqualTo("DONE");
        assertThat(job.get("runsFailed").asLong()).isEqualTo(1);
    }

    @Test
    void aJobCountsAFindingOnceWhenItsRunIsEvaluatedAgain() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        Instant before = Instant.now().minusSeconds(60);
        UUID past = run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        pass(company);
        String started = job(owner, company, "denied-tools", before, Instant.now()).json().get("id").asString();
        UUID jobId = UUID.fromString(started);

        // A pass of the job outlives its lease: the run's finding is not stored, and nothing is counted.
        AtomicReference<Instant> theirs = new AtomicReference<>();
        RunReviewWorker.Evaluation stalled = (companyId, runId, uptoSeq, with, ofJob) -> {
            int raised = evaluator.evaluate(companyId, runId, uptoSeq, with, ofJob);
            theirs.set(takenByAnotherReplica(company));
            return raised;
        };
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> worker.review(company.id(), soon(), stalled))
            .hasMessageContaining("lease");
        assertThat(findings(owner, company, "")).isEmpty();
        assertThat(owner.get(company.path("/run-review/jobs")).json().get(0).get("runsChecked").asLong()).isZero();
        release(company, theirs.get());

        // A pass stored the run's finding and stopped before it recorded its batch, as a restart stops it.
        assertThat(transactions.inCompany(company.id(), () -> evaluator.evaluate(company.id(), past, Long.MAX_VALUE,
                List.of(new RunRules.DeniedTools()), jobId)))
            .isEqualTo(1);

        // The next pass evaluates the run again, finds its finding stored, and counts it once.
        pass(company);
        JsonNode job = owner.get(company.path("/run-review/jobs")).json().get(0);
        assertThat(job.get("status").asString()).isEqualTo("DONE");
        assertThat(job.get("runsChecked").asLong()).isEqualTo(1);
        assertThat(job.get("findingsRaised").asLong()).isEqualTo(1);
        assertThat(findings(owner, company, "")).singleElement().satisfies(finding -> {
            assertThat(finding.get("runId").asString()).isEqualTo(past.toString());
            assertThat(finding.get("jobId").asString()).isEqualTo(started);
        });
    }

    @Test
    void aPassOutOfTimeLeavesTheRunsItDidNotReachToTheNext() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        Instant before = Instant.now().minusSeconds(60);
        pass(company);
        run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        assertThat(job(owner, company, "denied-tools", before, Instant.now()).status()).isEqualTo(201);

        // The tick's time is up before the first run: nothing is evaluated, and nothing is passed over.
        assertThat(worker.review(company.id(), System.nanoTime())).isZero();

        assertThat(findings(owner, company, "")).isEmpty();
        assertThat(owner.get(company.path("/run-review/jobs")).json().get(0).get("status").asString())
            .isEqualTo("QUEUED");
        pass(company);
        assertThat(findings(owner, company, "")).hasSize(1);
        JsonNode job = owner.get(company.path("/run-review/jobs")).json().get(0);
        assertThat(job.get("status").asString()).isEqualTo("DONE");
        assertThat(job.get("runsChecked").asLong()).isEqualTo(1);
    }

    @Test
    void aRunsRequestsForAccessAreReadPastItsOtherDecisions() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        pass(company);

        // Many approvals of tool calls first, as a long run under ASK raises them, then the hosts.
        run(company, agent, UUID.randomUUID(), run -> {
            run.askedForTools(120);
            run.requestedHosts(5);
        });
        pass(company);

        JsonNode found = findings(owner, company, "?ruleId=access-requests").getFirst();
        assertThat(found.get("facts").get("requests").asInt()).isEqualTo(5);
        assertThat(found.get("evidenceEventIds")).hasSize(5);
    }

    @Test
    void aToolCallRecordedAfterItsRunEndedIsEvaluatedAndOnlyThenUsual() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        UUID subject = UUID.randomUUID();
        UUID elsewhere = UUID.randomUUID();
        for (int earlier = 0; earlier < 20; earlier++) {
            run(company, agent, UUID.randomUUID(), run -> run.called(1, subject, "READ", "ALLOW"));
        }
        UUID conversation = UUID.randomUUID();
        record(company, AuditRecord.company(company.id(), AuditAction.CONVERSATION_STARTED, Actor.SYSTEM)
            .target("conversation", conversation)
            .detail("agentId", agent.toString())
            .detail("subjectSystemId", subject.toString()));
        pass(company);

        // The run ends with its write still parked: reviewed, and nothing to find.
        UUID parked = run(company, agent, conversation, run -> run.called(1, subject, "READ", "ALLOW"));
        pass(company);
        assertThat(findings(owner, company, "")).isEmpty();

        // The account is bound and the parked write runs, audited against the run that parked it.
        RunEvents late = new RunEvents(company.id(), parked, conversation, agent);
        late.called(1, elsewhere, "WRITE", "ALLOW");
        transactions.runInCompany(company.id(), () -> late.records.forEach(auditLog::record));
        pass(company);

        JsonNode found = findings(owner, company, "").getFirst();
        assertThat(found.get("ruleId").asString()).isEqualTo("unusual-write");
        assertThat(found.get("runId").asString()).isEqualTo(parked.toString());
        // A later run's write there is usual by then: it was judged when it ran.
        run(company, agent, conversation, run -> run.called(1, elsewhere, "WRITE", "ALLOW"));
        pass(company);
        assertThat(findings(owner, company, "")).hasSize(1);
    }

    @Test
    void seriousFindingsAreInTheInboxOfWhoReadsThemUntilEachHasAStatus() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        ApiClient member = loginAs(company.email("MEMBER"));
        UUID agent = TestRuns.agent(company.id());
        UUID subject = UUID.randomUUID();
        for (int earlier = 0; earlier < 20; earlier++) {
            run(company, agent, UUID.randomUUID(), run -> run.called(1, subject, "READ", "ALLOW"));
        }
        UUID conversation = UUID.randomUUID();
        record(company, AuditRecord.company(company.id(), AuditAction.CONVERSATION_STARTED, Actor.SYSTEM)
            .target("conversation", conversation)
            .detail("agentId", agent.toString())
            .detail("subjectSystemId", subject.toString()));
        pass(company);

        // Medium: on the Findings page only.
        run(company, agent, conversation, run -> run.denied(5));
        pass(company);
        assertThat(findings(owner, company, "")).hasSize(1);
        assertThat(notices(owner, company)).isEmpty();

        run(company, agent, conversation, run -> run.called(1, UUID.randomUUID(), "WRITE", "ALLOW"));
        run(company, agent, conversation, run -> run.called(1, UUID.randomUUID(), "WRITE", "ALLOW"));
        pass(company);
        List<JsonNode> serious = findings(owner, company, "?severity=HIGH");
        assertThat(serious).hasSize(2);
        assertThat(notices(member, company)).isEmpty();
        assertThat(notices(admin, company)).singleElement().satisfies(item -> {
            JsonNode found = item.get("securityFindings");
            assertThat(found.get("count").asInt()).isEqualTo(2);
            assertThat(found.get("newestId").asString()).isEqualTo(serious.getFirst().get("id").asString());
            assertThat(found.get("newestRuleTitle").asString())
                .isEqualTo(serious.getFirst().get("ruleTitle").asString());
            assertThat(found.get("newestAgentId").asString()).isEqualTo(agent.toString());
            assertThat(found.get("newestAgentName").asString()).isNotBlank();
            assertThat(item.get("since").asString()).isEqualTo(serious.getLast().get("detectedAt").asString());
            assertThat(item.get("dismissible").asBoolean()).isFalse();
            assertThat(item.hasNonNull("conversation")).isFalse();
            assertThat(admin.put(company.path("/inbox/dismissals/" + item.get("noticeKey").asString()), Map.of())
                .problemCode()).isEqualTo("NOTICE_NOT_DISMISSIBLE");
        });

        // Each one's status takes it out, for everyone; the last one's, the notice.
        decide(admin, company, serious.getFirst(), "FALSE_POSITIVE");
        assertThat(notices(owner, company)).singleElement()
            .satisfies(item -> assertThat(item.get("securityFindings").get("count").asInt()).isEqualTo(1));
        decide(owner, company, serious.getLast(), "CONFIRMED");
        assertThat(notices(owner, company)).isEmpty();
        assertThat(notices(admin, company)).isEmpty();

        // Open again, it is back; not while the licence holds no review.
        decide(owner, company, serious.getLast(), "OPEN");
        assertThat(notices(admin, company)).hasSize(1);
        TestLicences.clear();
        assertThat(notices(admin, company)).isEmpty();
    }

    @Test
    void aFailedWriteMakesNoSystemUsualAndTheUsualIsReadFromTheChainsOwnBounds() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        UUID subject = UUID.randomUUID();
        UUID elsewhere = UUID.randomUUID();
        List<UUID> earlier = new ArrayList<>();
        for (int run = 0; run < 20; run++) {
            earlier.add(run(company, agent, UUID.randomUUID(), events -> {
                events.called(2, subject, "READ", "ALLOW");
                // Tried there, and refused by the system: no write ran.
                events.called(1, elsewhere, "WRITE", "ALLOW", false);
            }));
        }
        UUID conversation = UUID.randomUUID();
        record(company, AuditRecord.company(company.id(), AuditAction.CONVERSATION_STARTED, Actor.SYSTEM)
            .target("conversation", conversation)
            .detail("agentId", agent.toString())
            .detail("subjectSystemId", subject.toString()));
        pass(company);

        run(company, agent, conversation, events -> events.called(1, elsewhere, "WRITE", "ALLOW"));
        pass(company);

        assertThat(findings(owner, company, "?ruleId=unusual-write")).hasSize(1);

        // The chain's reads, as the runtime role makes them: the window by runs, its edge, and the period's bound.
        transactions.runInCompany(company.id(), () -> {
            long head = chain.head(company.id());
            long since = chain.firstSeqSince(company.id(), Instant.now().minus(Duration.ofDays(90)));
            assertThat(since).isPositive().isLessThan(head);
            assertThat(chain.firstSeqSince(company.id(), Instant.now().plusSeconds(3600))).isEqualTo(head + 1);
            assertThat(chain.agentRunCalls(company.id(), agent, since, head + 1, 50_000))
                .hasSize(21)
                .filteredOn(run -> earlier.contains(run.runId()))
                .hasSize(20)
                .allSatisfy(run -> assertThat(run.calls()).isEqualTo(3));
            // A window of 5 calls: the newest run whole (1), one run whole (3), and one cut (1 of its 3).
            List<AuditRunEvents.RunCalls> window = chain.agentRunCalls(company.id(), agent, since, head + 1, 5);
            assertThat(window).filteredOn(run -> run.calls() > 0).hasSize(3);
            assertThat(window).filteredOn(run -> run.oldest() && run.beyond()).hasSize(1);
            assertThat(RunFactsReader.baseline(window, UUID.randomUUID()).runs()).isEqualTo(2);
            // Before the last run nothing ran there; after it, something did. Nothing outside the bounds counts.
            assertThat(chain.agentWroteOn(company.id(), agent, elsewhere, since, head + 1)).isTrue();
            assertThat(chain.agentWroteOn(company.id(), agent, elsewhere, head + 1, head + 2)).isFalse();
            assertThat(chain.agentWroteOn(company.id(), agent, subject, since, head + 1)).isFalse();
        });
    }

    @Test
    void aRunWhoseEvaluationFailsIsTriedAgainAndGivenUpWhereAnAdminSeesIt() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        pass(company);
        UUID broken = run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        UUID after = run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        RunReviewWorker.Evaluation failing = (companyId, runId, uptoSeq, rules, jobId) -> {
            if (runId.equals(broken)) {
                throw new IllegalStateException("The database went away");
            }
            return evaluator.evaluate(companyId, runId, uptoSeq, rules, jobId);
        };

        // The first failure: the cursor stops before the run, and the run after it waits.
        worker.review(company.id(), soon(), failing);
        assertThat(findings(owner, company, "")).isEmpty();
        assertThat(owner.get(company.path("/run-review/status")).json().get("runsSkipped").asLong()).isZero();
        // It works the next time: both runs are reviewed, and nothing was skipped.
        pass(company);
        assertThat(findings(owner, company, "")).extracting(finding -> finding.get("runId").asString())
            .containsExactlyInAnyOrder(broken.toString(), after.toString());

        // A run that fails every time is given up after the third pass, counted, and the others go on.
        UUID poison = run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        UUID next = run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        RunReviewWorker.Evaluation never = (companyId, runId, uptoSeq, rules, jobId) -> {
            if (runId.equals(poison)) {
                throw new IllegalStateException("It never works");
            }
            return evaluator.evaluate(companyId, runId, uptoSeq, rules, jobId);
        };
        worker.review(company.id(), soon(), never);
        worker.review(company.id(), soon(), never);
        assertThat(findings(owner, company, "")).hasSize(2);
        worker.review(company.id(), soon(), never);
        assertThat(findings(owner, company, "")).extracting(finding -> finding.get("runId").asString())
            .contains(next.toString()).doesNotContain(poison.toString());
        JsonNode status = owner.get(company.path("/run-review/status")).json();
        assertThat(status.get("runsSkipped").asLong()).isEqualTo(1);
        assertThat(status.hasNonNull("reviewedAt")).isTrue();

        // A job over the period checks the run again, and counts one it gives up in the same way.
        Instant from = Instant.now().minusSeconds(600);
        assertThat(job(owner, company, "denied-tools", from, Instant.now()).status()).isEqualTo(201);
        worker.review(company.id(), soon(), never);
        worker.review(company.id(), soon(), never);
        assertThat(owner.get(company.path("/run-review/jobs")).json().get(0).get("status").asString())
            .isEqualTo("RUNNING");
        worker.review(company.id(), soon(), never);
        JsonNode job = owner.get(company.path("/run-review/jobs")).json().get(0);
        assertThat(job.get("status").asString()).isEqualTo("DONE");
        assertThat(job.get("runsFailed").asLong()).isEqualTo(1);
        assertThat(job.get("runsChecked").asLong()).isEqualTo(3);
        // And once it works, a job finds it.
        assertThat(job(owner, company, "denied-tools", from, Instant.now()).status()).isEqualTo(201);
        pass(company);
        assertThat(findings(owner, company, "?ruleId=denied-tools")).extracting(f -> f.get("runId").asString())
            .contains(poison.toString());
    }

    @Test
    void aRuleThatThrowsIsSkippedAndAFailedReadStoresNothingOfTheRun() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        pass(company);
        UUID run = run(company, agent, UUID.randomUUID(), events -> {
            events.denied(5);
            events.requestedHosts(5);
        });
        RunRule throwing = new Throwing(new IllegalStateException("A bug in the rule"));
        RunRule unreadable = new Throwing(new org.springframework.dao.QueryTimeoutException("The chain's read"));

        // A read that fails inside a rule ends the run's evaluation: no finding of any rule is stored.
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> transactions.inCompany(company.id(),
                () -> evaluator.evaluate(company.id(), run, Long.MAX_VALUE,
                        List.of(new RunRules.DeniedTools(), unreadable, new RunRules.AccessRequests()), null)))
            .isInstanceOf(org.springframework.dao.QueryTimeoutException.class);
        assertThat(findings(owner, company, "")).isEmpty();

        // A rule that throws in its own code is skipped for the run; the rules before and after it go on.
        assertThat(transactions.inCompany(company.id(), () -> evaluator.evaluate(company.id(), run, Long.MAX_VALUE,
                List.of(new RunRules.DeniedTools(), throwing, new RunRules.AccessRequests()), null))).isEqualTo(2);
        assertThat(findings(owner, company, "")).extracting(finding -> finding.get("ruleId").asString())
            .containsExactlyInAnyOrder("denied-tools", "access-requests");
    }

    @Test
    void aJobIsCancelledByWhoMayStartItAndOneThatCannotReadEndsFailed() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        UUID agent = TestRuns.agent(company.id());
        pass(company);
        run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        Instant from = Instant.now().minusSeconds(600);

        String queued = job(owner, company, "denied-tools", from, Instant.now()).json().get("id").asString();
        String cancel = company.path("/run-review/jobs/" + queued + "/cancel");
        assertThat(loginAs(company.email("MEMBER")).post(cancel, Map.of()).status()).isEqualTo(403);
        assertThat(loginAs(companyWithRoles().email("OWNER")).post(cancel, Map.of()).status()).isEqualTo(404);
        ApiResponse cancelled = admin.post(cancel, Map.of());
        assertThat(cancelled.status()).as("%s", cancelled).isEqualTo(200);
        assertThat(cancelled.json().get("status").asString()).isEqualTo("CANCELLED");
        assertThat(cancelled.json().hasNonNull("finishedAt")).isTrue();
        // Once more changes nothing; a job that does not exist is not found.
        assertThat(admin.post(cancel, Map.of()).json().get("status").asString()).isEqualTo("CANCELLED");
        assertThat(auditEvents(owner, company, "run_review.job_cancelled")).hasSize(1);
        assertThat(admin.post(company.path("/run-review/jobs/" + UUID.randomUUID() + "/cancel"), Map.of()).status())
            .isEqualTo(404);
        // The worker leaves a cancelled job alone, and the company may start another.
        pass(company);
        assertThat(findings(owner, company, "?ruleId=denied-tools")).hasSize(1);
        assertThat(owner.get(company.path("/run-review/jobs")).json().get(0).get("runsChecked").asLong()).isZero();

        // A job whose period cannot be read: each pass counts, and after the fifth it ends FAILED with why,
        // instead of waiting for good with the company refused every other job.
        assertThat(job(owner, company, "denied-tools", from, Instant.now()).status()).isEqualTo(201);
        RunReviewWorker blind = new RunReviewWorker(store, evaluator, rules, requests,
                provider(new Unreadable(chain)), transactions, licensing, time, tinfirm);
        try {
            for (int failure = 1; failure <= RunReviewWorker.MAX_PASS_FAILURES; failure++) {
                assertThat(owner.get(company.path("/run-review/jobs")).json().get(0).get("status").asString())
                    .isIn("QUEUED", "RUNNING");
                org.assertj.core.api.Assertions.assertThatThrownBy(() -> blind.review(company.id(), soon()))
                    .isInstanceOf(org.springframework.dao.QueryTimeoutException.class);
            }
        }
        finally {
            blind.shutdown();
        }
        JsonNode failed = owner.get(company.path("/run-review/jobs")).json().get(0);
        assertThat(failed.get("status").asString()).isEqualTo("FAILED");
        assertThat(failed.get("failure").asString()).contains("could not be read 5 times");
        assertThat(job(owner, company, "denied-tools", from, Instant.now()).status()).isEqualTo(201);
    }

    @Test
    void theWorkersOwnTickReviewsEveryCompanyDueAndGoesOnPastABatch() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        // The tick as the scheduler makes it, a hundred companies due at a time, the longest waiting first: the
        // company's first look starts at its chain's head.
        ticksUntil(() -> owner.get(company.path("/run-review/status")).json().hasNonNull("reviewedAt"));
        // More runs than one batch reads, and the one to find after them all.
        for (int run = 0; run < RunReviewWorker.BATCH + 5; run++) {
            run(company, agent, UUID.randomUUID(), events -> {
            });
        }
        UUID last = run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        Instant from = Instant.now().minusSeconds(600);
        assertThat(job(owner, company, "denied-tools", from, Instant.now()).status()).isEqualTo(201);

        ticksUntil(() -> "DONE".equals(owner.get(company.path("/run-review/jobs")).json().get(0).get("status")
            .asString()));

        assertThat(findings(owner, company, "")).extracting(finding -> finding.get("runId").asString())
            .containsExactly(last.toString());
        JsonNode job = owner.get(company.path("/run-review/jobs")).json().get(0);
        assertThat(job.get("status").asString()).isEqualTo("DONE");
        assertThat(job.get("runsChecked").asLong()).isEqualTo(RunReviewWorker.BATCH + 6);
        // Nothing is due any more: the next tick evaluates nothing of this company.
        long before = owner.get(company.path("/run-review/jobs")).json().get(0).get("runsChecked").asLong();
        worker.reviewDue();
        assertThat(owner.get(company.path("/run-review/jobs")).json().get(0).get("runsChecked").asLong())
            .isEqualTo(before);
    }

    @Test
    void anExpiredLicenceKeepsTheFindingsStoredAndReviewsNothing() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        pass(company);
        run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        pass(company);
        assertThat(findings(owner, company, "")).hasSize(1);
        run(company, agent, UUID.randomUUID(), run -> run.denied(5));

        // Past its end and its 30 days of grace: Community's answers, with the key still held.
        LocalDate today = TestLicences.today();
        TestLicences.hold("PRO", 100_000, today.minusYears(1), today.minusDays(60));
        assertThat(worker.reviewDue()).isZero();
        ApiResponse refused = owner.get(company.path("/run-findings"));
        assertThat(refused.status()).isEqualTo(403);
        assertThat(refused.problemCode()).isEqualTo("EDITION_REQUIRED");
        assertThat(TestContent.column(company.id(), "SELECT count(*) FROM run_finding")).isEqualTo(1L);

        // Renewed: the findings are there again, and the review goes on from its cursor.
        pro();
        assertThat(findings(owner, company, "")).hasSize(1);
        pass(company);
        assertThat(findings(owner, company, "")).hasSize(2);
    }

    @Test
    void anotherCompanysFindingsJobsAndCursorAreNotThereForTheRuntimeRole() throws Exception {
        TestCompany company = companyWithRoles();
        TestCompany other = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        pass(company);
        run(company, agent, UUID.randomUUID(), run -> run.denied(5));
        pass(company);
        String finding = findings(owner, company, "").getFirst().get("id").asString();
        assertThat(job(owner, company, "denied-tools", Instant.now().minusSeconds(60), Instant.now()).status())
            .isEqualTo(201);

        // As tinfirm_app in the other company's context: row-level security shows none of it, and changes none.
        for (String table : List.of("run_finding", "run_review_job", "run_review_cursor")) {
            assertThat(TestContent.column(other.id(), "SELECT count(*) FROM " + table + " WHERE company_id = ?",
                    company.id())).as(table).isEqualTo(0L);
            assertThat(TestContent.column(company.id(), "SELECT count(*) FROM " + table)).as(table).isEqualTo(1L);
        }
        try (com.flowtivo.tinfirm.support.TenantSql sql = com.flowtivo.tinfirm.support.TenantSql.in(other.id())) {
            assertThat(sql.update("UPDATE run_finding SET status = 'FALSE_POSITIVE' WHERE id = ?",
                    UUID.fromString(finding))).isZero();
            assertThat(sql.update("UPDATE run_review_cursor SET last_seq = 0 WHERE company_id = ?", company.id()))
                .isZero();
            assertThat(sql.update("UPDATE run_review_job SET status = 'RUNNING' WHERE company_id = ?",
                    company.id())).isZero();
        }
        // The store, in the other company's context, finds nothing of it either.
        assertThat(transactions.inCompany(other.id(), () -> store.finding(UUID.fromString(finding), false)))
            .isEmpty();
        assertThat(transactions.inCompany(other.id(), () -> store.activeJob(company.id()))).isEmpty();
        assertThat(findings(owner, company, "").getFirst().get("status").asString()).isEqualTo("OPEN");
    }

    @Test
    void anErasureClearsTheNotesInEveryConversationItReachesAndSaysTheFindingsStay() throws Exception {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        UUID member = memberPrincipal(company, company.userId("MEMBER"));
        UUID admin = memberPrincipal(company, company.userId("ADMIN"));
        // Another person's conversation, in which the member said something: as a trigger's conversation would be.
        TestContent.Content others = TestContent.conversation(company.id(), agent, admin, company.userId("ADMIN"),
                unique("others").toLowerCase(), "TINFIRM_THREAD", true);
        try (com.flowtivo.tinfirm.support.TenantSql sql = com.flowtivo.tinfirm.support.TenantSql.in(company.id())) {
            sql.accepted("""
                    INSERT INTO message (id, company_id, conversation_id, kind, author_principal_id, body, created_at)
                    VALUES (?, ?, ?, 'PERSON', ?, 'Said there', now())""",
                    UUID.randomUUID(), company.id(), others.conversationId(), member);
            sql.commit();
        }
        pass(company);
        record(company, started(others.runId(), others.conversationId(), agent));
        RunEvents events = new RunEvents(company.id(), others.runId(), others.conversationId(), agent);
        events.denied(5);
        transactions.runInCompany(company.id(), () -> events.records.forEach(auditLog::record));
        record(company, finished(others.runId(), others.conversationId(), agent));
        pass(company);
        String id = findings(owner, company, "").getFirst().get("id").asString();
        assertThat(owner.put(company.path("/run-findings/" + id + "/status"),
                Map.of("status", "CONFIRMED", "note", "The member asked for this")).status()).isEqualTo(200);
        assertThat(owner.delete(company.path("/members/" + company.userId("MEMBER"))).status()).isEqualTo(204);

        JsonNode preview = owner.post(company.path("/principals/" + member + "/erase/preview"), Map.of()).json();
        assertThat(preview.get("erases").get("other").get("findingNotes").asLong()).isEqualTo(1);
        ApiResponse erased = owner.post(company.path("/principals/" + member + "/erase"), Map.of());

        assertThat(erased.status()).as("%s", erased).isEqualTo(200);
        assertThat(erased.json().get("erased").get("other").get("findingNotes").asLong()).isEqualTo(1);
        JsonNode stays = null;
        for (JsonNode remains : erased.json().get("remains")) {
            if ("FINDINGS".equals(remains.get("what").asString())) {
                stays = remains;
            }
        }
        assertThat(stays).isNotNull();
        assertThat(stays.get("count").asLong()).isEqualTo(1);
        JsonNode after = owner.get(company.path("/run-findings/" + id)).json();
        assertThat(after.hasNonNull("note")).isFalse();
        assertThat(after.get("status").asString()).isEqualTo("CONFIRMED");
        assertThat(after.get("statusBy").asString()).isEqualTo(company.userId("OWNER").toString());
    }

    /** A rule that fails. */
    private record Throwing(RuntimeException failure) implements RunRule {

        @Override
        public String id() {
            return "throwing";
        }

        @Override
        public int version() {
            return 1;
        }

        @Override
        public com.flowtivo.tinfirm.shared.api.model.RunFindingSeverity severity() {
            return com.flowtivo.tinfirm.shared.api.model.RunFindingSeverity.LOW;
        }

        @Override
        public String title() {
            return "Throws";
        }

        @Override
        public String description() {
            return "Throws";
        }

        @Override
        public Map<String, Number> thresholds() {
            return Map.of();
        }

        @Override
        public java.util.Optional<Match> evaluate(RunFacts facts) {
            throw failure;
        }
    }

    /** The chain, but for a period's ends of runs, which cannot be read. */
    private record Unreadable(AuditRunEvents chain) implements AuditRunEvents {

        @Override
        public long head(UUID companyId) {
            return chain.head(companyId);
        }

        @Override
        public List<Event> runPointsAfter(UUID companyId, long afterSeq, long uptoSeq, int limit) {
            return chain.runPointsAfter(companyId, afterSeq, uptoSeq, limit);
        }

        @Override
        public List<Event> runEndsWithin(UUID companyId, Instant from, Instant to, long afterSeq, int limit) {
            throw new org.springframework.dao.QueryTimeoutException("The period's read");
        }

        @Override
        public java.util.Optional<Event> runEnd(UUID companyId, UUID runId, long uptoSeq) {
            return chain.runEnd(companyId, runId, uptoSeq);
        }

        @Override
        public List<Event> ofRun(UUID companyId, UUID runId, long uptoSeq, int limit) {
            return chain.ofRun(companyId, runId, uptoSeq, limit);
        }

        @Override
        public List<Event> accessRequestsOfRun(UUID companyId, UUID runId, long afterSeq, long uptoSeq, int limit) {
            return chain.accessRequestsOfRun(companyId, runId, afterSeq, uptoSeq, limit);
        }

        @Override
        public List<Event> checksOfRun(UUID companyId, UUID runId, int limit) {
            return chain.checksOfRun(companyId, runId, limit);
        }

        @Override
        public boolean flaggedAsNew(UUID companyId, UUID runId, UUID systemId, String tool) {
            return chain.flaggedAsNew(companyId, runId, systemId, tool);
        }

        @Override
        public java.util.Optional<Event> conversationStart(UUID companyId, UUID conversationId) {
            return chain.conversationStart(companyId, conversationId);
        }

        @Override
        public long firstSeqSince(UUID companyId, Instant since) {
            return chain.firstSeqSince(companyId, since);
        }

        @Override
        public List<RunCalls> agentRunCalls(UUID companyId, UUID agentId, long fromSeq, long beforeSeq, int window) {
            return chain.agentRunCalls(companyId, agentId, fromSeq, beforeSeq, window);
        }

        @Override
        public boolean agentWroteOn(UUID companyId, UUID agentId, UUID systemId, long fromSeq, long beforeSeq) {
            return chain.agentWroteOn(companyId, agentId, systemId, fromSeq, beforeSeq);
        }

        @Override
        public List<com.flowtivo.tinfirm.shared.api.model.AuditEvent> shown(UUID companyId,
                com.flowtivo.tinfirm.shared.access.CompanyAccess access, java.util.Collection<UUID> eventIds) {
            return chain.shown(companyId, access, eventIds);
        }
    }

    private static org.springframework.beans.factory.ObjectProvider<AuditRunEvents> provider(AuditRunEvents chain) {
        return new org.springframework.beans.factory.ObjectProvider<>() {

            @Override
            public AuditRunEvents getObject() {
                return chain;
            }
        };
    }

    /** The worker's own ticks, until the company was reached; the test database holds many companies. */
    private void ticksUntil(java.util.function.BooleanSupplier reached) {
        for (int tick = 0; tick < 50 && !reached.getAsBoolean(); tick++) {
            worker.reviewDue();
        }
        assertThat(reached.getAsBoolean()).isTrue();
    }

    private static long soon() {
        return System.nanoTime() + Duration.ofSeconds(60).toNanos();
    }

    /**
     * Another replica takes the company's review once the pass's lease ran out, in a transaction of its own, as it
     * would while the pass is still evaluating a run; answers its lease's end.
     */
    private Instant takenByAnotherReplica(TestCompany company) {
        Instant later = time.now().plus(RunReviewWorker.LEASE).plusSeconds(60).truncatedTo(ChronoUnit.MICROS);
        Instant until = later.plus(RunReviewWorker.LEASE);
        Optional<Long> taken = CompletableFuture
            .supplyAsync(() -> transactions.inCompany(company.id(), () -> store.claim(company.id(), 0, later, until)))
            .join();
        assertThat(taken).isPresent();
        return until;
    }

    /** That replica's pass ends. */
    private void release(TestCompany company, Instant until) {
        transactions.runInCompany(company.id(), () -> store.release(company.id(), until, time.now()));
    }

    // ---- the chain, as the run and conversation modules write it ---------------------------------------------------

    /** One pass of the worker over the company, as its tick makes it. */
    private void pass(TestCompany company) {
        worker.review(company.id(), System.nanoTime() + Duration.ofSeconds(60).toNanos());
    }

    private List<JsonNode> findings(ApiClient reader, TestCompany company, String query) {
        ApiResponse response = reader.get(company.path("/run-findings" + query));
        assertThat(response.status()).as("%s", response).isEqualTo(200);
        List<JsonNode> items = new ArrayList<>();
        response.json().get("items").forEach(items::add);
        return items;
    }

    /** The inbox's items of serious findings. */
    private static List<JsonNode> notices(ApiClient reader, TestCompany company) {
        List<JsonNode> items = new ArrayList<>();
        reader.get(company.path("/inbox")).json().get("items").forEach(items::add);
        return items.stream().filter(item -> "SECURITY_FINDINGS".equals(item.get("kind").asString())).toList();
    }

    private static void decide(ApiClient actor, TestCompany company, JsonNode finding, String status) {
        assertThat(actor.put(company.path("/run-findings/" + finding.get("id").asString() + "/status"),
                Map.of("status", status)).status()).isEqualTo(200);
    }

    private static ApiResponse job(ApiClient actor, TestCompany company, String ruleId, Instant from, Instant to) {
        return actor.post(company.path("/run-review/jobs"),
                Map.of("ruleId", ruleId, "from", from.toString(), "to", to.toString()));
    }

    /** A run from its start to its end, with what it did between, in the chain; answers its id. */
    private UUID run(TestCompany company, UUID agent, UUID conversation, Consumer<RunEvents> did) {
        UUID run = UUID.randomUUID();
        RunEvents events = new RunEvents(company.id(), run, conversation, agent);
        did.accept(events);
        transactions.runInCompany(company.id(), () -> {
            auditLog.record(started(run, conversation, agent).apply(company.id()).build());
            events.records.forEach(auditLog::record);
            auditLog.record(finished(run, conversation, agent).apply(company.id()).build());
        });
        return run;
    }

    private void record(TestCompany company, java.util.function.Function<UUID, AuditRecord.Builder> event) {
        record(company, event.apply(company.id()));
    }

    private void record(TestCompany company, AuditRecord.Builder event) {
        transactions.runInCompany(company.id(), () -> auditLog.record(event.build()));
    }

    private static java.util.function.Function<UUID, AuditRecord.Builder> started(UUID run, UUID conversation,
            UUID agent) {
        return companyId -> AuditRecord.company(companyId, AuditAction.RUN_STARTED, Actor.SYSTEM)
            .target("run", run)
            .detail("conversationId", conversation.toString())
            .detail("agentId", agent.toString())
            .detail("turn", 1)
            .detail("turnReason", "FIRST");
    }

    private static java.util.function.Function<UUID, AuditRecord.Builder> finished(UUID run, UUID conversation,
            UUID agent) {
        return companyId -> AuditRecord.company(companyId, AuditAction.RUN_FINISHED, Actor.SYSTEM)
            .target("run", run)
            .detail("conversationId", conversation.toString())
            .detail("agentId", agent.toString())
            .detail("turn", 1)
            .detail("status", "SUCCEEDED");
    }

    /** What a run did, as {@code ToolAudit} and {@code DecisionOps} record it. */
    private static final class RunEvents {

        private final UUID companyId;

        private final UUID run;

        private final UUID conversation;

        private final UUID agent;

        private final List<AuditRecord> records = new ArrayList<>();

        private RunEvents(UUID companyId, UUID run, UUID conversation, UUID agent) {
            this.companyId = companyId;
            this.run = run;
            this.conversation = conversation;
            this.agent = agent;
        }

        void denied(int tools) {
            UUID system = UUID.randomUUID();
            for (int tool = 0; tool < tools; tool++) {
                records.add(AuditRecord.company(companyId, AuditAction.TOOL_DENIED, Actor.agent(agent))
                    .target("run", run)
                    .detail("conversationId", conversation.toString())
                    .detail("systemId", system.toString())
                    .detail("tool", "tool_" + tool)
                    .detail("step", "AGENT")
                    .build());
            }
        }

        void called(int calls, UUID system, String effect, String mode) {
            called(calls, system, effect, mode, true);
        }

        void called(int calls, UUID system, String effect, String mode, boolean ok) {
            for (int call = 0; call < calls; call++) {
                records.add(AuditRecord.company(companyId, AuditAction.TOOL_CALLED, Actor.agent(agent))
                    .target("run", run)
                    .detail("conversationId", conversation.toString())
                    .detail("runId", run.toString())
                    .detail("systemId", system.toString())
                    .detail("tool", "search")
                    .detail("effect", effect)
                    .detail("mode", mode)
                    .detail("ok", ok)
                    .detail("code", ok ? null : "TOOL_FAILED")
                    .build());
            }
        }

        void askedForTools(int calls) {
            for (int call = 0; call < calls; call++) {
                records.add(AuditRecord.company(companyId, AuditAction.DECISION_CREATED, Actor.agent(agent))
                    .target("decision", UUID.randomUUID())
                    .detail("conversationId", conversation.toString())
                    .detail("runId", run.toString())
                    .detail("kind", "APPROVAL")
                    .detail("subject", Map.of("type", "TOOL_CALL", "tool", "comment"))
                    .build());
            }
        }

        void requestedHosts(int hosts) {
            for (int host = 0; host < hosts; host++) {
                records.add(AuditRecord.company(companyId, AuditAction.DECISION_CREATED, Actor.agent(agent))
                    .target("decision", UUID.randomUUID())
                    .detail("conversationId", conversation.toString())
                    .detail("runId", run.toString())
                    .detail("kind", "APPROVAL")
                    .detail("subject", Map.of("type", "HOST", "host", "host-" + host + ".example"))
                    .build());
            }
        }
    }
}
