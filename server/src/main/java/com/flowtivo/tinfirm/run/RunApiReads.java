package com.flowtivo.tinfirm.run;

import java.util.Collection;
import java.util.UUID;

import com.flowtivo.tinfirm.shared.api.model.Run;
import com.flowtivo.tinfirm.shared.api.model.RunEventPage;
import com.flowtivo.tinfirm.shared.api.model.RunEventType;

/**
 * The Runs API's reads as the current user, {@code GET /runs/{runId}} and {@code GET /runs/{runId}/events}, for a module
 * that answers a person with what they may read themselves (the Setup assistant's {@code review}, ADR-0130). Each
 * authorises the caller for the company and the run as the API does ({@link RunVisibility}: the run's conversation's
 * person, its trigger's audience, OWNER), records OWNER's read of another person's run ({@code conversation.read}), runs
 * in a transaction of its own and answers the API's DTOs. A run the caller may not see is {@code 404}.
 */
public interface RunApiReads {

    /** {@code GET /runs/{runId}}. */
    Run get(UUID companyId, UUID runId);

    /**
     * {@code GET /runs/{runId}/events}: after {@code afterSeq}, oldest first, only those of {@code types} unless it is
     * empty, at most {@code limit} (1 to 1000).
     */
    RunEventPage events(UUID companyId, UUID runId, long afterSeq, Collection<RunEventType> types, int limit);
}
