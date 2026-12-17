package com.flowtivo.tinfirm.trigger.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.trigger.OutboxCause;
import com.flowtivo.tinfirm.trigger.OutboxKind;
import com.flowtivo.tinfirm.trigger.PlaceWriter;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Whether a write-back's comment is on its issue, from a read that does not say how many comments it has. */
class TrackerWriterCommentTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Instant QUEUED = Instant.parse("2026-12-16T10:00:00Z");

    private static PlaceWriter.Row row() {
        return new PlaceWriter.Row(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), null,
                "acme/shop#1", 1, OutboxKind.COMMENT, OutboxCause.RESULT, null, null, null, null, null, "Done.", null,
                null, 1, true, QUEUED, null);
    }

    private static JsonNode subject(String json) {
        return JSON.readTree(json);
    }

    @Test
    void aReadWithoutACommentCountWhoseCommentsAreAllNewerIsNoProofThatTheCommentIsAbsent() {
        JsonNode subject = subject("""
                {"comments": [{"id": "2", "created": "2026-12-16T11:00:00Z", "body": "Another comment"}]}""");
        assertThatThrownBy(() -> TrackerWriter.comment(row(), SystemKind.GITHUB, subject))
            .isInstanceOf(PlaceWriter.Unknown.class)
            .hasMessageContaining("1 of an unknown number");
    }

    @Test
    void aReadWithoutCommentsOrACountIsNoProofThatTheCommentIsAbsent() {
        assertThatThrownBy(() -> TrackerWriter.comment(row(), SystemKind.GITHUB, subject("{}")))
            .isInstanceOf(PlaceWriter.Unknown.class);
        assertThatThrownBy(() -> TrackerWriter.comment(row(), SystemKind.GITHUB, subject("{\"commentTotal\": -1}")))
            .isInstanceOf(PlaceWriter.Unknown.class);
    }

    @Test
    void aReadWithoutACommentCountWhoseCommentsReachBackShowsTheCommentAbsent() {
        JsonNode subject = subject("""
                {"comments": [{"id": "1", "created": "2026-12-16T09:00:00Z", "body": "Older"},
                              {"id": "2", "created": "2026-12-16T11:00:00Z", "body": "Another comment"}]}""");
        assertThat(TrackerWriter.comment(row(), SystemKind.GITHUB, subject)).isEmpty();
    }

    @Test
    void anIssueWithNoCommentsShowsTheCommentAbsent() {
        assertThat(TrackerWriter.comment(row(), SystemKind.GITHUB, subject("{\"commentTotal\": 0}"))).isEmpty();
        assertThat(TrackerWriter.comment(row(), SystemKind.GITHUB,
                subject("{\"comments\": [], \"commentTotal\": 0}"))).isEmpty();
    }
}
