package com.flowtivo.tinfirm.conversation.internal;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.ConversationInfo;

/**
 * What starts a test (ADR-0138, decision 2): the words of the first turn it repeats, read where they are kept, or those
 * written for it. For the test's prompt, which gives them the place they had there (a person's message is the request;
 * a trigger's event is its request and its subject, other people's words), and for the pages, as one text. In the
 * caller's transaction and tenant context.
 */
@Component
class TestRequests {

    private final ConversationStore conversations;

    private final AgentTestStore tests;

    private final TriggerPorts triggers;

    TestRequests(ConversationStore conversations, AgentTestStore tests, TriggerPorts triggers) {
        this.conversations = conversations;
        this.tests = tests;
        this.triggers = triggers;
    }

    /**
     * A start's words.
     *
     * @param messages the person's messages; empty for a trigger's
     * @param trigger  the trigger's conversation it repeats; null for a person's or a written request
     * @param request  what the trigger's firing asked
     * @param subject  the summary of the firing's subject: other people's words
     * @param runId    the turn it repeats; null for a written request
     */
    record Words(List<String> messages, @Nullable ConversationInfo trigger, @Nullable String request,
            @Nullable String subject, @Nullable UUID runId) {

        static final Words GONE = new Words(List.of(), null, null, null, null);

        /** They were removed, by retention or an erasure. */
        boolean gone() {
            return messages.isEmpty() && request == null;
        }

        /** As one text, for a page. */
        String text() {
            return gone() ? ConversationStore.PURGED_BODY
                    : Stream.concat(messages.stream(), Stream.of(request, subject))
                        .filter(text -> text != null && !text.isBlank())
                        .collect(Collectors.joining("\n\n"));
        }
    }

    Words of(UUID companyId, AgentTestStore.Start start) {
        AgentTestStore.Source source = start.source();
        if (source == null) {
            return start.request() == null ? Words.GONE
                    : new Words(List.of(start.request()), null, null, null, null);
        }
        ConversationStore.ConversationRow row = conversations.find(companyId, source.conversationId()).orElse(null);
        if (row == null || row.contentPurgedAt() != null || row.erasedAt() != null) {
            return Words.GONE;
        }
        if (!row.info().triggered()) {
            // A retry since then took the messages over.
            UUID run = conversations.runOfFirstMessage(companyId, row.id()).orElse(source.runId());
            List<ConversationStore.MessageRow> said = conversations.messagesOfRun(companyId, run);
            return said.stream().anyMatch(message -> message.purgedAt() != null) ? Words.GONE
                    : new Words(said.stream().map(ConversationStore.MessageRow::body).toList(), null, null, null, run);
        }
        return triggers.request(companyId, source.runId())
            .map(request -> new Words(List.of(), row.info(), request,
                    triggers.subject(companyId, row.id(), source.runId()).orElse(null), source.runId()))
            .orElse(Words.GONE);
    }

    /** What started the test; empty for a conversation that is no test. */
    Optional<Words> ofTest(ConversationInfo conversation) {
        return !conversation.test() ? Optional.empty()
                : tests.find(conversation.companyId(), conversation.id())
                    .map(test -> of(conversation.companyId(), test.start()));
    }
}
