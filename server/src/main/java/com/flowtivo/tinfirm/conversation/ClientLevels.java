package com.flowtivo.tinfirm.conversation;

import java.util.UUID;

import com.flowtivo.tinfirm.shared.level.SecurityLevel;

/**
 * What the AI client of the current request may be shown (ADR-0131, decision 8), implemented by the {@code mcp} module:
 * Tinfirm cannot know a client's model, so the company's admins say which apps see conversations above
 * {@link SecurityLevel#STANDARD}.
 */
public interface ClientLevels {

    /**
     * The highest level of a conversation that the current request's client is shown, in the caller's transaction or
     * one of its own: {@code STANDARD} unless the company lets the app see more, and for a request no AI client made.
     */
    SecurityLevel shownIn(UUID companyId);
}
