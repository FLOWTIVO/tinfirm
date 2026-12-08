package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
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
            assertThat(finding.get("ruleVersion").asInt()).isEqualTo(1);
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
        assertThat(rules).hasSize(4);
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
            for (int call = 0; call < calls; call++) {
                records.add(AuditRecord.company(companyId, AuditAction.TOOL_CALLED, Actor.agent(agent))
                    .target("run", run)
                    .detail("conversationId", conversation.toString())
                    .detail("runId", run.toString())
                    .detail("systemId", system.toString())
                    .detail("tool", "search")
                    .detail("effect", effect)
                    .detail("mode", mode)
                    .detail("ok", true)
                    .detail("code", null)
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
