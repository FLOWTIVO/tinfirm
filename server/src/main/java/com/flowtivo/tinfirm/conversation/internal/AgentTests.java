package com.flowtivo.tinfirm.conversation.internal;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AgentCandidates;
import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.principal.Principals;
import com.flowtivo.tinfirm.run.RunInfo;
import com.flowtivo.tinfirm.run.RunReads;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.AgentTest;
import com.flowtivo.tinfirm.shared.api.model.AgentTestBatch;
import com.flowtivo.tinfirm.shared.api.model.AgentTestCase;
import com.flowtivo.tinfirm.shared.api.model.AgentTestCaseCreateRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentTestCaseList;
import com.flowtivo.tinfirm.shared.api.model.AgentTestCaseSource;
import com.flowtivo.tinfirm.shared.api.model.AgentTestCaseUpdateRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentTestComparison;
import com.flowtivo.tinfirm.shared.api.model.AgentTestList;
import com.flowtivo.tinfirm.shared.api.model.AgentTestMark;
import com.flowtivo.tinfirm.shared.api.model.AgentTestStartRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentTestState;
import com.flowtivo.tinfirm.shared.directory.UserDisplayNames;
import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.Systems;

/**
 * The test cases of an agent and their tests (ADR-0138; CONVENTIONS §15.44): how a past conversation began, or a
 * request written by hand, run again on the agent as it is or with a change nobody saved, for whoever edits the agent.
 * A case holds no words of a conversation, only which one; its tests are conversations of the tester's own
 * ({@link ConversationService#startTest}). Audited with ids and names, never with what a case says.
 */
@Service
class AgentTests {

    static final int MAX_CASES = 50;

    static final int MAX_NAME = 100;

    static final int MAX_REQUEST = 32_000;

    /** The most tests a list answers without a batch. */
    static final int LISTED = 100;

    private final AgentTestStore store;

    private final AgentCandidates candidates;

    private final ConversationStore conversations;

    private final ConversationsImpl callers;

    private final ConversationService starts;

    private final TestRequests requests;

    private final AgentTestResults results;

    private final AttachmentStore attachments;

    private final TriggerPorts triggers;

    private final RunReads runs;

    private final CompanyAccessGuard companyAccess;

    private final Principals principals;

    private final UserDisplayNames users;

    private final Systems systems;

    private final AuditLog auditLog;

    private final TimeSource time;

    AgentTests(AgentTestStore store, AgentCandidates candidates, ConversationStore conversations,
            ConversationsImpl callers, ConversationService starts, TestRequests requests, AgentTestResults results,
            AttachmentStore attachments, TriggerPorts triggers, RunReads runs, CompanyAccessGuard companyAccess,
            Principals principals, UserDisplayNames users, Systems systems, AuditLog auditLog, TimeSource time) {
        this.store = store;
        this.candidates = candidates;
        this.conversations = conversations;
        this.callers = callers;
        this.starts = starts;
        this.requests = requests;
        this.results = results;
        this.attachments = attachments;
        this.triggers = triggers;
        this.runs = runs;
        this.companyAccess = companyAccess;
        this.principals = principals;
        this.users = users;
        this.systems = systems;
        this.auditLog = auditLog;
        this.time = time;
    }

    // ---- cases -----------------------------------------------------------------------------------------------------

    @Transactional(readOnly = true)
    public AgentTestCaseList cases(UUID companyId, UUID agentId) {
        ConversationsImpl.Caller caller = editor(companyId, agentId);
        List<AgentTestStore.CaseRow> rows = store.cases(companyId, agentId);
        Map<UUID, AgentTestStore.TestRow> latest = store.latest(companyId, agentId);
        Map<UUID, AgentTest> tests = views(companyId, caller, latest.values()).stream()
            .collect(Collectors.toMap(AgentTest::getCaseId, Function.identity()));
        Map<UUID, String> names = users.displayNames(rows.stream()
            .map(AgentTestStore.CaseRow::createdBy)
            .filter(Objects::nonNull)
            .collect(Collectors.toSet()));
        return new AgentTestCaseList(new ArrayList<>(rows.stream()
            .map(row -> view(companyId, caller, row, names).latestTest(tests.get(row.id())))
            .toList()), MAX_CASES);
    }

    @Transactional
    public AgentTestCase save(UUID companyId, UUID agentId, AgentTestCaseCreateRequest request) {
        ConversationsImpl.Caller caller = editor(companyId, agentId);
        String name = name(request.getName());
        if ((request.getConversationId() == null) == (request.getRequest() == null)) {
            throw ApiException.validation("Name either conversationId or request");
        }
        AgentTestStore.Start start = request.getConversationId() != null
                ? new AgentTestStore.Start(began(companyId, agentId, caller, request.getConversationId()), null)
                : new AgentTestStore.Start(null, written(request.getRequest()));
        if (store.cases(companyId, agentId).size() >= MAX_CASES) {
            throw ApiException.conflict(ProblemCode.AGENT_TEST_CASE_LIMIT, "An agent has at most " + MAX_CASES
                    + " test cases: delete one first");
        }
        refuseTaken(companyId, agentId, name, request.getConversationId(), null);
        AgentTestStore.CaseRow row = new AgentTestStore.CaseRow(Ids.newId(), agentId, name, start, caller.userId(),
                time.now());
        try {
            store.insertCase(companyId, row);
        }
        catch (DuplicateKeyException ex) {
            // Another save of the same name or conversation committed since the check.
            throw exists();
        }
        auditLog.record(audit(companyId, agentId, AuditAction.AGENT_TEST_CASE_SAVED, row)
            .detail("conversationId", request.getConversationId() != null ? request.getConversationId().toString()
                    : null)
            .build());
        return view(companyId, caller, row, users.displayNames(Set.of(caller.userId())));
    }

    @Transactional
    public AgentTestCase change(UUID companyId, UUID agentId, UUID caseId, AgentTestCaseUpdateRequest request) {
        ConversationsImpl.Caller caller = editor(companyId, agentId);
        AgentTestStore.CaseRow row = find(companyId, agentId, caseId);
        if (request.getRequest() != null && row.start().source() != null) {
            throw ApiException.validation("request belongs to a case written here: this one repeats a conversation");
        }
        String name = request.getName() != null ? name(request.getName()) : row.name();
        String text = request.getRequest() != null ? written(request.getRequest()) : row.start().request();
        List<String> changed = new ArrayList<>();
        if (!name.equals(row.name())) {
            changed.add("name");
        }
        if (!Objects.equals(text, row.start().request())) {
            changed.add("request");
        }
        AgentTestStore.CaseRow after = new AgentTestStore.CaseRow(row.id(), agentId, name,
                new AgentTestStore.Start(row.start().source(), text), row.createdBy(), row.createdAt());
        if (!changed.isEmpty()) {
            refuseTaken(companyId, agentId, name, null, caseId);
            try {
                store.updateCase(companyId, caseId, name, text, time.now());
            }
            catch (DuplicateKeyException ex) {
                throw exists();
            }
            auditLog.record(audit(companyId, agentId, AuditAction.AGENT_TEST_CASE_CHANGED, after)
                .detail("changed", changed)
                .build());
        }
        AgentTestStore.TestRow latest = store.latest(companyId, agentId).get(caseId);
        return view(companyId, caller, after, row.createdBy() != null ? users.displayNames(Set.of(row.createdBy()))
                : Map.of())
            .latestTest(latest != null ? views(companyId, caller, List.of(latest)).getFirst() : null);
    }

    /** Deletes the case; a test of it that has not ended is cancelled, and the others keep their conversation. */
    @Transactional
    public void delete(UUID companyId, UUID agentId, UUID caseId) {
        editor(companyId, agentId);
        AgentTestStore.CaseRow row = find(companyId, agentId, caseId);
        store.open(companyId, caseId).forEach(test -> starts.cancelTest(companyId, test));
        store.deleteCase(companyId, caseId);
        auditLog.record(audit(companyId, agentId, AuditAction.AGENT_TEST_CASE_DELETED, row).build());
    }

    // ---- tests -----------------------------------------------------------------------------------------------------

    @Transactional(readOnly = true)
    public AgentTestList list(UUID companyId, UUID agentId, @Nullable UUID batchId) {
        ConversationsImpl.Caller caller = editor(companyId, agentId);
        return new AgentTestList(views(companyId, caller, store.tests(companyId, agentId, batchId, LISTED)));
    }

    /**
     * Runs the cases on the agent as it is, or with a change that is not saved: one conversation of the caller's for
     * each, in the order given; refused for one, none starts. The conversations it repeats are locked until it commits,
     * so that an erasure or the retention of one of them either comes first, and its words are gone here, or finds the
     * tests that quote it.
     */
    @Transactional
    public AgentTestBatch start(UUID companyId, UUID agentId, AgentTestStartRequest request) {
        ConversationsImpl.Caller caller = editor(companyId, agentId);
        UUID tester = caller.requirePrincipal();
        AgentInfo agent = candidates.requireEditable(companyId, agentId);
        List<AgentTestStore.CaseRow> cases = new LinkedHashSet<>(request.getCaseIds()).stream()
            .map(id -> find(companyId, agentId, id))
            .toList();
        Map<UUID, ConversationInfo> sources = new HashMap<>();
        cases.stream()
            .map(row -> row.start().source())
            .filter(Objects::nonNull)
            .map(AgentTestStore.Source::conversationId)
            .sorted()
            .forEach(id -> sources.put(id, conversations.lock(companyId, id).orElseThrow().info()));
        AgentCandidates.Candidate candidate = candidates.make(companyId, agentId, request.getChange());
        for (AgentTestStore.CaseRow row : cases) {
            TestRequests.Words words = requests.of(companyId, row.start());
            if (words.gone()) {
                throw ApiException.validation("The test case \"" + row.name() + "\" has no request any more: the "
                        + "words of its conversation were removed");
            }
            AgentTestStore.Source source = row.start().source();
            starts.startTest(new ConversationService.TestInput(companyId, tester, caller.userId(), agent, candidate,
                    row, words, source != null ? sources.get(source.conversationId()) : null));
        }
        auditLog.record(AuditRecord.company(companyId, AuditAction.AGENT_TESTED, CurrentActor.actor())
            .target("agent", agentId)
            .detail("batchId", candidate.id().toString())
            .detail("version", candidate.baseVersion())
            .detail("changed", candidate.changed().stream().map(Enum::name).toList())
            .detail("testCaseIds", cases.stream().map(row -> row.id().toString()).toList())
            .build());
        return new AgentTestBatch(candidate.id(), views(companyId, caller,
                store.tests(companyId, agentId, candidate.id(), LISTED)));
    }

    /** The test's result beside the old one, for its tester: it read with their accounts. */
    @Transactional(readOnly = true)
    public AgentTestComparison result(UUID companyId, UUID agentId, UUID testId) {
        ConversationsImpl.Caller caller = editor(companyId, agentId);
        AgentTestStore.TestRow test = own(companyId, agentId, caller, testId);
        TestRequests.Words words = requests.of(companyId, test.start());
        return new AgentTestComparison(views(companyId, caller, List.of(test)).getFirst(), words.text(),
                results.after(test, candidate(companyId, test)))
            .before(results.before(caller, test, words, id -> candidate(companyId, id)));
    }

    @Transactional
    public AgentTest mark(UUID companyId, UUID agentId, UUID testId, @Nullable AgentTestMark mark) {
        ConversationsImpl.Caller caller = editor(companyId, agentId);
        AgentTestStore.TestRow test = own(companyId, agentId, caller, testId);
        if (!test.state().over()) {
            throw ApiException.conflict(ProblemCode.AGENT_TEST_RUNNING, "The test has no result yet");
        }
        AgentTestStore.Mark given = mark != null ? AgentTestStore.Mark.valueOf(mark.getValue()) : null;
        if (given != test.mark()) {
            Instant now = time.now();
            store.mark(companyId, testId, given, now);
            auditLog.record(AuditRecord.company(companyId, AuditAction.AGENT_TEST_MARKED, CurrentActor.actor())
                .target("agent", agentId)
                .detail("testId", testId.toString())
                .detail("testCaseId", test.caseId() != null ? test.caseId().toString() : null)
                .detail("mark", given != null ? given.name() : null)
                .build());
        }
        return views(companyId, caller, List.of(own(companyId, agentId, caller, testId))).getFirst();
    }

    // ---- who and what ----------------------------------------------------------------------------------------------

    /** The caller, who edits the agent: 404 when they do not see it, 403 when they only see it. */
    private ConversationsImpl.Caller editor(UUID companyId, UUID agentId) {
        CompanyAccess access = companyAccess.require(companyId, CompanyPermission.WORK);
        candidates.requireEditable(companyId, agentId);
        return callers.current(access);
    }

    private AgentTestStore.CaseRow find(UUID companyId, UUID agentId, UUID caseId) {
        return store.findCase(companyId, agentId, caseId)
            .orElseThrow(() -> ApiException.notFound("Test case not found"));
    }

    /** The caller's own test of the agent, whose case is there. */
    private AgentTestStore.TestRow own(UUID companyId, UUID agentId, ConversationsImpl.Caller caller, UUID testId) {
        return store.find(companyId, testId)
            .filter(test -> test.agentId().equals(agentId) && test.caseId() != null
                    && test.testerPrincipalId().equals(caller.principalId()))
            .orElseThrow(() -> ApiException.notFound("Test not found"));
    }

    private AgentCandidates.Candidate candidate(UUID companyId, AgentTestStore.TestRow test) {
        return candidates.find(companyId, test.candidateId()).orElseThrow();
    }

    /**
     * The first turn of the conversation, for a caller who may hand it to the agent's editors: its person, not OWNER
     * for them, and for a trigger's whoever sees it. The conversation is locked, so that its erasure finds the case.
     */
    private AgentTestStore.Source began(UUID companyId, UUID agentId, ConversationsImpl.Caller caller,
            UUID conversationId) {
        ConversationStore.ConversationRow row = conversations.lock(companyId, conversationId)
            .filter(found -> found.info().agentId().equals(agentId))
            .filter(found -> found.info().triggered() ? caller.sees(found.info()) : caller.isPerson(found.info()))
            .filter(found -> found.contentPurgedAt() == null && found.erasedAt() == null)
            .orElseThrow(ConversationService::notFound);
        if (row.info().test()) {
            throw ApiException.validation("conversationId names a test: save the conversation it repeats");
        }
        List<RunInfo> turns = runs.ofConversation(companyId, conversationId);
        UUID first = row.info().triggered() ? turns.stream()
            .map(RunInfo::id)
            .filter(run -> triggers.request(companyId, run).isPresent())
            .findFirst()
            .orElseThrow(ConversationService::notFound)
                : conversations.runOfFirstMessage(companyId, conversationId).orElseThrow(ConversationService::notFound);
        if (!AgentTestResults.lastTry(turns, first).map(RunInfo::status).filter(AgentTestResults::ended).isPresent()) {
            throw ApiException.conflict(ProblemCode.TURN_ACTIVE, "The conversation's first turn has not ended");
        }
        AgentTestStore.Source source = new AgentTestStore.Source(conversationId, first);
        if (requests.of(companyId, new AgentTestStore.Start(source, null)).gone()) {
            throw ConversationService.notFound();
        }
        return source;
    }

    private static String name(@Nullable String given) {
        String name = given != null ? given.strip() : "";
        if (name.isEmpty() || name.length() > MAX_NAME) {
            throw ApiException.validation("name must have 1 to " + MAX_NAME + " characters");
        }
        return name;
    }

    private static String written(String given) {
        String request = given.strip();
        if (request.isEmpty() || request.length() > MAX_REQUEST) {
            throw ApiException.validation("request must have 1 to " + MAX_REQUEST + " characters");
        }
        return request;
    }

    private void refuseTaken(UUID companyId, UUID agentId, String name, @Nullable UUID conversationId,
            @Nullable UUID except) {
        if (store.taken(companyId, agentId, name, conversationId, except)) {
            throw exists();
        }
    }

    private static ApiException exists() {
        return ApiException.conflict(ProblemCode.AGENT_TEST_CASE_EXISTS, "The agent has a test case with this name, or "
                + "of this conversation, already");
    }

    private static AuditRecord.Builder audit(UUID companyId, UUID agentId, AuditAction action,
            AgentTestStore.CaseRow row) {
        return AuditRecord.company(companyId, action, CurrentActor.actor())
            .target("agent", agentId)
            .detail("testCaseId", row.id().toString())
            .detail("name", row.name());
    }

    // ---- views -----------------------------------------------------------------------------------------------------

    private AgentTestCase view(UUID companyId, ConversationsImpl.Caller caller, AgentTestStore.CaseRow row,
            Map<UUID, String> names) {
        AgentTestStore.Source source = row.start().source();
        AgentTestCase view = new AgentTestCase(row.id(), row.name(), source != null ? AgentTestCaseSource.CONVERSATION
                : AgentTestCaseSource.WRITTEN, requests.of(companyId, row.start()).text(), 0,
                row.createdAt().atOffset(ZoneOffset.UTC));
        if (row.createdBy() != null) {
            view.createdByName(names.getOrDefault(row.createdBy(), "deleted user"));
        }
        ConversationStore.ConversationRow began = source != null
                ? conversations.find(companyId, source.conversationId()).orElse(null) : null;
        if (began == null) {
            return view;
        }
        ConversationInfo info = began.info();
        Map<UUID, SystemInfo> infos = systems.findAll(companyId, ConversationLevels.origin(info.subject(),
                ConversationLevels.placeSystem(began.placeRef())));
        return view.conversationId(caller.sees(info) ? info.id() : null)
            .triggerName(info.triggered() ? triggers.name(companyId, info.triggerId()) : null)
            .subject(ConversationViews.subject(began, infos))
            .attachments(firstFiles(companyId, info, source.runId()));
    }

    /** The files a person sent with the conversation's first message: what is there when its first turn starts. */
    private int firstFiles(UUID companyId, ConversationInfo conversation, UUID firstRun) {
        Instant started = runs.find(companyId, firstRun).map(RunInfo::createdAt).orElse(conversation.createdAt());
        return (int) attachments.list(conversation.id()).stream()
            .filter(file -> file.uploadedByUserId() != null && !file.createdAt().isAfter(started))
            .count();
    }

    private List<AgentTest> views(UUID companyId, ConversationsImpl.Caller caller,
            Collection<AgentTestStore.TestRow> rows) {
        Map<UUID, AgentCandidates.Candidate> tried = candidates.findAll(companyId, rows.stream()
            .map(AgentTestStore.TestRow::candidateId)
            .distinct()
            .toList()).stream().collect(Collectors.toMap(AgentCandidates.Candidate::id, Function.identity()));
        Set<UUID> testers = new HashSet<>();
        rows.forEach(row -> testers.add(row.testerPrincipalId()));
        Map<UUID, String> names = principals.displayNames(companyId, testers);
        List<AgentTest> views = new ArrayList<>();
        for (AgentTestStore.TestRow row : rows) {
            AgentCandidates.Candidate candidate = tried.get(row.candidateId());
            views.add(new AgentTest(row.conversationId(), row.caseId(), row.caseName(), candidate.id(),
                    candidate.baseVersion(), ConversationViews.changed(candidate),
                    AgentTestState.fromValue(row.state().name()), row.testerPrincipalId().equals(caller.principalId()),
                    row.createdAt().atOffset(ZoneOffset.UTC))
                .testerName(names.get(row.testerPrincipalId()))
                .mark(row.mark() != null ? AgentTestMark.fromValue(row.mark().name()) : null)
                .markedAt(row.markedAt() != null ? row.markedAt().atOffset(ZoneOffset.UTC) : null)
                .endedAt(row.endedAt() != null ? row.endedAt().atOffset(ZoneOffset.UTC) : null));
        }
        return views;
    }
}
