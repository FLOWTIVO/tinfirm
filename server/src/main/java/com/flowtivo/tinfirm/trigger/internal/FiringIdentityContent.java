package com.flowtivo.tinfirm.trigger.internal;

import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.run.RunInfo;
import com.flowtivo.tinfirm.run.RunReads;
import com.flowtivo.tinfirm.shared.retention.IdentityContent;

/**
 * {@link IdentityContent} for the firings someone outside Tinfirm caused (the package 6 contract, §5.9): who they are
 * ({@code actor}: the id, login and name at the trigger's system), and what the firing's turn was told of it
 * ({@code request}, {@code subject_summary}: their comment, or the issue they wrote or changed). The comments a
 * conversation stored are the conversation module's.
 * <p>
 * An erasure clears the three, in open conversations too; a firing that still waits for its turn is then told in the
 * words of its event alone. The runs that may have quoted them are the conversation's from that firing on, whose
 * events the caller purges.
 */
@Component
class FiringIdentityContent implements IdentityContent {

    private final TriggerStore triggers;

    private final RunReads runs;

    FiringIdentityContent(TriggerStore triggers, RunReads runs) {
        this.triggers = triggers;
        this.runs = runs;
    }

    @Override
    public Set<UUID> conversationsOf(UUID companyId, UUID systemId, String externalId) {
        Set<UUID> conversations = new HashSet<>();
        for (TriggerStore.CausedFiring firing : triggers.firingsCausedBy(companyId, systemId, externalId)) {
            if (firing.conversationId() != null) {
                conversations.add(firing.conversationId());
            }
        }
        return conversations;
    }

    @Override
    public Erased erase(UUID companyId, UUID systemId, String externalId, Instant at) {
        List<TriggerStore.CausedFiring> caused = triggers.firingsCausedBy(companyId, systemId, externalId);
        triggers.forgetFirings(caused.stream().map(TriggerStore.CausedFiring::id).toList());
        return erased(companyId, caused);
    }

    @Override
    public Erased count(UUID companyId, UUID systemId, String externalId) {
        return erased(companyId, triggers.firingsCausedBy(companyId, systemId, externalId));
    }

    private Erased erased(UUID companyId, List<TriggerStore.CausedFiring> caused) {
        if (caused.isEmpty()) {
            return new Erased(Map.of(), Set.of());
        }
        Set<UUID> quoting = new HashSet<>();
        for (TriggerStore.CausedFiring firing : caused) {
            if (firing.conversationId() != null) {
                runs.ofConversation(companyId, firing.conversationId()).stream()
                    .filter(run -> !run.createdAt().isBefore(firing.createdAt()))
                    .map(RunInfo::id)
                    .forEach(quoting::add);
            }
        }
        return new Erased(Map.of("firings", (long) caused.size()), quoting);
    }
}
