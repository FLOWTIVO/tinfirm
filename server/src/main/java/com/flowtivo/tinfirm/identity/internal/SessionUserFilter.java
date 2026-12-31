package com.flowtivo.tinfirm.identity.internal;

import java.io.IOException;
import java.util.Optional;
import java.util.UUID;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;

import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.context.SecurityContextHolderStrategy;
import org.springframework.web.filter.OncePerRequestFilter;

import com.flowtivo.tinfirm.shared.security.AuthenticatedUser;
import com.flowtivo.tinfirm.shared.tenant.TenantContext;
import com.flowtivo.tinfirm.shared.tenant.TenantContextHolder;

/**
 * Turns the session principal (a user id) into the request's authentication, loaded fresh: a deactivated or missing
 * user, and a principal that is not a Tinfirm user ({@link SessionUser}), such as one a sign-in that skipped the
 * provisioning would leave, loses the session at once and continues as anonymous. Every transaction of the request
 * gets the user in its tenant context. The authentication is never written back to the session.
 */
abstract class SessionUserFilter extends OncePerRequestFilter {

    private final SecurityContextHolderStrategy holder = SecurityContextHolder.getContextHolderStrategy();

    /** The user while they are active. */
    abstract Optional<AuthenticatedUser> activeUser(UUID userId);

    /** What the rest of the request sees of the user. */
    abstract Authentication authentication(AuthenticatedUser user);

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Authentication authentication = holder.getContext().getAuthentication();
        if (authentication == null || authentication instanceof AnonymousAuthenticationToken) {
            chain.doFilter(request, response);
            return;
        }
        Optional<AuthenticatedUser> user = authentication.getPrincipal() instanceof SessionUser sessionUser
                ? activeUser(sessionUser.userId()) : Optional.empty();
        if (user.isEmpty()) {
            endSession(request);
            chain.doFilter(request, response);
            return;
        }
        SecurityContext context = holder.createEmptyContext();
        context.setAuthentication(authentication(user.get()));
        holder.setContext(context);
        try (TenantContextHolder.Scope ignored = TenantContextHolder
            .open(TenantContext.forUser(user.get().id(), user.get().instanceAdmin()))) {
            chain.doFilter(request, response);
        }
    }

    /** The session is deleted and the request continues as anonymous. */
    private void endSession(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session != null) {
            session.invalidate();
        }
        holder.clearContext();
    }
}
