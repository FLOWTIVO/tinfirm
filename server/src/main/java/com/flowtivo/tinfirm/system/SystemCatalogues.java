package com.flowtivo.tinfirm.system;

import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * MCP servers' catalogues, which Tinfirm reads by itself (ADR-0134), for the module that keeps the accounts it reads
 * them with.
 */
public interface SystemCatalogues {

    /**
     * An account on the system became usable, or a credential changed whether it is, in the caller's transaction: when
     * the system is an MCP server that Tinfirm reads with such an account, its catalogue is read within seconds rather
     * than at its next time. Changes nothing for any other system, nor for a member's own account on a company server,
     * which Tinfirm never reads a catalogue with by itself.
     *
     * @param principalId the member whose own account it is; null for a credential of the system
     */
    void accountUsable(UUID companyId, UUID systemId, @Nullable UUID principalId);
}
