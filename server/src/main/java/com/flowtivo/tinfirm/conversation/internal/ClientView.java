package com.flowtivo.tinfirm.conversation.internal;

import com.flowtivo.tinfirm.conversation.ConversationCommands.Submitted;
import com.flowtivo.tinfirm.conversation.ConversationView;
import com.flowtivo.tinfirm.shared.api.model.Conversation;
import com.flowtivo.tinfirm.shared.api.model.Decision;
import com.flowtivo.tinfirm.shared.api.model.DecisionPage;

/**
 * What a decision says through a person's AI client that it says otherwise in the app. A client takes no approval
 * back: an approval that needs two approvers is decided in Tinfirm only ({@code DECIDE_IN_APP}, ADR-0124, decision 6),
 * so {@code mayTakeBack} is false there, in every answer that carries a decision. Whose approval is whose
 * ({@code approvals[].mine}) stays: it offers nothing.
 */
final class ClientView {

    private ClientView() {
    }

    static Decision of(ConversationView view, Decision decision) {
        if (view == ConversationView.CLIENT && Boolean.TRUE.equals(decision.getMayTakeBack())) {
            decision.mayTakeBack(false);
        }
        return decision;
    }

    static DecisionPage of(ConversationView view, DecisionPage page) {
        page.getItems().forEach(decision -> of(view, decision));
        return page;
    }

    static Conversation of(ConversationView view, Conversation conversation) {
        if (conversation.getDecisions() != null) {
            conversation.getDecisions().forEach(decision -> of(view, decision));
        }
        return conversation;
    }

    static Submitted<Conversation> ofConversation(ConversationView view, Submitted<Conversation> submitted) {
        of(view, submitted.body());
        return submitted;
    }

    static Submitted<Decision> ofDecision(ConversationView view, Submitted<Decision> submitted) {
        of(view, submitted.body());
        return submitted;
    }
}
