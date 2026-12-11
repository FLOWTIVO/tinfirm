package com.flowtivo.tinfirm.agent.internal;

import java.util.UUID;

/** One thing to remove from what an agent can reach (ADR-0122): {@link AgentService#removeAccess}. */
sealed interface AccessRemoval {

    record Tool(UUID systemId, String tool) implements AccessRemoval {
    }

    /** A system, with its tools and its repositories. */
    record WholeSystem(UUID systemId) implements AccessRemoval {
    }

    record Repository(UUID repositoryId) implements AccessRemoval {
    }

    /** A network host, as the agent lists it. */
    record Host(String host) implements AccessRemoval {
    }
}
