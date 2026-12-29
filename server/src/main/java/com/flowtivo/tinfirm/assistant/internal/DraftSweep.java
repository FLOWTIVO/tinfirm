package com.flowtivo.tinfirm.assistant.internal;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * Deletes the drafts of the Setup assistant (ADR-0127) and of people's AI clients (ADR-0132) {@value #DAYS} days after
 * their proposal, applied, discarded or not, and at once those of a conversation whose content the retention purged or
 * erased: a draft holds what the conversation said. A draft's change, once applied, is the object's own and stays. The worker sweeps every hour.
 */
@Component
class DraftSweep {

    private static final Logger log = LoggerFactory.getLogger(DraftSweep.class);

    static final int DAYS = 30;

    private final DraftStore store;

    private final SystemTransactions transactions;

    private final TimeSource time;

    private final boolean worker;

    DraftSweep(DraftStore store, SystemTransactions transactions, TimeSource time, TinfirmProperties tinfirm) {
        this.store = store;
        this.transactions = transactions;
        this.time = time;
        this.worker = tinfirm.hasRole(TinfirmProperties.WORKER_ROLE);
    }

    @Scheduled(fixedDelayString = "${tinfirm.assistant.sweep-interval:PT1H}",
            initialDelayString = "${tinfirm.assistant.sweep-initial-delay:PT10M}")
    void scheduledSweep() {
        if (worker) {
            sweep();
        }
    }

    /** Sweeps every company as of now; answers how many drafts it deleted. */
    int sweep() {
        Instant before = time.now().minus(Duration.ofDays(DAYS));
        int deleted = 0;
        for (UUID companyId : transactions.unscoped(store::companies)) {
            try {
                deleted += transactions.inCompany(companyId, () -> store.sweep(companyId, before));
            }
            catch (RuntimeException ex) {
                log.warn("The sweep of the drafts of company {} failed", companyId, ex);
            }
        }
        return deleted;
    }
}
