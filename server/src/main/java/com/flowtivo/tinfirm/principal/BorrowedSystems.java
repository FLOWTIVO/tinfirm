package com.flowtivo.tinfirm.principal;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Port: the systems a service identity acts in, each with the state of the credential it borrows there (ADR-0072),
 * which the account module holds and implements (ADR-0146).
 */
public interface BorrowedSystems {

    /**
     * What each of the service identities borrows, by its principal and then by the system's name; none for one that
     * borrows nothing. In the company's tenant context.
     */
    Map<UUID, List<Borrowed>> of(UUID companyId, Collection<UUID> servicePrincipalIds);

    /**
     * A system a service identity acts in.
     *
     * @param bot     what it borrows there is the chat system's bot
     * @param status  the credential's state: {@code OK}, {@code RECONNECT} or {@code ERROR}
     * @param enabled whether the credential acts for anyone now
     */
    record Borrowed(UUID systemId, String systemName, boolean bot, String status, boolean enabled) {
    }
}
