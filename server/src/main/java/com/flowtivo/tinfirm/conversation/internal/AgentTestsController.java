package com.flowtivo.tinfirm.conversation.internal;

import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

import com.flowtivo.tinfirm.shared.api.AgentTestsApi;
import com.flowtivo.tinfirm.shared.api.model.AgentTest;
import com.flowtivo.tinfirm.shared.api.model.AgentTestBatch;
import com.flowtivo.tinfirm.shared.api.model.AgentTestCase;
import com.flowtivo.tinfirm.shared.api.model.AgentTestCaseCreateRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentTestCaseList;
import com.flowtivo.tinfirm.shared.api.model.AgentTestCaseUpdateRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentTestComparison;
import com.flowtivo.tinfirm.shared.api.model.AgentTestList;
import com.flowtivo.tinfirm.shared.api.model.AgentTestMarkRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentTestStartRequest;

/** The test cases of an agent and their tests (ADR-0138). */
@RestController
class AgentTestsController implements AgentTestsApi {

    private final AgentTests tests;

    AgentTestsController(AgentTests tests) {
        this.tests = tests;
    }

    @Override
    public ResponseEntity<AgentTestCaseList> listAgentTestCases(UUID companyId, UUID agentId) {
        return ResponseEntity.ok(tests.cases(companyId, agentId));
    }

    @Override
    public ResponseEntity<AgentTestCase> createAgentTestCase(UUID companyId, UUID agentId,
            AgentTestCaseCreateRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(tests.save(companyId, agentId, request));
    }

    @Override
    public ResponseEntity<AgentTestCase> updateAgentTestCase(UUID companyId, UUID agentId, UUID testCaseId,
            AgentTestCaseUpdateRequest request) {
        return ResponseEntity.ok(tests.change(companyId, agentId, testCaseId, request));
    }

    @Override
    public ResponseEntity<Void> deleteAgentTestCase(UUID companyId, UUID agentId, UUID testCaseId) {
        tests.delete(companyId, agentId, testCaseId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<AgentTestList> listAgentTests(UUID companyId, UUID agentId, @Nullable UUID batchId) {
        return ResponseEntity.ok(tests.list(companyId, agentId, batchId));
    }

    @Override
    public ResponseEntity<AgentTestBatch> startAgentTests(UUID companyId, UUID agentId,
            AgentTestStartRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(tests.start(companyId, agentId, request));
    }

    @Override
    public ResponseEntity<AgentTestComparison> getAgentTest(UUID companyId, UUID agentId, UUID testId) {
        return ResponseEntity.ok(tests.result(companyId, agentId, testId));
    }

    @Override
    public ResponseEntity<AgentTest> markAgentTest(UUID companyId, UUID agentId, UUID testId,
            AgentTestMarkRequest request) {
        return ResponseEntity.ok(tests.mark(companyId, agentId, testId, request.getMark()));
    }
}
