package com.flowtivo.tinfirm.agent;

import java.util.Optional;
import java.util.UUID;

/**
 * The model the turns of a built-in agent use (ADR-0127), and whether it is offered at all, which the module that
 * offers the agent chooses: the Setup assistant's settings. Implemented outside this module; read in the caller's transaction and tenant context. Empty:
 * the person's own settings choose, as for any agent.
 */
public interface BuiltInModel {

    /** The model for the built-in agent of the key, or empty. */
    Optional<String> model(UUID companyId, String builtinKey);

    /**
     * Whether the built-in agent of the key is offered (ADR-0127: switched on); one that is not is in no list of agents,
     * while it and its conversations stay readable.
     */
    default boolean offered(UUID companyId, String builtinKey) {
        return true;
    }
}
