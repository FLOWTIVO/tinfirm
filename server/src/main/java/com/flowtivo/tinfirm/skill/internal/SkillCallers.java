package com.flowtivo.tinfirm.skill.internal;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.company.CompanyDirectory;
import com.flowtivo.tinfirm.company.GroupMembership;
import com.flowtivo.tinfirm.principal.CompanyCallers;
import com.flowtivo.tinfirm.principal.Principals;

/** Who asks about skills ({@link CompanyCallers}), and who sees and edits one (the skills contract, §4.1). */
@Component
class SkillCallers extends CompanyCallers {

    SkillCallers(Principals principals, GroupMembership groups, CompanyDirectory companies) {
        super(principals, groups, companies);
    }

    /** What a caller may do with a skill. */
    record Access(boolean sees, boolean edits) {

        static final Access NONE = new Access(false, false);
    }

    /**
     * Its owner sees and edits a skill; a member of a group it is shared with, and a member it is shared with on their
     * own, see it; OWNER and ADMIN see and edit every skill. A deleted skill is seen by nobody here.
     */
    static Access access(Caller caller, SkillStore.SkillRow row, SkillStore.Shares shares) {
        if (!row.live()) {
            return Access.NONE;
        }
        boolean owner = caller.owns(row.ownerPrincipalId());
        boolean shared = caller.sharedWith(shares.principalIds(), shares.groupIds());
        return new Access(owner || shared || caller.admin(), owner || caller.admin());
    }
}
