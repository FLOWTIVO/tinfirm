package com.flowtivo.tinfirm.principal;

import java.util.Collection;
import java.util.Collections;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import lombok.AccessLevel;
import lombok.RequiredArgsConstructor;
import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.company.CompanyDirectory;
import com.flowtivo.tinfirm.company.GroupMembership;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.access.CompanyRole;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.web.ApiException;

/**
 * Who asks about the things that have an owner and are shared with groups and members, agents and skills: the caller's
 * principal in the company (none for an instance admin who is not a member), whether they manage every one (OWNER,
 * ADMIN, an instance admin: {@code MANAGE_AGENTS}), and their groups. What a caller may do with one is for its module.
 */
@RequiredArgsConstructor(access = AccessLevel.PROTECTED)
public abstract class CompanyCallers {

    private final Principals principals;

    private final GroupMembership groups;

    private final CompanyDirectory companies;

    /**
     * A caller.
     *
     * @param principalId their member's principal; null for an instance admin who is not a member
     * @param admin       whether they see and edit every agent and skill (OWNER, ADMIN, an instance admin)
     * @param works       whether their role starts and continues work ({@link CompanyPermission#WORK}: not VIEWER)
     * @param groupIds    the groups they are a member of
     */
    public record Caller(UUID userId, @Nullable UUID principalId, boolean admin, boolean works, Set<UUID> groupIds) {

        public Caller {
            groupIds = Set.copyOf(groupIds);
        }

        /** The caller's principal; 404 for a caller without one (an instance admin who is not a member). */
        public UUID requirePrincipal() {
            if (principalId == null) {
                throw ApiException.notFound("You are not a member of this company");
            }
            return principalId;
        }

        public boolean owns(@Nullable UUID ownerPrincipalId) {
            return principalId != null && principalId.equals(ownerPrincipalId);
        }

        /** Whether it is shared with the caller on their own, or with a group they are a member of. */
        public boolean sharedWith(Collection<UUID> sharedPrincipalIds, Collection<UUID> sharedGroupIds) {
            return principalId != null && (sharedPrincipalIds.contains(principalId)
                    || !Collections.disjoint(groupIds, sharedGroupIds));
        }
    }

    /** The caller of the current request, authorised for the company. */
    public Caller current(CompanyAccess access) {
        UUID userId = CurrentActor.requireUser().id();
        UUID companyId = access.companyId();
        UUID principalId = principals.ofMember(companyId, userId).map(PrincipalInfo::id).orElse(null);
        return new Caller(userId, principalId, access.covers(CompanyPermission.MANAGE_AGENTS),
                access.covers(CompanyPermission.WORK), principalId != null ? groups.groupsOf(companyId, userId)
                        : Set.of());
    }

    /** A user of the company, as another module names them; nobody for a user who is not a member. */
    public Optional<Caller> member(UUID companyId, UUID userId) {
        Optional<CompanyRole> role = companies.roleOf(companyId, userId);
        if (role.isEmpty()) {
            return Optional.empty();
        }
        UUID principalId = principals.ofMember(companyId, userId).map(PrincipalInfo::id).orElse(null);
        return Optional.of(new Caller(userId, principalId, CompanyPermission.MANAGE_AGENTS.isGrantedTo(role.get()),
                CompanyPermission.WORK.isGrantedTo(role.get()), groups.groupsOf(companyId, userId)));
    }
}
