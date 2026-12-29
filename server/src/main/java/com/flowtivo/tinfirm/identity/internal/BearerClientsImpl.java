package com.flowtivo.tinfirm.identity.internal;

import java.util.Optional;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.identity.BearerClients;
import com.flowtivo.tinfirm.shared.security.BearerGrant;
import com.flowtivo.tinfirm.shared.security.CurrentActor;

/** {@link BearerClients} over the user's own tokens and authorizations. */
@Component
class BearerClientsImpl implements BearerClients {

    private final ApiTokenRepository tokens;

    private final OAuthGrantService grants;

    BearerClientsImpl(ApiTokenRepository tokens, OAuthGrantService grants) {
        this.tokens = tokens;
        this.grants = grants;
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<String> nameOf(BearerGrant grant) {
        return switch (grant.kind()) {
            case PERSONAL_ACCESS_TOKEN -> tokens.findByIdAndUserId(grant.id(), CurrentActor.requireUser().id())
                .map(ApiTokenEntity::getName);
            case OAUTH_GRANT -> grants.listOwn()
                .stream()
                .filter(own -> own.id().equals(grant.id()))
                .findFirst()
                .map(own -> own.client().name());
            case GMAIL_LINK -> Optional.empty();
        };
    }
}
