package com.flowtivo.tinfirm.trigger.internal;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.id.Ids;
import com.flowtivo.tinfirm.shared.security.Sha256;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.system.WebhookSystems;
import com.flowtivo.tinfirm.trigger.TriggerInfo;

import tools.jackson.databind.JsonNode;

/**
 * A verified webhook delivery, in one transaction of its company (the package 5 contract, §5.12): stored once
 * ({@code webhook_delivery}, {@code ON CONFLICT DO NOTHING}: a known id does nothing more, nor does a
 * {@code BODY_SIGNATURE} body that came before under another id, which its signature does not cover: ADR-0136),
 * then mapped and fired: each live {@code WEBHOOK} trigger of the system, in the order of their ids (the lock order),
 * whose events and conditions match it ({@link WebhookFirings}). The delivery records what it did: {@code FIRED} with
 * the firings that started or continued a conversation, {@code NO_TRIGGER} when none did (none matched, or those that
 * matched were paused, waited, or skipped), {@code MAPPING_FAILED} with the reason.
 */
@Component
class WebhookReceiver {

    private final WebhookStore store;

    private final TriggerStore triggers;

    private final WebhookFirings firings;

    private final SystemTransactions transactions;

    WebhookReceiver(WebhookStore store, TriggerStore triggers, WebhookFirings firings,
            SystemTransactions transactions) {
        this.store = store;
        this.triggers = triggers;
        this.firings = firings;
        this.transactions = transactions;
    }

    /** What became of a delivery. */
    sealed interface Received {

        /** Its id, or its signed body, is known for the system already: nothing more was done (C3, ADR-0136). */
        record Duplicate() implements Received {
        }

        /** Stored, mapped and fired: how many triggers took it. */
        record Accepted(UUID id, int firings) implements Received {
        }
    }

    /**
     * Stores, maps and fires the delivery.
     *
     * @param mapping    what the mapping read from the body, or why it could not
     * @param deliveryId the delivery's id: its header's, else the mapped one, else the SHA-256 of the body
     * @param signedAt   a {@code STANDARD} delivery's {@code webhook-timestamp}, or the time in a {@code BODY_SIGNATURE}
     *                   one's body
     */
    Received receive(WebhookSystems.WebhookSystem system, WebhookMapping.Result mapping, String deliveryId,
            @Nullable Instant signedAt, Instant receivedAt, String raw, int bytes, JsonNode body) {
        return receive(system, mapping, deliveryId, signedAt, receivedAt, raw, bytes, body, null);
    }

    /**
     * Stores, maps and fires the delivery, as {@link #receive(WebhookSystems.WebhookSystem, WebhookMapping.Result,
     * String, Instant, Instant, String, int, JsonNode)}, for the triggers armed by then.
     *
     * @param armedBy a feed's item (ADR-0129): the read before the one that found it, since when the item may have
     *                been in the feed. A trigger armed after it (created, resumed, or its company's stop lifted
     *                meanwhile: T16) does not fire, as a tracker's change before {@code armed_at} does not. Null for
     *                a posted delivery, which happens as it arrives.
     */
    Received receive(WebhookSystems.WebhookSystem system, WebhookMapping.Result mapping, String deliveryId,
            @Nullable Instant signedAt, Instant receivedAt, String raw, int bytes, JsonNode body,
            @Nullable Instant armedBy) {
        UUID companyId = system.companyId();
        byte[] signedBody = system.scheme() == WebhookSystems.Scheme.BODY_SIGNATURE ? Sha256.of(raw) : null;
        return transactions.inCompany(companyId, () -> {
            UUID id = store.insert(Ids.newId(), companyId, system.id(), deliveryId, signedAt, receivedAt, raw, bytes,
                    signedBody)
                .orElse(null);
            if (id == null) {
                return new Received.Duplicate();
            }
            if (mapping instanceof WebhookMapping.Result.Failed failed) {
                store.finish(companyId, id, "MAPPING_FAILED", null, null, 0, failed.reason());
                return new Received.Accepted(id, 0);
            }
            WebhookMapping.Mapped mapped = ((WebhookMapping.Result.Read) mapping).mapped();
            WebhookFirings.Delivery delivery = new WebhookFirings.Delivery(id, deliveryId, system, receivedAt, mapped,
                    raw);
            int took = 0;
            for (TriggerInfo trigger : webhookTriggers(companyId, system.id())) {
                if (armedBy != null && trigger.armedAt().isAfter(armedBy)) {
                    continue;
                }
                List<WebhookCondition> conditions = triggers.webhookConditions(companyId, trigger.id());
                if (WebhookMapping.matches(trigger, conditions, mapped, body)
                        && firings.fire(trigger, delivery).took()) {
                    took++;
                }
            }
            store.finish(companyId, id, took > 0 ? "FIRED" : "NO_TRIGGER", mapped.event(), mapped.subjectKey(), took,
                    null);
            return new Received.Accepted(id, took);
        });
    }

    /** The system's live webhook triggers, or a feed's feed triggers (ADR-0129), in the order of their ids. */
    List<TriggerInfo> webhookTriggers(UUID companyId, UUID systemId) {
        return triggers.liveOnSystem(companyId, systemId).stream()
            .filter(trigger -> trigger.source().delivered() && systemId.equals(trigger.systemId()))
            .toList();
    }
}
