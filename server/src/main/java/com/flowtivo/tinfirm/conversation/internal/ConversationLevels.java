package com.flowtivo.tinfirm.conversation.internal;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.shared.level.Strictest;
import com.flowtivo.tinfirm.system.Systems;

import tools.jackson.databind.JsonNode;

/**
 * A conversation's security level (ADR-0131, decision 4): the strictest of its level so far, the systems whose tools
 * its turns list, the code hosts of its workspace, and the system it began on, its subject's or its place's (a
 * webhook's or a feed's delivery, a chat's thread or direct message). In the caller's transaction and tenant context.
 */
@Component
class ConversationLevels {

    private final Systems systems;

    ConversationLevels(Systems systems) {
        this.systems = systems;
    }

    /** The strictest level of the systems, with the conversation's own level so far (none for a new one). */
    Strictest of(UUID companyId, ConversationInfo.@Nullable Subject subject, @Nullable String placeSystemId,
            Collection<UUID> reached, @Nullable ConversationInfo conversation) {
        Set<UUID> ids = new LinkedHashSet<>(origin(subject, placeSystemId));
        ids.addAll(reached);
        Strictest strictest = systems.strictest(companyId, ids);
        return conversation != null ? Strictest.of(conversation.securityLevel()).with(strictest) : strictest;
    }

    /** The systems a conversation began on: its subject's, and its place's. */
    static List<UUID> origin(ConversationInfo.@Nullable Subject subject, @Nullable String placeSystemId) {
        List<UUID> origin = new ArrayList<>();
        if (subject != null && subject.systemId() != null) {
            origin.add(subject.systemId());
        }
        UUID place = uuid(placeSystemId);
        if (place != null && !origin.contains(place)) {
            origin.add(place);
        }
        return origin;
    }

    /** The {@code systemId} of a start's place reference; null for none. */
    static @Nullable String placeSystem(@Nullable Map<String, String> placeRef) {
        return placeRef != null ? placeRef.get("systemId") : null;
    }

    /** The {@code systemId} of a stored place reference ({@code conversation.place_ref}); null for none. */
    static @Nullable String placeSystem(@Nullable String placeRef) {
        if (placeRef == null || placeRef.isBlank()) {
            return null;
        }
        JsonNode ref = ConversationJson.JSON.readTree(placeRef);
        return ref.hasNonNull("systemId") ? ref.get("systemId").stringValue() : null;
    }

    private static @Nullable UUID uuid(@Nullable String text) {
        if (text == null) {
            return null;
        }
        try {
            return UUID.fromString(text);
        }
        catch (IllegalArgumentException ex) {
            return null;
        }
    }
}
