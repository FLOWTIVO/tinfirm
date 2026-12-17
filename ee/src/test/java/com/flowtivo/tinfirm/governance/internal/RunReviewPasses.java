package com.flowtivo.tinfirm.governance.internal;

import java.time.Duration;
import java.util.UUID;

import org.springframework.context.ApplicationContext;

/** For tests of other modules: one pass of the security review's worker over a company, as its tick makes it. */
public final class RunReviewPasses {

    private RunReviewPasses() {
    }

    public static int pass(ApplicationContext context, UUID companyId) {
        return context.getBean(RunReviewWorker.class)
            .review(companyId, System.nanoTime() + Duration.ofSeconds(60).toNanos());
    }
}
