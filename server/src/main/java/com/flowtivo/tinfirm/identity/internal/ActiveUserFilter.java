package com.flowtivo.tinfirm.identity.internal;

import java.util.Optional;
import java.util.UUID;

import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;

import com.flowtivo.tinfirm.shared.security.ActorAuthentication;
import com.flowtivo.tinfirm.shared.security.AuthenticatedUser;

/**
 * Turns the session principal (a user id) into the request's authentication, loaded fresh from the database:
 * <ul>
 * <li>a deactivated or missing user loses the session at once (it is deleted) and continues as anonymous;</li>
 * <li>so does a session whose principal is not a Tinfirm user ({@link SessionUser}), such as one a sign-in that
 * skipped the provisioning would leave: only Tinfirm's own sign-ins name a session's user (M17 of the security
 * review of 2026-10-27);</li>
 * <li>instance-admin changes take effect on the next request;</li>
 * <li>the tenant context gets the user id and instance-admin flag for every transaction of the request.</li>
 * </ul>
 * The per-request authentication is never written back to the session.
 */
@RequiredArgsConstructor
final class ActiveUserFilter extends SessionUserFilter {

    private final UserRepository users;

    @Override
    Optional<AuthenticatedUser> activeUser(UUID userId) {
        return users.findById(userId).filter(UserEntity::isActive).map(UserEntity::toAuthenticatedUser);
    }

    @Override
    Authentication authentication(AuthenticatedUser user) {
        return new ActorAuthentication(user);
    }
}
