package com.flowtivo.tinfirm.notification.internal;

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
 * Deletes the notifications (ADR-0133) {@value NotificationInbox#DAYS} days after they were sent, with their deliveries,
 * and at once those of a conversation whose content the retention purged or erased; and the codes that ended unused.
 * The worker sweeps every hour.
 */
@Component
class NotificationSweep {

    private static final Logger log = LoggerFactory.getLogger(NotificationSweep.class);

    private final NotificationStore store;

    private final ChannelStore channels;

    private final SystemTransactions transactions;

    private final TimeSource time;

    private final boolean worker;

    NotificationSweep(NotificationStore store, ChannelStore channels, SystemTransactions transactions, TimeSource time,
            TinfirmProperties tinfirm) {
        this.store = store;
        this.channels = channels;
        this.transactions = transactions;
        this.time = time;
        this.worker = tinfirm.hasRole(TinfirmProperties.WORKER_ROLE);
    }

    @Scheduled(fixedDelayString = "${tinfirm.notification.sweep-interval:PT1H}",
            initialDelayString = "${tinfirm.notification.sweep-initial-delay:PT11M}")
    void scheduledSweep() {
        if (worker) {
            sweep();
        }
    }

    /** Sweeps every company as of now; answers how many notifications it deleted. */
    int sweep() {
        Instant now = time.now();
        int deleted = 0;
        for (UUID companyId : transactions.unscoped(store::companies)) {
            try {
                deleted += transactions.inCompany(companyId, () -> {
                    channels.deleteEndedLinks(companyId, now);
                    return store.sweep(companyId, now.minus(Duration.ofDays(NotificationInbox.DAYS)));
                });
            }
            catch (RuntimeException ex) {
                log.warn("The sweep of the notifications of company {} failed", companyId, ex);
            }
        }
        return deleted;
    }
}
