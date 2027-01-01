package com.flowtivo.tinfirm.account.internal;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.principal.BorrowedSystems;
import com.flowtivo.tinfirm.system.ChatSystems;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.Systems;

/** Tells the principal module which systems its service identities act in, and whether what they borrow there works. */
@Component
@RequiredArgsConstructor
class BorrowedSystemsImpl implements BorrowedSystems {

    private final AccountStore store;

    private final Systems systems;

    private final ChatSystems chatSystems;

    @Override
    public Map<UUID, List<Borrowed>> of(UUID companyId, Collection<UUID> servicePrincipalIds) {
        List<AccountStore.BorrowedRow> rows = store.borrowedBy(companyId, servicePrincipalIds);
        Map<UUID, SystemInfo> found = systems.findAll(companyId,
                rows.stream().map(AccountStore.BorrowedRow::systemId).distinct().toList());
        Map<UUID, List<Borrowed>> borrowed = new HashMap<>();
        for (AccountStore.BorrowedRow row : rows) {
            SystemInfo system = found.get(row.systemId());
            if (system == null) {
                continue;
            }
            // Only a chat system has a bot, so only its credentials are looked up.
            boolean bot = system.kind().chat() && chatSystems.botOf(companyId, row.accountId()).isPresent();
            borrowed.computeIfAbsent(row.servicePrincipalId(), id -> new ArrayList<>())
                .add(new Borrowed(system.id(), system.name(), bot, row.status().name(), row.enabled()));
        }
        borrowed.values().forEach(list -> list.sort(Comparator.comparing(Borrowed::systemName,
                String.CASE_INSENSITIVE_ORDER)));
        return borrowed;
    }
}
