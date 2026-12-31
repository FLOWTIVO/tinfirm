package com.flowtivo.tinfirm.audit.internal;

import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * A chain's events after a known one, up to its head, each checked against the one before it (ADR-0010).
 *
 * @param checked         how many events there were
 * @param firstInvalidSeq the first event that does not verify: a changed one, a broken link, a gap, or a head that
 *                        points past the last event or at another hash; null when all of them do
 */
record ChainWalk(long checked, @Nullable Long firstInvalidSeq) {

    private static final int BATCH_SIZE = 500;

    /** Walks the chain from the event after {@code fromSeq}, whose hash is {@code fromHash}, to {@code head}. */
    static ChainWalk of(AuditEventStore events, @Nullable UUID companyId, long fromSeq, String fromHash,
            ChainHead head) {
        String previousHash = fromHash;
        long expectedSeq = fromSeq + 1;
        long checked = 0;
        Long firstInvalid = null;
        List<StoredAuditEvent> batch;
        do {
            batch = events.chainSlice(companyId, expectedSeq - 1, head.lastSeq(), BATCH_SIZE);
            for (StoredAuditEvent event : batch) {
                checked++;
                if (firstInvalid == null) {
                    if (event.seq() != expectedSeq) {
                        firstInvalid = expectedSeq;
                    }
                    else if (!event.prevHash().equals(previousHash) || !event.hash()
                        .equals(AuditCanonicalForm.hash(event.prevHash(), AuditCanonicalForm.canonical(event.content())))) {
                        firstInvalid = event.seq();
                    }
                }
                previousHash = event.hash();
                expectedSeq = event.seq() + 1;
            }
        }
        while (batch.size() == BATCH_SIZE);

        long lastSeq = expectedSeq - 1;
        if (firstInvalid == null) {
            if (lastSeq != head.lastSeq()) {
                firstInvalid = lastSeq + 1;
            }
            else if (!previousHash.equals(head.lastHash())) {
                firstInvalid = Math.max(lastSeq, 1);
            }
        }
        return new ChainWalk(checked, firstInvalid);
    }
}
