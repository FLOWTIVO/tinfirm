package com.flowtivo.tinfirm.run.internal;

import java.util.Collection;
import java.util.UUID;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.run.RunApiReads;
import com.flowtivo.tinfirm.shared.api.model.Run;
import com.flowtivo.tinfirm.shared.api.model.RunEventPage;
import com.flowtivo.tinfirm.shared.api.model.RunEventType;

/** {@link RunApiReads}: the Runs API's own reads, as {@link RunsController} answers them. */
@Component
class RunApiReadsImpl implements RunApiReads {

    private final RunService runs;

    private final RunEventService events;

    RunApiReadsImpl(RunService runs, RunEventService events) {
        this.runs = runs;
        this.events = events;
    }

    @Override
    public Run get(UUID companyId, UUID runId) {
        return runs.get(companyId, runId);
    }

    @Override
    public RunEventPage events(UUID companyId, UUID runId, long afterSeq, Collection<RunEventType> types, int limit) {
        return events.list(companyId, runId, afterSeq, types, limit);
    }
}
