package com.flowtivo.tinfirm.system;

/**
 * What a system is (the package 1 contract, §3.3); what it offers follows from it. Never changes for a system.
 * {@code SLACK} and {@code TEAMS} are registered from package 5 (its contract, §5.1), each with its bot (I9), and
 * {@code WEBHOOK} from package 5b (§5.12), {@code FEED} from ADR-0129, {@code LINEAR} from ADR-0137, Bitbucket's two
 * editions from ADR-0141; {@code BUZZ} is parked ({@link #registrable}).
 */
public enum SystemKind {
    JIRA_DC, JIRA_CLOUD, GITHUB, GITLAB, GIT, MCP, SLACK, TEAMS, BUZZ, WEBHOOK, FEED, LINEAR, BITBUCKET_CLOUD, BITBUCKET_DC;

    /**
     * Whether systems of this kind are registered: the trackers, the code hosts and MCP servers (package 1), Slack,
     * Teams and the generic webhook (package 5), feeds (ADR-0129), Linear (ADR-0137), Bitbucket (ADR-0141). Buzz is parked.
     */
    public boolean registrable() {
        return switch (this) {
            case JIRA_DC, JIRA_CLOUD, GITHUB, GITLAB, GIT, MCP, SLACK, TEAMS, WEBHOOK, FEED, LINEAR, BITBUCKET_CLOUD,
                    BITBUCKET_DC -> true;
            case BUZZ -> false;
        };
    }

    /**
     * Whether it has a base URL: every kind but {@code GIT} (repositories by URL) and {@code WEBHOOK} (Tinfirm is it).
     * A {@code FEED}'s is the feed's own URL, which Tinfirm reads (ADR-0129).
     */
    public boolean hasBaseUrl() {
        return this != GIT && this != WEBHOOK;
    }

    /** Whether it holds git repositories (contract §3.4). */
    public boolean hasRepositories() {
        return codeHost() || this == GIT;
    }

    /**
     * Whether its tools are Tinfirm's fixed catalogue ({@link FixedTools}): the trackers', and Slack's {@code history}
     * (the package 5 contract, open point 13). Teams and the webhook have none.
     */
    public boolean hasFixedTools() {
        return tracker() || this == SLACK;
    }

    /** Whether it is a tracker or a code host whose fixed tools work on issues: every fixed catalogue but Slack's. */
    public boolean tracker() {
        return switch (this) {
            case JIRA_DC, JIRA_CLOUD, GITHUB, GITLAB, LINEAR, BITBUCKET_CLOUD, BITBUCKET_DC -> true;
            case GIT, MCP, SLACK, TEAMS, BUZZ, WEBHOOK, FEED -> false;
        };
    }

    /** Whether it is a Jira site, of either edition. */
    public boolean jira() {
        return this == JIRA_DC || this == JIRA_CLOUD;
    }

    /** Whether it is a code host with an API: change requests, and closing without a workflow. */
    public boolean codeHost() {
        return this == GITHUB || this == GITLAB || bitbucket();
    }

    /** Whether it is Bitbucket, of either edition: change requests are its only subjects, and it has no labels. */
    public boolean bitbucket() {
        return this == BITBUCKET_CLOUD || this == BITBUCKET_DC;
    }

    /**
     * Whether its issues have a status of a workflow that Tinfirm reads and changes: Jira's by its transitions,
     * Linear's by its team's states (ADR-0137).
     */
    public boolean workflow() {
        return jira() || this == LINEAR;
    }

    /**
     * Whether an agent may call tools on it, and so send it what it passes as their arguments: every kind with tools,
     * fixed ({@link #hasFixedTools}: the trackers, the code hosts but {@code GIT}, Slack's {@code history}) or the
     * server's own ({@link #hasCatalogue}: MCP). What a conversation read elsewhere may reach such a system, as the
     * arguments of a READ tool too (the security review of 2026-10-27, D3, an accepted risk with a cap of
     * {@link SystemTools#MAX_ARGUMENT_BYTES} per call); its page says so. {@code GIT}, {@code TEAMS} and
     * {@code WEBHOOK} and {@code FEED} have no tool.
     */
    public boolean receivesData() {
        return hasFixedTools() || hasCatalogue();
    }

    /** Whether its tools are the server's own catalogue, read and confirmed (contract §3.5). */
    public boolean hasCatalogue() {
        return this == MCP;
    }

    /**
     * Whether accounts on it may sign in with OAuth through the system's app: on Slack the app's user scopes, for
     * {@code history}'s accounts (the package 5 contract, open point 13).
     */
    public boolean oauth() {
        return tracker() || this == MCP || this == SLACK;
    }

    /**
     * Whether its credentials may be an OAuth client's own ({@code client_credentials}, {@link ClientCredentials}):
     * Jira Cloud, for an Atlassian service account's OAuth 2.0 credential, and Linear, for an OAuth application that
     * acts as itself (ADR-0137).
     */
    public boolean clientCredentials() {
        return this == JIRA_CLOUD || this == LINEAR;
    }

    /**
     * Whether its triggers fire on its deliveries (ADR-0129): a {@code WEBHOOK}'s, which senders post, and a
     * {@code FEED}'s, the new items Tinfirm reads. Both are received, stored, listed and fired by the same code.
     */
    public boolean delivers() {
        return this == WEBHOOK || this == FEED;
    }

    /** A chat system, which may have a bot (I9). */
    public boolean chat() {
        return this == SLACK || this == TEAMS || this == BUZZ;
    }

    /** The kind as people name it, for the words of a problem or a refusal: never the enum's name. */
    public String label() {
        return switch (this) {
            case JIRA_DC -> "Jira Data Center";
            case JIRA_CLOUD -> "Jira Cloud";
            case GITHUB -> "GitHub";
            case GITLAB -> "GitLab";
            case GIT -> "Git";
            case MCP -> "MCP server";
            case SLACK -> "Slack";
            case TEAMS -> "Microsoft Teams";
            case BUZZ -> "Buzz";
            case WEBHOOK -> "Webhook";
            case FEED -> "Feed";
            case LINEAR -> "Linear";
            case BITBUCKET_CLOUD -> "Bitbucket Cloud";
            case BITBUCKET_DC -> "Bitbucket Data Center";
        };
    }
}
