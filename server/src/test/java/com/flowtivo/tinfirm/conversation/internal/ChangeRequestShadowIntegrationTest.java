package com.flowtivo.tinfirm.conversation.internal;

import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.model.ModelAccessChoice;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.run.TurnEnded;
import com.flowtivo.tinfirm.run.TurnReason;
import com.flowtivo.tinfirm.support.GitHubStub;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestRuns;
import com.flowtivo.tinfirm.support.TestTriggers;

/**
 * A change request in a shadow conversation (ADR-0126, decisions 4 and 6): a branch that was pushed before its trigger
 * entered shadow mode gets no change request and no approval for one, under {@code ASK} and {@code ALLOW} alike; what
 * would have been opened is a proposal {@code CHANGE_REQUEST}, once per run and repository. And the gate itself: an
 * opening that reaches {@code ConversationBindings.use} after the switch is held, recorded as the same proposal and
 * said nowhere as a failure. TEST FIXTURE ONLY: tokens are test values.
 */
class ChangeRequestShadowIntegrationTest extends ChangeRequestTestBench {

    @Test
    void underAskNoApprovalIsRaisedAndTheChangeRequestIsAProposal() {
        Host host = codeHost("ASK");
        Bound bound = shadow(host);
        opens(host, "shop", 12);

        UUID runId = pushedTurn(host, bound);

        assertThat(column(host.bench(), "SELECT id FROM decision WHERE conversation_id = ?",
                bound.conversation().id())).isEmpty();
        assertThat(proposals(host, bound)).singleElement().satisfies(proposal -> {
            assertThat(proposal.get("origin")).isEqualTo("CHANGE_REQUEST");
            assertThat(proposal.get("tool")).isEqualTo("open_change_request");
            assertThat(proposal.get("run_id")).isEqualTo(runId);
            assertThat(proposal.get("system_id")).isEqualTo(host.systemId());
            assertThat(proposal.get("account_id")).isEqualTo(host.accountId());
            assertThat(proposal.get("summary")).isEqualTo("Open a pull request of `agent/" + bound.conversation().key()
                    + "` in `shop`");
        });
        GitHubStub.server().verify(0, postRequestedFor(urlEqualTo(host.pulls("shop"))));
        assertThat(messages(host, bound)).isEmpty();
    }

    @Test
    void underAllowNothingIsOpenedAndTheChangeRequestIsAProposal() {
        Host host = codeHost("ALLOW");
        Bound bound = shadow(host);
        opens(host, "shop", 12);

        pushedTurn(host, bound);

        assertThat(proposals(host, bound)).extracting(proposal -> proposal.get("origin"))
            .containsExactly("CHANGE_REQUEST");
        GitHubStub.server().verify(0, postRequestedFor(urlEqualTo(host.pulls("shop"))));
        assertThat(column(host.bench(), "SELECT output_id FROM run_change_request WHERE conversation_id = ?",
                bound.conversation().id())).isEmpty();
    }

    @Test
    void anOpeningThatReachesTheGateAfterTheSwitchIsHeldAndRecordedOnce() {
        Host host = codeHost("ALLOW");
        Bound bound = triggered(host);
        opens(host, "shop", 12);
        // The turn pushed while its conversation was live; its trigger enters shadow mode before the opening runs.
        UUID runId = liveRunThatPushed(host, bound);
        intoShadow(host, bound);

        assertThat(opener.open(host.bench().companyId(), bound.conversation().id(), runId, host.shopId()))
            .isEqualTo(ChangeRequestOpener.Outcome.SKIPPED);
        // Safe to repeat: the proposal is recorded once.
        opener.open(host.bench().companyId(), bound.conversation().id(), runId, host.shopId());

        assertThat(proposals(host, bound)).singleElement().satisfies(proposal -> {
            assertThat(proposal.get("origin")).isEqualTo("CHANGE_REQUEST");
            assertThat(proposal.get("run_id")).isEqualTo(runId);
            assertThat(proposal.get("account_id")).isEqualTo(host.accountId());
        });
        GitHubStub.server().verify(0, postRequestedFor(urlEqualTo(host.pulls("shop"))));
        // Not a failure: no "Tinfirm did not open" in the conversation.
        assertThat(messages(host, bound)).isEmpty();
    }

    /** A trigger's conversation bound on the code host, in shadow mode. */
    private Bound shadow(Host host) {
        Bound bound = triggered(host);
        intoShadow(host, bound);
        return bound;
    }

    /** A live trigger's open conversation, bound to its author's account on the code host. */
    private Bound triggered(Host host) {
        UUID companyId = host.bench().companyId();
        UUID author = host.bench().personPrincipalId();
        UUID triggerId = TestTriggers.schedule(companyId, host.bench().agentId(), author, author);
        UUID conversationId = UUID.randomUUID();
        String key = "shadow-" + conversationId.toString().substring(0, 8);
        TestTriggers.conversation(companyId, conversationId, key, triggerId, host.bench().agentId(), author, author);
        // A trigger's conversation binds its trigger's account, FIXED.
        UUID bindingId = UUID.randomUUID();
        update(host.bench(), """
                INSERT INTO conversation_binding (id, company_id, conversation_id, system_id, state, how, account_id,
                                                  holder_principal_id, external_id, bound_at, created_at, updated_at)
                SELECT ?, ?, ?, ?, 'BOUND', 'FIXED', a.id, a.principal_id, a.external_id, now(), now(), now()
                  FROM account a WHERE a.id = ?""", bindingId, companyId, conversationId, host.systemId(),
                host.accountId());
        return new Bound(new Conversation(conversationId, key), bindingId);
    }

    /** The conversation's trigger enters shadow mode, as the switch does: the trigger and its open conversation. */
    private void intoShadow(Host host, Bound bound) {
        update(host.bench(), """
                UPDATE trigger SET shadow = true
                 WHERE id = (SELECT trigger_id FROM conversation WHERE id = ?)""", bound.conversation().id());
        update(host.bench(), "UPDATE conversation SET shadow = true WHERE id = ?", bound.conversation().id());
    }

    /** A run of the trigger's conversation that ended after pushing the branch, as rows; no turn's end yet. */
    private UUID liveRunThatPushed(Host host, Bound bound) {
        UUID companyId = host.bench().companyId();
        UUID author = host.bench().personPrincipalId();
        UUID runId = UUID.randomUUID();
        UUID triggerId = (UUID) column(host.bench(), "SELECT trigger_id FROM conversation WHERE id = ?",
                bound.conversation().id()).getFirst();
        TestRuns.ofTrigger(companyId, runId, bound.conversation().id(), bound.conversation().key(),
                host.bench().agentId(), triggerId, author, author, "SUCCEEDED");
        update(host.bench(), """
                INSERT INTO run_repository (run_id, company_id, position, repository_id, system_id, binding_id, name,
                                            dir, read_only, pushed, head_sha, commits)
                VALUES (?, ?, 0, ?, ?, ?, 'shop', 'shop', false, true, 'abc123', 2)""", runId, companyId,
                host.shopId(), host.systemId(), bound.bindingId());
        return runId;
    }

    /** The turn's end of such a run, handed to {@link OutputTurnEnd} as part 1 does: the run. */
    private UUID pushedTurn(Host host, Bound bound) {
        UUID runId = liveRunThatPushed(host, bound);
        UUID author = host.bench().personPrincipalId();
        TurnEnded.TurnEnd end = new TurnEnded.TurnEnd(host.bench().companyId(), runId, bound.conversation().id(),
                host.bench().agentId(), TurnReason.FIRST, 1, author, author, ModelAccessChoice.BUDGET,
                RunStatus.SUCCEEDED, null, null, "Fixed the totals.", null, null,
                List.of(new TurnEnded.RepositoryResult(host.shopId(), host.systemId(), bound.bindingId(), "shop",
                        "agent/" + bound.conversation().key(), false, true, "abc123", 2)),
                List.of(), null);
        transactions.runInCompany(host.bench().companyId(),
                () -> turnEnd.turnEnded(conversationInfo(host.bench(), bound.conversation()), end));
        return runId;
    }

    private static List<Map<String, Object>> proposals(Host host, Bound bound) {
        try (TenantSql sql = TenantSql.in(host.bench().companyId())) {
            return sql.rows("""
                    SELECT origin, tool, run_id, system_id, account_id, summary FROM conversation_proposal
                     WHERE conversation_id = ? ORDER BY created_at""", bound.conversation().id());
        }
        catch (SQLException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
