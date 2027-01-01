package com.flowtivo.tinfirm.conversation.internal;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import lombok.RequiredArgsConstructor;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.shared.api.model.ConversationLastLine;
import com.flowtivo.tinfirm.shared.api.model.ConversationLastLineKind;
import com.flowtivo.tinfirm.shared.text.Markdown;
import com.flowtivo.tinfirm.shared.text.Texts;

/**
 * What was said last in each conversation of a list ({@code ConversationSummary.lastLine}, ADR-0145), in one line: the
 * oldest open question or approval, else the newest message of the agent or a person. The caller passes only the
 * conversations whose content the reader sees in the list ({@link ConversationService#list}).
 */
@Component
@RequiredArgsConstructor
class LastLines {

    /** The longest line; the contract's {@code maxLength}. */
    static final int MAX = 160;

    /** What is read of a message: enough for a line also when a heading, code or a table comes first. */
    private static final int READ = 2_000;

    private final ConversationStore store;

    private final DecisionStore decisions;

    Map<UUID, ConversationLastLine> of(UUID companyId, Collection<ConversationStore.ConversationRow> rows) {
        if (rows.isEmpty()) {
            return Map.of();
        }
        Map<UUID, ConversationInfo> conversations = rows.stream()
            .collect(Collectors.toMap(ConversationStore.ConversationRow::id, ConversationStore.ConversationRow::info));
        Map<UUID, ConversationLastLine> lines = new HashMap<>();
        for (ConversationStore.MessageRow message : store.lastMessages(companyId, conversations.keySet(), READ)) {
            boolean answer = "AGENT".equals(message.kind());
            // The first message is the conversation's title already.
            if (message.purgedAt() == null && (answer || conversations.get(message.conversationId()).turnCount() > 1)) {
                put(lines, message.conversationId(),
                        answer ? ConversationLastLineKind.ANSWER : ConversationLastLineKind.MESSAGE,
                        Markdown.oneLine(message.body()));
            }
        }
        List<UUID> open = conversations.values().stream()
            .filter(ConversationInfo::open)
            .map(ConversationInfo::id)
            .toList();
        for (DecisionStore.DecisionRow decision : decisions.oldestOpen(open)) {
            boolean question = decision.kind() == DecisionStore.Kind.QUESTION;
            put(lines, decision.conversationId(),
                    question ? ConversationLastLineKind.QUESTION : ConversationLastLineKind.APPROVAL,
                    question ? decision.question() != null ? Markdown.oneLine(decision.question()) : null
                            : wants(decision.requireSubject()));
        }
        return lines;
    }

    private static void put(Map<UUID, ConversationLastLine> lines, UUID conversationId, ConversationLastLineKind kind,
            @Nullable String text) {
        String line = Texts.stripToNull(text);
        if (line != null) {
            lines.put(conversationId, new ConversationLastLine(kind, Texts.ellipsis(line, MAX)));
        }
    }

    /** What an approval would allow, as its card in the conversation says it. */
    private static String wants(DecisionSubject subject) {
        return switch (subject.type()) {
            case TOOL_CALL -> "Wants to " + (subject.what() != null ? subject.what() : "call " + subject.tool());
            case REPOSITORY -> "Wants a repository";
            case HOST -> "Wants to reach " + subject.host();
            case CHANGE_REQUEST -> "Wants to open a change request";
            case RESULT -> "Its result waits for a review";
        };
    }
}
