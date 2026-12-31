package com.flowtivo.tinfirm.governance.internal;

import java.util.List;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.ConversationWords;
import com.flowtivo.tinfirm.shared.text.Texts;

import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** What an agent was told, as the fields of the object a model judges its step by (ADR-0142). */
record ConversationText(ConversationWords.Words words) {

    /**
     * How much of the words is written.
     *
     * @param messages     how many of the newest messages, beside the first one of a person
     * @param message      how many characters of each
     * @param instructions how many characters of each text of the agent's instructions
     */
    record Cut(int messages, int message, int instructions) {
    }

    /** Everything the words hold. */
    static final Cut WHOLE = new Cut(ConversationWords.NEWEST, ConversationWords.MAX_MESSAGE,
            ConversationWords.MAX_INSTRUCTIONS);

    /** From everything to the least a step can be judged by, for a model that reads little. */
    static final List<Cut> CUTS = List.of(WHOLE, new Cut(10, 2_000, 6_000), new Cut(5, 1_000, 3_000),
            new Cut(2, 500, 1_000));

    void addTo(ObjectNode step, Cut cut) {
        put(step, "agent", words.agentName(), cut.instructions());
        put(step, "instructions", words.instructions(), cut.instructions());
        put(step, "addedInstructions", words.added(), cut.instructions());
        put(step, "triggerInstruction", words.trigger(), cut.instructions());
        ConversationInfo.Subject subject = words.conversation().subject();
        put(step, "about", subject == null ? null
                : subject.title() != null ? subject.key() + ": " + subject.title() : subject.key(),
                cut.instructions());
        ArrayNode messages = step.putArray("messages");
        List<ConversationWords.Said> said = words.said();
        for (int i = 0; i < said.size(); i++) {
            if (i == 0 || i >= said.size() - cut.messages()) {
                messages.addObject().put("from", said.get(i).by().name())
                    .put("text", Texts.ellipsis(said.get(i).text(), cut.message()));
            }
        }
    }

    private static void put(ObjectNode step, String field, @Nullable String text, int max) {
        if (text != null) {
            step.put(field, Texts.ellipsis(text, max));
        }
    }
}
