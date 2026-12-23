package com.flowtivo.tinfirm.conversation.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;

/** A message of an outside identity that is to be erased, which the prompts of runs may have quoted. */
record QuotedMessage(UUID id, UUID conversationId, Instant createdAt) {

    /** The columns a query of them selects, of {@code message m}. */
    static final String COLUMNS = "m.id, m.conversation_id, m.created_at";

    static QuotedMessage of(ResultSet rs, int row) throws SQLException {
        return new QuotedMessage(rs.getObject("id", UUID.class), rs.getObject("conversation_id", UUID.class),
                instant(rs, "created_at"));
    }

    /** The runs whose prompts may have quoted the messages: each conversation's from its first such message on. */
    static Set<UUID> runsQuoting(JdbcClient jdbc, UUID companyId, List<QuotedMessage> messages) {
        Map<UUID, Instant> first = new LinkedHashMap<>();
        messages.forEach(message -> first.merge(message.conversationId(), message.createdAt(),
                (a, b) -> a.isBefore(b) ? a : b));
        Set<UUID> runs = new HashSet<>();
        first.forEach((conversationId, since) -> runs.addAll(jdbc.sql("""
                SELECT id FROM run WHERE company_id = ? AND conversation_id = ? AND created_at >= ?""")
            .params(companyId, conversationId, ts(since))
            .query(UUID.class)
            .list()));
        return runs;
    }
}
