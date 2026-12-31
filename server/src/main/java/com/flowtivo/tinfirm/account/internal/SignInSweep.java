package com.flowtivo.tinfirm.account.internal;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.shared.time.TimeSource;

/** Sweeps the sign-ins nobody completed, ten minutes after they expired at the latest. */
@Component
@RequiredArgsConstructor
@Slf4j
class SignInSweep {

    private final SignInStore signIns;

    private final TimeSource time;

    @Scheduled(fixedDelayString = "PT10M", initialDelayString = "PT1M")
    @Transactional
    public void sweep() {
        int swept = signIns.deleteExpired(time.now());
        if (swept > 0) {
            log.info("Swept {} expired sign-ins", swept);
        }
    }
}
