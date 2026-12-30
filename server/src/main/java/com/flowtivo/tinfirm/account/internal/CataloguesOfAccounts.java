package com.flowtivo.tinfirm.account.internal;

import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.account.AccountEvents;
import com.flowtivo.tinfirm.system.SystemCatalogues;

/**
 * Has an MCP server's tools read as soon as there is an account to read them with (ADR-0134): one connected, signed in
 * again, or enabled, in the transaction of the change, so that the read is due once that commits.
 */
@Component
class CataloguesOfAccounts {

    private final SystemCatalogues catalogues;

    CataloguesOfAccounts(SystemCatalogues catalogues) {
        this.catalogues = catalogues;
    }

    @EventListener
    void connected(AccountEvents.AccountConnected event) {
        catalogues.accountUsable(event.companyId(), event.systemId(), event.principalId());
    }

    @EventListener
    void reconnected(AccountEvents.AccountReconnected event) {
        catalogues.accountUsable(event.companyId(), event.systemId(), event.principalId());
    }

    @EventListener
    void credentialChanged(AccountEvents.CredentialChanged event) {
        // Disabled or enabled; a lending changes nothing of what the system is read with.
        if (event.servicePrincipalId() == null) {
            catalogues.accountUsable(event.companyId(), event.systemId(), null);
        }
    }
}
