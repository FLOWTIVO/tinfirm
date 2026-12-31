package com.flowtivo.tinfirm.identity;

import java.util.Optional;

import com.flowtivo.tinfirm.shared.security.BearerGrant;

/** The name of the client behind a bearer credential, as its user sees it on {@code /me} (ADR-0132). */
public interface BearerClients {

    /**
     * The connected app's name (the client's own, as its consent showed it), or the personal access token's (its
     * user's); empty when the current user holds no such credential, or for the Gmail add-on's link.
     */
    Optional<String> nameOf(BearerGrant grant);
}
