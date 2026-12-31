package com.flowtivo.tinfirm.agent.internal;

import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentAccess;
import com.flowtivo.tinfirm.agent.BuiltInAgents;
import com.flowtivo.tinfirm.agent.BuiltInModel;
import com.flowtivo.tinfirm.company.CompanyDirectory;
import com.flowtivo.tinfirm.company.GroupMembership;
import com.flowtivo.tinfirm.principal.CompanyCallers;
import com.flowtivo.tinfirm.principal.Principals;

/** Who asks about agents ({@link CompanyCallers}), and {@code Agents.access} (the package 3 contract, §5.1). */
@Component
class AgentCallers extends CompanyCallers {

    private final ObjectProvider<BuiltInModel> builtInModels;

    AgentCallers(Principals principals, GroupMembership groups, CompanyDirectory companies,
            ObjectProvider<BuiltInModel> builtInModels) {
        super(principals, groups, companies);
        this.builtInModels = builtInModels;
    }

    /**
     * The keys of the company's built-in agents that are switched off (ADR-0127: the Setup assistant's settings): in
     * no list of agents, while the agent itself and its conversations stay readable. In the caller's transaction.
     */
    Set<String> switchedOff(UUID companyId) {
        BuiltInModel offers = builtInModels.getIfAvailable();
        return offers == null || offers.offered(companyId, BuiltInAgents.SETUP) ? Set.of()
                : Set.of(BuiltInAgents.SETUP);
    }

    /**
     * {@code Agents.access(caller, agent)}: its owner sees, uses and edits it; a member of a group it is shared with,
     * and a member it is shared with on their own, see and use it; OWNER and ADMIN see and edit every agent, and use
     * one only as its owner or through a share. A built-in agent (ADR-0127) is seen by everyone in the company, used by
     * every member whose role works (not VIEWER) and edited by nobody: OWNER and ADMIN only pause and resume it.
     */
    static AgentAccess access(Caller caller, @Nullable UUID ownerPrincipalId, boolean builtIn,
            AgentStore.Shares shares) {
        if (builtIn) {
            return new AgentAccess(true, caller.principalId() != null && caller.works(), false);
        }
        boolean owner = caller.owns(ownerPrincipalId);
        boolean uses = owner || caller.sharedWith(shares.principalIds(), shares.groupIds());
        return new AgentAccess(uses || caller.admin(), uses, owner || caller.admin());
    }
}
