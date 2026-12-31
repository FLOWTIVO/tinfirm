package com.flowtivo.tinfirm.conversation.internal;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.run.TurnEnded;

/**
 * A test ends with its turn (ADR-0138, decision 4), so that retention counts from then and nothing is left open: at the
 * turn's end in its transaction, unless the turn waits for its tester (a question, an account) or is to be told what
 * they decided meanwhile. The turn that tells it ends the test then.
 */
@Component
class TestTurnEnd implements TurnEndHook {

    private final ObjectProvider<ConversationService> conversations;

    private final DecisionReads decisions;

    private final BindingStore bindings;

    TestTurnEnd(ObjectProvider<ConversationService> conversations, DecisionReads decisions, BindingStore bindings) {
        this.conversations = conversations;
        this.decisions = decisions;
        this.bindings = bindings;
    }

    @Override
    public void turnEnded(ConversationInfo conversation, TurnEnded.TurnEnd end) {
        if (conversation.test() && conversation.open() && !(end.status() == RunStatus.SUCCEEDED
                && goesOn(conversation))) {
            conversations.getObject().end(conversation, ConversationInfo.EndedReason.TEST_DONE, null);
        }
    }

    private boolean goesOn(ConversationInfo conversation) {
        return !decisions.open(conversation.companyId(), conversation.id()).isEmpty()
                || decisions.decidedUntold(conversation.companyId(), conversation.id())
                || bindings.settledCallsUntold(conversation.companyId(), conversation.id())
                || bindings.ofConversation(conversation.companyId(), conversation.id())
                    .stream()
                    .anyMatch(row -> row.info().waiting() && row.parkedCalls() > 0);
    }
}
