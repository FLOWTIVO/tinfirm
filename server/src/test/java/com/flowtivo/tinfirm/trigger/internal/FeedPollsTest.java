package com.flowtivo.tinfirm.trigger.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.system.Feeds;

import tools.jackson.databind.node.ObjectNode;

/** A feed's pass without the database (ADR-0129): the order of its new items, their ids and bodies, its waits. */
class FeedPollsTest {

    private static Feeds.Item item(String id, @Nullable Instant published, @Nullable Instant updated) {
        return new Feeds.Item(id, "Title " + id, "https://example.com/" + id, published, updated, null, null,
                List.of());
    }

    @Test
    void newItemsAreDeliveredOldestFirst() {
        Instant at = Instant.parse("2026-12-16T10:00:00Z");
        // Dated: by the date, published else updated.
        assertThat(FeedPolls.oldestFirst(List.of(item("b", at, null), item("c", null, at.plusSeconds(60)),
                item("a", at.minusSeconds(60), null))).stream().map(Feeds.Item::id)).containsExactly("a", "b", "c");
        // One undated: in the reverse of the document's order, the newest first as feeds list them.
        assertThat(FeedPolls.oldestFirst(List.of(item("c", at, null), item("b", null, null), item("a", at, null)))
            .stream()
            .map(Feeds.Item::id)).containsExactly("a", "b", "c");
    }

    @Test
    void anItemsDeliveryIdIsItsIdWhenItFits() {
        assertThat(FeedPolls.deliveryId(item("CVE-2026-0001", null, null))).isEqualTo("CVE-2026-0001");
        assertThat(FeedPolls.deliveryId(item("tag:example.com,2026:entry/1", null, null)))
            .isEqualTo("tag:example.com,2026:entry/1");
        // A space, a character beyond ASCII, more than 200 characters: its SHA-256.
        assertThat(FeedPolls.deliveryId(item("an id with spaces", null, null))).hasSize(64).doesNotContain(" ");
        assertThat(FeedPolls.deliveryId(item("café", null, null))).hasSize(64);
        assertThat(FeedPolls.deliveryId(item("x".repeat(201), null, null))).hasSize(64);
    }

    @Test
    void anItemsBodyHasWhatItSays() {
        Feeds.Item item = new Feeds.Item("CVE-2026-0002", "OpenSSH", "https://cve.example/2",
                Instant.parse("2026-12-15T10:00:00Z"), null, "NVD", "A bypass", List.of("critical", "ssh"));
        ObjectNode body = FeedPolls.body(item, new Feeds.Feed("RSS 2.0", "CVE feed", null, List.of(item)),
                "https://feeds.example/cve.xml");
        assertThat(body.toString()).isEqualTo("{\"id\":\"CVE-2026-0002\",\"title\":\"OpenSSH\",\"link\":"
                + "\"https://cve.example/2\",\"published\":\"2026-12-15T10:00:00Z\",\"author\":\"NVD\",\"summary\":"
                + "\"A bypass\",\"category\":\"critical\",\"categories\":[\"critical\",\"ssh\"],\"feed\":{\"title\":"
                + "\"CVE feed\",\"url\":\"https://feeds.example/cve.xml\"}}");
    }

    @Test
    void failuresWaitLongerUpToHalfAnHourNeverLessThanTheInterval() {
        Duration interval = Duration.ofMinutes(1);
        assertThat(FeedPolls.backoff(1, interval, null)).isEqualTo(Duration.ofMinutes(1));
        assertThat(FeedPolls.backoff(2, interval, null)).isEqualTo(Duration.ofMinutes(2));
        assertThat(FeedPolls.backoff(5, interval, null)).isEqualTo(Duration.ofMinutes(16));
        assertThat(FeedPolls.backoff(6, interval, null)).isEqualTo(Duration.ofMinutes(30));
        assertThat(FeedPolls.backoff(60, interval, null)).isEqualTo(Duration.ofMinutes(30));
        assertThat(FeedPolls.backoff(1, Duration.ofMinutes(5), null)).isEqualTo(Duration.ofMinutes(5));
        assertThat(FeedPolls.backoff(1, interval, Duration.ofMinutes(10))).isEqualTo(Duration.ofMinutes(10));
        assertThat(FeedPolls.backoff(1, interval, Duration.ofHours(5))).isEqualTo(Duration.ofHours(1));
    }
}
