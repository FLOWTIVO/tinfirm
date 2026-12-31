package com.flowtivo.tinfirm.system;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * An MCP server's tools that lost their confirmation, as they changed on the server ({@link Systems#changedTools}).
 *
 * @param personal a member's own server
 * @param since    when the first of them lost it
 * @param count    how many there are
 * @param names    the names of the first {@value #NAMES}
 */
public record ChangedTools(UUID systemId, String systemName, boolean personal, Instant since, int count,
        List<String> names) {

    public static final int NAMES = 3;
}
