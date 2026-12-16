package com.flowtivo.tinfirm.agent;

import java.util.Optional;
import java.util.UUID;

/**
 * The model the turns of a built-in agent use (ADR-0127), which the module that offers the agent chooses: the Setup
 * assistant's settings. Implemented outside this module; read in the caller's transaction and tenant context. Empty:
 * the person's own settings choose, as for any agent.
 */
public interface BuiltInModel {

    /** The model for the built-in agent of the key, or empty. */
    Optional<String> model(UUID companyId, String builtinKey);
}
