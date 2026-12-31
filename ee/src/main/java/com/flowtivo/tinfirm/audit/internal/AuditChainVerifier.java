package com.flowtivo.tinfirm.audit.internal;

import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import lombok.RequiredArgsConstructor;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.api.model.AuditCheckpointHead;
import com.flowtivo.tinfirm.shared.api.model.AuditVerification;

/**
 * Recomputes a chain from its first event and reports the first position that does not verify: a changed event
 * (hash mismatch), a broken link (prevHash mismatch), a missing event (gap in seq), or missing events at the end
 * (the head points past the last event).
 * <p>
 * The head is read first and only events up to it are checked, so events appended during verification do not
 * cause false alarms. The caller must be able to read the chain (company context or instance admin). Where the anchor
 * is in force (ADR-0111), the chain must also agree with the latest checkpoint outside the database that names it.
 */
@Component
@RequiredArgsConstructor
class AuditChainVerifier {

    private final AuditEventStore store;

    private final AuditAnchors anchors;

    AuditVerification verify(@Nullable UUID companyId) {
        ChainHead head = store.head(companyId).orElse(new ChainHead(0, AuditCanonicalForm.GENESIS_HASH));

        ChainWalk walk = ChainWalk.of(store, companyId, 0, AuditCanonicalForm.GENESIS_HASH, head);
        Long firstInvalid = walk.firstInvalidSeq();

        // ADR-0111: the chain must also agree with the latest checkpoint outside the database that names it, which a
        // chain recomputed by whoever could write the database does not.
        Optional<AuditAnchors.Mismatch> mismatch = anchors.compare(companyId);
        if (mismatch.isPresent()) {
            firstInvalid = firstInvalid == null ? mismatch.get().seq() : Math.min(firstInvalid, mismatch.get().seq());
        }
        AuditVerification verification = new AuditVerification(firstInvalid == null, walk.checked())
            .firstInvalidSeq(firstInvalid);
        anchors.anchored(companyId, null).ifPresent(anchored -> verification.checkpoint(new AuditCheckpointHead(
                anchored.checkpoint(), anchored.issuedAt().atOffset(ZoneOffset.UTC), anchored.keyId(), anchored.seq(),
                anchored.hash())));
        return verification;
    }
}
