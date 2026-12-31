package com.flowtivo.tinfirm.identity;

import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * The AI apps that members connected to a company's MCP endpoint with OAuth (ADR-0045), for the admins who say which of
 * them see conversations above Standard (ADR-0131, decision 8). An app is known by its client id: the address of the
 * metadata document its maker publishes, or a built-in client's own.
 */
public interface ConnectedApps {

    /**
     * An app.
     *
     * @param name    the client's own name, as its consent showed it; the client id for one never connected here
     * @param domain  the host of its metadata document; null for a built-in client
     * @param members how many members have a connection of it to the company that still works
     */
    record App(String clientId, String name, @Nullable String domain, int members) {
    }

    /** The apps with a working connection to the company, by name. */
    List<App> connectedTo(UUID companyId);

    /** The app of a client id, connected or not, with no members counted. */
    App describe(String clientId);

    /** Whether the text can be an app's client id: a metadata document's address, or a built-in client's id. */
    boolean valid(String clientId);
}
