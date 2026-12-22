package com.flowtivo.tinfirm.shared.security;

import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;

import com.flowtivo.tinfirm.shared.config.TinfirmProperties;

/**
 * The security chain of endpoints that other machines call and that verify each request themselves, by its signature or
 * token, before they act on anything: the runner transport, the chat platforms, the webhooks and the Gmail add-on.
 */
public final class SelfVerifiedEndpoints {

    private SelfVerifiedEndpoints() {
    }

    /**
     * A chain that matches only the path, lets every request through to its endpoint, and has no session, CSRF, request
     * cache, security context or login. Its bean is ordered before the session chain.
     */
    public static SecurityFilterChain chain(HttpSecurity http, String path, TinfirmProperties tinfirm)
            throws Exception {
        http.securityMatcher(path)
            .authorizeHttpRequests(authorize -> authorize.anyRequest().permitAll())
            .csrf(AbstractHttpConfigurer::disable)
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .requestCache(AbstractHttpConfigurer::disable)
            .securityContext(AbstractHttpConfigurer::disable)
            .formLogin(AbstractHttpConfigurer::disable)
            .httpBasic(AbstractHttpConfigurer::disable)
            .logout(AbstractHttpConfigurer::disable)
            .headers(headers -> SecurityHeaders.apply(headers, tinfirm));
        return http.build();
    }
}
