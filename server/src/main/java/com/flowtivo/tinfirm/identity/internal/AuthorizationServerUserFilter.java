package com.flowtivo.tinfirm.identity.internal;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import lombok.RequiredArgsConstructor;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

import com.flowtivo.tinfirm.shared.security.ActorAuthentication;
import com.flowtivo.tinfirm.shared.security.AuthenticatedUser;

/**
 * The session's user on the authorization server's chain (ADR-0045), as {@link ActiveUserFilter} does for the web
 * app: loaded fresh, a deactivated user loses the session and continues as anonymous, and so does a session whose
 * principal is not a Tinfirm user ({@link SessionUser}), whose name must never be taken for a user id (M17 of the
 * security review of 2026-10-27). The request's authentication
 * is a plain {@link UsernamePasswordAuthenticationToken} named by the user id, never the session's principal: Spring
 * stores the authentication of an authorization in {@code oauth2_authorization} as JSON, and that must hold no
 * personal data and only types Spring's JSON allow-list reads back. It is never written to the session.
 */
@RequiredArgsConstructor
final class AuthorizationServerUserFilter extends SessionUserFilter {

    private final OAuthCompanyAccess users;

    @Override
    Optional<AuthenticatedUser> activeUser(UUID userId) {
        return users.activeUser(userId.toString());
    }

    @Override
    Authentication authentication(AuthenticatedUser user) {
        return UsernamePasswordAuthenticationToken.authenticated(user.id().toString(), null,
                List.of(new SimpleGrantedAuthority(ActorAuthentication.ROLE_USER)));
    }
}
