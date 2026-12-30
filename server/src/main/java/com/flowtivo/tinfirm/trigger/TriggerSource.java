package com.flowtivo.tinfirm.trigger;

/**
 * Where a trigger's firings come from (the package 4 contract, §3.1, open point 5): a company tracker system
 * ({@code JIRA_DC}, {@code JIRA_CLOUD}, {@code GITHUB}, {@code GITLAB}, {@code LINEAR}, {@code BITBUCKET_CLOUD},
 * {@code BITBUCKET_DC}), polled with the source account; or a schedule, without a system. Package 5 adds a chat system's channels ({@code CHANNEL}: mentions of its
 * bot) and a webhook's deliveries ({@code WEBHOOK}), neither with a row on its source; ADR-0129 a feed's new items
 * ({@code FEED}), each a delivery of its {@code FEED} system.
 */
public enum TriggerSource {
    TRACKER, SCHEDULE, CHANNEL, WEBHOOK, FEED;

    /**
     * Whether it fires on its system's deliveries (ADR-0129): a webhook's, and a feed's new items. Both take
     * {@code webhookConditions} on the delivery's body, start conversations of the place {@code WEBHOOK}, and are
     * fired by the same code; they differ in their system's kind and their events.
     */
    public boolean delivered() {
        return this == WEBHOOK || this == FEED;
    }

    /**
     * Whether anyone may write to the source: a tracker, a chat's channels, a webhook, a feed; every source but a
     * schedule (the security review of 2026-10-27, D2; ADR-0113, decision 4).
     */
    public boolean openToWriters() {
        return this != SCHEDULE;
    }
}
