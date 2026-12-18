package com.flowtivo.tinfirm.agent;

import java.util.UUID;

/**
 * The agents that ship with Tinfirm (ADR-0127): one of each key per company, owned by nobody, used by every member and
 * edited by nobody. Tinfirm makes them and keeps them at the shipped definition: the worker visits every company
 * after a start and every 10 minutes; {@link #ensure} does it for one company now.
 */
public interface BuiltInAgents {

    /** The key of the Setup assistant ({@link AgentInfo#builtinKey}). */
    String SETUP = "setup";

    /**
     * Makes the company's Setup assistant, or brings it to the shipped definition (its name while free, its
     * instructions, runtimes and time limit of a turn), in the caller's transaction and tenant context; answers its id.
     * Audited as {@code agent.created} and {@code agent.changed}, as actor SYSTEM.
     */
    UUID ensure(UUID companyId);
}
