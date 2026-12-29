package com.flowtivo.tinfirm.mcp.internal;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.UnaryOperator;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.level.SecurityLevel;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * What the MCP endpoint withholds from a person's AI client (ADR-0131, decision 6). Tinfirm cannot know the client's
 * model, so it answers as to a {@code CLOUD} model: a conversation above {@code STANDARD} is listed and read without its
 * title, subject, messages, results, outputs, questions or calls' arguments, and so is its decision; a memory's notes
 * above {@code STANDARD}, and the deliveries of a webhook or feed above it, without their text.
 * <p>
 * The rule works on the result's JSON with an allow-list: a field of a withheld object that is not listed as
 * Tinfirm's own (ids, keys, states, times, counts, the agent's and the people's names) is emptied: a string reads
 * {@link #WITHHELD}, an array is empty, and any other value (an object, a number, a boolean) is null. A field the API
 * adds later is so withheld until it is listed here. A withheld conversation or decision gets a {@code withheld} line that says why and
 * links the conversation in Tinfirm, where its person reads it. A decision that does not name its conversation's level
 * is withheld as one above {@code STANDARD}.
 */
@Component
class Withholding {

    /** What a withheld text reads. */
    static final String WITHHELD = "(withheld)";

    /** A conversation's own fields that an AI client is shown above {@code STANDARD}. */
    private static final Set<String> CONVERSATION = Set.of("id", "key", "securityLevel", "agentId", "agentName",
            "personPrincipalId", "personName", "trigger", "shadow", "place", "origin", "runtime", "payer", "cost",
            "branch", "state", "endedReason", "endedAt", "turnStatus", "waitingOn", "waitingSince", "waitingGroupId",
            "waitingGroupName", "mayPost", "mayAnswer", "turnCount", "activeRunId", "lastTurnAt", "failureClass",
            "seenByOwner", "contentPurgedAt", "erasedAt", "createdAt", "updatedAt", "costUsd", "tokens", "withheld");

    /** A decision's own fields that an AI client is shown when its conversation is above {@code STANDARD}. */
    private static final Set<String> DECISION = Set.of("id", "conversationId", "conversationKey",
            "conversationShadow", "conversationSecurityLevel", "agentId", "agentName", "runId", "kind",
            "approverPrincipalId", "approverName", "approverGroupId", "approverGroupName", "status", "outcome",
            "decidedByPrincipalId", "decidedByName", "decidedAt", "purgedAt", "createdAt", "mayDecide", "mayTakeBack",
            "twoApprovers", "approvalLapsesAt", "agentEditableByMe", "withheld");

    /** An inbox item's turn: what stays of it when its conversation is above {@code STANDARD}. */
    private static final Set<String> TURN = Set.of("runId", "status", "failureClass", "retryAt");

    /** An agent's notification: what stays of it when its conversation is above {@code STANDARD} (ADR-0133). */
    private static final Set<String> NOTIFICATION = Set.of("id");

    /** A webhook's or feed's delivery: what stays of it when its system is above {@code STANDARD}. */
    private static final Set<String> DELIVERY = Set.of("id", "deliveryId", "signedAt", "receivedAt", "status",
            "firings", "bodyBytes");

    /** A memory note: what stays of it above {@code STANDARD}. */
    private static final Set<String> NOTE = Set.of("securityLevel", "number", "id", "state", "about", "systemId",
            "repositoryId", "replaces", "conversationId", "createdAt", "updatedAt", "usedAt", "withheld");

    private final TinfirmProperties properties;

    Withholding(TinfirmProperties properties) {
        this.properties = properties;
    }

    /** A conversation, as {@code get_conversation} and the writes on one answer it. */
    JsonNode conversation(UUID companyId, JsonNode conversation) {
        if (conversation instanceof ObjectNode object && above(object, "securityLevel")) {
            keep(object, CONVERSATION);
            object.put("withheld", why(companyId, object, "securityLevel", "id"));
        }
        return conversation;
    }

    /** A page of conversations ({@code items}). */
    JsonNode conversations(UUID companyId, JsonNode page) {
        each(page, item -> conversation(companyId, item));
        return page;
    }

    /**
     * A decision, as {@code get_decision} and {@code decide} answer it. One without its conversation's level (the
     * presenter found no conversation) is withheld too: a decision fails closed.
     */
    JsonNode decision(UUID companyId, JsonNode decision) {
        if (decision instanceof ObjectNode object
                && (!known(object, "conversationSecurityLevel") || above(object, "conversationSecurityLevel"))) {
            keep(object, DECISION);
            object.put("withheld", why(companyId, object, "conversationSecurityLevel", "conversationId"));
        }
        return decision;
    }

    /** A page of decisions ({@code items}). */
    JsonNode decisions(UUID companyId, JsonNode page) {
        each(page, item -> decision(companyId, item));
        return page;
    }

    /** The inbox: each item's conversation, its turn, its notification and its decision. */
    JsonNode inbox(UUID companyId, JsonNode inbox) {
        each(inbox, item -> {
            if (item.get("conversation") instanceof ObjectNode conversation && above(conversation, "securityLevel")) {
                keep(conversation, CONVERSATION);
                conversation.put("withheld", why(companyId, conversation, "securityLevel", "id"));
                if (item.get("turn") instanceof ObjectNode turn) {
                    keep(turn, TURN);
                }
                if (item.get("notification") instanceof ObjectNode notification) {
                    keep(notification, NOTIFICATION);
                }
            }
            if (item.get("decision") != null) {
                decision(companyId, item.get("decision"));
            }
            return item;
        });
        return inbox;
    }

    /** A memory's {@code notes}: a note above {@code STANDARD} without its text. */
    JsonNode memoryNotes(JsonNode notes) {
        each(notes, "notes", note -> {
            if (note instanceof ObjectNode object && above(object, "securityLevel")) {
                keep(object, NOTE);
                object.put("withheld", "This note is " + level(object, "securityLevel").label() + ": its text is "
                        + "shown in Tinfirm, not to an AI client, whose model Tinfirm cannot know.");
            }
            return note;
        });
        return notes;
    }

    /** A webhook's or feed's deliveries: above {@code STANDARD}, without their events, subjects, failures and bodies. */
    JsonNode webhookDeliveries(JsonNode page) {
        if (page instanceof ObjectNode object && above(object, "securityLevel")) {
            each(page, delivery -> {
                if (delivery instanceof ObjectNode item) {
                    keep(item, DELIVERY);
                }
                return delivery;
            });
            object.put("withheld", "This system is " + level(object, "securityLevel").label() + ": its deliveries' "
                    + "events, subjects, failures and bodies are shown in Tinfirm, not to an AI client, whose model Tinfirm "
                    + "cannot know.");
        }
        return page;
    }

    private String why(UUID companyId, ObjectNode object, String levelField, String idField) {
        String link = properties.publicBaseUrl() + "/c/" + companyId + "/conversations/"
                + object.path(idField).asString("");
        String is = known(object, levelField) ? "This conversation is " + level(object, levelField).label()
                : "This conversation's security level is not known here";
        return is + ": its title, subject, messages, "
                + "results, outputs, questions and calls are shown in Tinfirm, not to an AI client, whose model "
                + "Tinfirm cannot know. Read it in Tinfirm: " + link;
    }

    /** Whether the object names a level in the field, known to this build or not. */
    private static boolean known(JsonNode object, String field) {
        JsonNode level = object.get(field);
        return level != null && level.isString();
    }

    /** Whether the object's level is above {@code STANDARD}; a missing level is {@code STANDARD}. */
    private static boolean above(JsonNode object, String field) {
        return level(object, field).above(SecurityLevel.STANDARD);
    }

    private static SecurityLevel level(JsonNode object, String field) {
        JsonNode level = object.get(field);
        if (level == null || !level.isString()) {
            return SecurityLevel.STANDARD;
        }
        try {
            return SecurityLevel.of(level.asString());
        }
        catch (IllegalArgumentException ex) {
            // A level this build does not know is withheld as the strictest.
            return SecurityLevel.RESTRICTED;
        }
    }

    /**
     * Empties every field not in {@code kept}: a string reads {@link #WITHHELD}, an array is empty, any other value
     * (an object, a number, a boolean) is null.
     */
    private static void keep(ObjectNode object, Set<String> kept) {
        List<String> names = new ArrayList<>();
        for (Map.Entry<String, JsonNode> field : object.properties()) {
            if (!kept.contains(field.getKey())) {
                names.add(field.getKey());
            }
        }
        for (String name : names) {
            JsonNode value = object.get(name);
            if (value.isString()) {
                object.put(name, WITHHELD);
            }
            else if (value.isArray()) {
                object.set(name, object.arrayNode());
            }
            else if (!value.isNull()) {
                object.putNull(name);
            }
        }
    }

    private static void each(JsonNode page, UnaryOperator<JsonNode> item) {
        each(page, "items", item);
    }

    private static void each(JsonNode page, String field, UnaryOperator<JsonNode> item) {
        if (page.get(field) instanceof ArrayNode items) {
            for (int i = 0; i < items.size(); i++) {
                items.set(i, item.apply(items.get(i)));
            }
        }
    }

    /** The {@code withheld} line of a conversation, a decision, a note or a page, if it has one. */
    static @Nullable String text(JsonNode node) {
        JsonNode withheld = node.get("withheld");
        return withheld != null && withheld.isString() ? withheld.asString() : null;
    }
}
