package com.flowtivo.tinfirm.conversation;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.agent.SettingsOwner;
import com.flowtivo.tinfirm.model.ModelAccessChoice;
import com.flowtivo.tinfirm.runner.RuntimeKind;
import com.flowtivo.tinfirm.shared.level.SecurityLevel;
import com.flowtivo.tinfirm.shared.security.Sha256;

/**
 * A conversation as other modules and the conversation module's parts see it (the package 3 contract, §3.8): one agent,
 * one place, one person it acts for and who pays, its accounts and model access fixed for its life. A trigger's
 * conversation (the package 4 contract, §3.4) has no person: it acts for its author and is paid by its payer, which
 * only {@code conversation_rebind} changes after a reassignment (§11).
 *
 * @param key               {@code {base}-{n}}, unique in the company and never reused (I12): the branch
 *                          {@code agent/{key}}
 * @param personPrincipalId the member it acts for, is paid by and is seen by; null for a trigger's conversation
 * @param subject           what it is about; null for no subject
 * @param runtime           fixed at its start (open point 3)
 * @param payerPrincipalId  who pays (I10): the person
 * @param modelAccess       the person's budget or a subscription on their personal host, fixed at the start; null for
 *                          a subscription whose host was removed (nothing pays any more)
 * @param subscriptionLabel the subscription's label, kept after its host was removed; null for the budget
 * @param workspace         the repositories of its turns, in order (§5.6): the start's, plus approved requests
 * @param grantedHosts      the network hosts approved requests gave it, normalized
 * @param turnStatus        the latest turn's status; null before the first
 * @param waitingReason     what it waits on in detail: {@code QUESTION}, {@code APPROVAL}, {@code ACCOUNT},
 *                          {@code FAILED} on the person, {@code RUNNING} on the agent, the run's queue reason on the
 *                          runner; null for {@link WaitingOn#NONE}
 * @param triggerId         a trigger's conversation's trigger; null for a personal one
 * @param authorPrincipalId a trigger's conversation's author: its trigger's when it started (or when it was rebound);
 *                          null for a personal one
 * @param chainDepth        0, or the depth of a conversation fired by a subject Tinfirm created (§5.6), at most 3
 * @param branch            the branch its runs work on, fixed at its start: {@code agent/{key}-{suffix}}, the suffix
 *                          taken from its id ({@link #newBranch}), so that two conversations never share one, even with
 *                          the same key (two instances, a restore, R20-6); null for a conversation from before, whose
 *                          branch is {@code agent/{key}} ({@link #branchName})
 * @param shadow            whether it is a shadow conversation (ADR-0126): started by a trigger in shadow mode, or open
 *                          when its trigger entered it. Nothing it would write outside Tinfirm is written; each write
 *                          is recorded as a proposal. Once true it stays true
 * @param securityLevel     the strictest level of what its turns have read (ADR-0131): their systems, the
 *                          repositories of its workspace, the subject or place it began on. It never goes down, and
 *                          the model of each turn must meet it
 * @param candidateId       a test's (ADR-0138): what its turns use in place of the agent's version, fixed at its start.
 *                          A test is a person's conversation and always a shadow conversation; null for any other
 */
public record ConversationInfo(UUID id, UUID companyId, UUID agentId, String key, String title, Place place,
        Origin origin, @Nullable UUID personPrincipalId, @Nullable Subject subject, RuntimeKind runtime,
        UUID payerPrincipalId, @Nullable ModelAccessChoice modelAccess, @Nullable String subscriptionLabel,
        List<WorkspaceEntry> workspace, List<String> grantedHosts, State state, @Nullable EndedReason endedReason,
        @Nullable Instant endedAt, @Nullable TurnStatus turnStatus, WaitingOn waitingOn,
        @Nullable String waitingReason, @Nullable Instant waitingSince, int turnCount, @Nullable UUID activeRunId,
        @Nullable UUID lastRunId, @Nullable Instant lastTurnAt, Instant createdAt, Instant updatedAt,
        @Nullable UUID triggerId, @Nullable UUID authorPrincipalId, int chainDepth, @Nullable String branch,
        boolean shadow, SecurityLevel securityLevel, @Nullable UUID candidateId) {

    /** The longest key: the branch {@code agent/{key}} fits a branch name of 100 characters. */
    public static final int MAX_KEY_LENGTH = 93;

    /** The longest base of a key, before {@code -{n}}. */
    public static final int MAX_KEY_BASE_LENGTH = 80;

    /** The most repositories a workspace holds (the protocol's {@code run.assign}). */
    public static final int MAX_WORKSPACE = 20;

    /** The most hosts approved requests give one conversation. */
    public static final int MAX_GRANTED_HOSTS = 100;

    /** A branch name is at most this long. */
    public static final int MAX_BRANCH_LENGTH = 100;

    /** The characters of a branch's suffix: RFC 4648's base32 alphabet, lower-cased. */
    private static final String SUFFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

    /** The length of a branch's suffix: 30 bits of the id's hash. */
    static final int SUFFIX_LENGTH = 6;

    public ConversationInfo {
        workspace = List.copyOf(workspace);
        grantedHosts = List.copyOf(grantedHosts);
        if ((personPrincipalId == null) == (triggerId == null) || (triggerId == null) != (authorPrincipalId == null)) {
            throw new IllegalArgumentException("A conversation belongs to a person or to a trigger with its author (T4)");
        }
        if (shadow && triggerId == null && candidateId == null) {
            throw new IllegalArgumentException("Only a trigger's conversation, or a test, is a shadow conversation "
                    + "(ADR-0126, ADR-0138)");
        }
        if (candidateId != null && (!shadow || triggerId != null)) {
            throw new IllegalArgumentException("A test is a person's shadow conversation (ADR-0138)");
        }
    }

    /** A conversation of the level {@code STANDARD}: a new one, before its first turn. */
    public ConversationInfo(UUID id, UUID companyId, UUID agentId, String key, String title, Place place,
            Origin origin, @Nullable UUID personPrincipalId, @Nullable Subject subject, RuntimeKind runtime,
            UUID payerPrincipalId, @Nullable ModelAccessChoice modelAccess, @Nullable String subscriptionLabel,
            List<WorkspaceEntry> workspace, List<String> grantedHosts, State state, @Nullable EndedReason endedReason,
            @Nullable Instant endedAt, @Nullable TurnStatus turnStatus, WaitingOn waitingOn,
            @Nullable String waitingReason, @Nullable Instant waitingSince, int turnCount, @Nullable UUID activeRunId,
            @Nullable UUID lastRunId, @Nullable Instant lastTurnAt, Instant createdAt, Instant updatedAt,
            @Nullable UUID triggerId, @Nullable UUID authorPrincipalId, int chainDepth, @Nullable String branch,
            boolean shadow) {
        this(id, companyId, agentId, key, title, place, origin, personPrincipalId, subject, runtime, payerPrincipalId,
                modelAccess, subscriptionLabel, workspace, grantedHosts, state, endedReason, endedAt, turnStatus,
                waitingOn, waitingReason, waitingSince, turnCount, activeRunId, lastRunId, lastTurnAt, createdAt,
                updatedAt, triggerId, authorPrincipalId, chainDepth, branch, shadow, SecurityLevel.STANDARD, null);
    }

    /** A conversation that is not a shadow conversation. */
    public ConversationInfo(UUID id, UUID companyId, UUID agentId, String key, String title, Place place,
            Origin origin, @Nullable UUID personPrincipalId, @Nullable Subject subject, RuntimeKind runtime,
            UUID payerPrincipalId, @Nullable ModelAccessChoice modelAccess, @Nullable String subscriptionLabel,
            List<WorkspaceEntry> workspace, List<String> grantedHosts, State state, @Nullable EndedReason endedReason,
            @Nullable Instant endedAt, @Nullable TurnStatus turnStatus, WaitingOn waitingOn,
            @Nullable String waitingReason, @Nullable Instant waitingSince, int turnCount, @Nullable UUID activeRunId,
            @Nullable UUID lastRunId, @Nullable Instant lastTurnAt, Instant createdAt, Instant updatedAt,
            @Nullable UUID triggerId, @Nullable UUID authorPrincipalId, int chainDepth, @Nullable String branch) {
        this(id, companyId, agentId, key, title, place, origin, personPrincipalId, subject, runtime, payerPrincipalId,
                modelAccess, subscriptionLabel, workspace, grantedHosts, state, endedReason, endedAt, turnStatus,
                waitingOn, waitingReason, waitingSince, turnCount, activeRunId, lastRunId, lastTurnAt, createdAt,
                updatedAt, triggerId, authorPrincipalId, chainDepth, branch, false);
    }

    /** A conversation without a branch of its own: one from before branches carried a suffix, and the tests'. */
    public ConversationInfo(UUID id, UUID companyId, UUID agentId, String key, String title, Place place,
            Origin origin, @Nullable UUID personPrincipalId, @Nullable Subject subject, RuntimeKind runtime,
            UUID payerPrincipalId, @Nullable ModelAccessChoice modelAccess, @Nullable String subscriptionLabel,
            List<WorkspaceEntry> workspace, List<String> grantedHosts, State state, @Nullable EndedReason endedReason,
            @Nullable Instant endedAt, @Nullable TurnStatus turnStatus, WaitingOn waitingOn,
            @Nullable String waitingReason, @Nullable Instant waitingSince, int turnCount, @Nullable UUID activeRunId,
            @Nullable UUID lastRunId, @Nullable Instant lastTurnAt, Instant createdAt, Instant updatedAt,
            @Nullable UUID triggerId, @Nullable UUID authorPrincipalId, int chainDepth) {
        this(id, companyId, agentId, key, title, place, origin, personPrincipalId, subject, runtime, payerPrincipalId,
                modelAccess, subscriptionLabel, workspace, grantedHosts, state, endedReason, endedAt, turnStatus,
                waitingOn, waitingReason, waitingSince, turnCount, activeRunId, lastRunId, lastTurnAt, createdAt,
                updatedAt, triggerId, authorPrincipalId, chainDepth, null, false);
    }

    /** A personal conversation (package 3), with no trigger. */
    public ConversationInfo(UUID id, UUID companyId, UUID agentId, String key, String title, Place place,
            Origin origin, UUID personPrincipalId, @Nullable Subject subject, RuntimeKind runtime,
            UUID payerPrincipalId, @Nullable ModelAccessChoice modelAccess, @Nullable String subscriptionLabel,
            List<WorkspaceEntry> workspace, List<String> grantedHosts, State state, @Nullable EndedReason endedReason,
            @Nullable Instant endedAt, @Nullable TurnStatus turnStatus, WaitingOn waitingOn,
            @Nullable String waitingReason, @Nullable Instant waitingSince, int turnCount, @Nullable UUID activeRunId,
            @Nullable UUID lastRunId, @Nullable Instant lastTurnAt, Instant createdAt, Instant updatedAt) {
        this(id, companyId, agentId, key, title, place, origin, personPrincipalId, subject, runtime, payerPrincipalId,
                modelAccess, subscriptionLabel, workspace, grantedHosts, state, endedReason, endedAt, turnStatus,
                waitingOn, waitingReason, waitingSince, turnCount, activeRunId, lastRunId, lastTurnAt, createdAt,
                updatedAt, null, null, 0);
    }

    public boolean open() {
        return state == State.OPEN;
    }

    /** The branch its runs work on: its own, or {@code agent/{key}} for a conversation from before. */
    public String branchName() {
        return branch != null ? branch : "agent/" + key;
    }

    /** This conversation with its own branch, {@link #newBranch} of its key and id. */
    public ConversationInfo withNewBranch() {
        return new ConversationInfo(id, companyId, agentId, key, title, place, origin, personPrincipalId, subject,
                runtime, payerPrincipalId, modelAccess, subscriptionLabel, workspace, grantedHosts, state, endedReason,
                endedAt, turnStatus, waitingOn, waitingReason, waitingSince, turnCount, activeRunId, lastRunId,
                lastTurnAt, createdAt, updatedAt, triggerId, authorPrincipalId, chainDepth, newBranch(key, id),
                shadow, securityLevel, candidateId);
    }

    /** This conversation at the security level (ADR-0131): a new one, at its start's level. */
    public ConversationInfo withSecurityLevel(SecurityLevel level) {
        return new ConversationInfo(id, companyId, agentId, key, title, place, origin, personPrincipalId, subject,
                runtime, payerPrincipalId, modelAccess, subscriptionLabel, workspace, grantedHosts, state, endedReason,
                endedAt, turnStatus, waitingOn, waitingReason, waitingSince, turnCount, activeRunId, lastRunId,
                lastTurnAt, createdAt, updatedAt, triggerId, authorPrincipalId, chainDepth, branch, shadow, level,
                candidateId);
    }

    /** This conversation as a shadow conversation, or not (ADR-0126): its trigger's setting when it starts. */
    public ConversationInfo withShadow(boolean inShadow) {
        return new ConversationInfo(id, companyId, agentId, key, title, place, origin, personPrincipalId, subject,
                runtime, payerPrincipalId, modelAccess, subscriptionLabel, workspace, grantedHosts, state, endedReason,
                endedAt, turnStatus, waitingOn, waitingReason, waitingSince, turnCount, activeRunId, lastRunId,
                lastTurnAt, createdAt, updatedAt, triggerId, authorPrincipalId, chainDepth, branch, inShadow,
                securityLevel, candidateId);
    }

    /** This conversation as a test of the candidate (ADR-0138), which makes it a shadow conversation. */
    public ConversationInfo asTestOf(UUID candidate) {
        return new ConversationInfo(id, companyId, agentId, key, title, place, origin, personPrincipalId, subject,
                runtime, payerPrincipalId, modelAccess, subscriptionLabel, workspace, grantedHosts, state, endedReason,
                endedAt, turnStatus, waitingOn, waitingReason, waitingSince, turnCount, activeRunId, lastRunId,
                lastTurnAt, createdAt, updatedAt, triggerId, authorPrincipalId, chainDepth, branch, true,
                securityLevel, candidate);
    }

    /**
     * The branch of a new conversation: {@code agent/{key}-{suffix}}, the suffix six characters of base32 of the
     * SHA-256 of its id. The key is a valid branch name already (V005, I12) and is cut so that the whole fits
     * {@value #MAX_BRANCH_LENGTH} characters. A key alone repeats across instances and after a restore resets the key
     * counter; the id never does, so a new conversation never starts from another one's branch (R20-6).
     */
    public static String newBranch(String key, UUID id) {
        byte[] hash = Sha256.of(id.toString());
        long bits = ((hash[0] & 0xffL) << 24) | ((hash[1] & 0xffL) << 16) | ((hash[2] & 0xffL) << 8)
                | (hash[3] & 0xffL);
        StringBuilder suffix = new StringBuilder(SUFFIX_LENGTH);
        for (int i = 0; i < SUFFIX_LENGTH; i++) {
            suffix.append(SUFFIX_ALPHABET.charAt((int) ((bits >>> (27 - 5 * i)) & 31)));
        }
        String prefix = "agent/";
        int room = MAX_BRANCH_LENGTH - prefix.length() - 1 - SUFFIX_LENGTH;
        String base = key.length() > room ? key.substring(0, room) : key;
        while (!base.isEmpty() && (base.endsWith("-") || base.endsWith("."))) {
            base = base.substring(0, base.length() - 1);
        }
        return prefix + (base.isEmpty() ? "work" : base) + "-" + suffix;
    }

    /** Whether a trigger started it (the package 4 contract, §3.4). */
    public boolean triggered() {
        return triggerId != null;
    }

    /**
     * Whom its turns act for, whose entitlements its bindings and tools are checked against: its person, or a
     * trigger's conversation's author.
     */
    public UUID actingPrincipalId() {
        return Objects.requireNonNull(personPrincipalId != null ? personPrincipalId : authorPrincipalId);
    }

    /** Whether it is a test of its agent (ADR-0138). */
    public boolean test() {
        return candidateId != null;
    }

    /** Whose settings of the agent its turns use: its person's, its trigger's, or what a test tries. */
    public SettingsOwner settingsOwner() {
        if (candidateId != null) {
            return new SettingsOwner.Candidate(Objects.requireNonNull(personPrincipalId), candidateId);
        }
        return triggerId != null ? new SettingsOwner.Trigger(triggerId)
                : new SettingsOwner.Person(Objects.requireNonNull(personPrincipalId));
    }

    /**
     * Where a conversation is held: a Tinfirm thread (package 3); a tracker's issue or a schedule's firing (a
     * trigger's, package 4); a chat thread (a direct message, a channel trigger's thread) or a webhook's subject
     * (package 5).
     */
    public enum Place {
        TINFIRM_THREAD, CHAT_THREAD, TRACKER_ISSUE, SCHEDULE,
        /** A webhook trigger's conversation (the package 5 contract, §5.12, open point 17): its results stay in Tinfirm. */
        WEBHOOK
    }

    /** Where it was started: in the app (package 3), by a trigger (package 4); the others are reserved. */
    public enum Origin {
        APP, CLIENT, DIRECT_MESSAGE, TRIGGER
    }

    /** {@code OPEN}, or {@code ENDED}, which is final. */
    public enum State {
        OPEN, ENDED
    }

    /**
     * Why it ended: a person ended it (its person or OWNER; a trigger's author, team or an admin), its agent was
     * deleted, its person left. Package 4 adds a trigger's: its author left ({@code AUTHOR_LEFT}, kept for the record:
     * since the review of the package 4 contract, §11, such a conversation waits for the reassignment instead), its
     * trigger was deleted, its subject closed, the next firing of its schedule started ({@code SUPERSEDED}). Package 5 adds a
     * Teams direct message's next conversation ({@code SUPERSEDED} too) and its chat system removed
     * ({@code SYSTEM_REMOVED}). A test's one turn ended, or its case was deleted ({@code TEST_DONE}, ADR-0138).
     */
    public enum EndedReason {
        USER, AGENT_DELETED, PERSON_LEFT, AUTHOR_LEFT, TRIGGER_DELETED, SUBJECT_CLOSED, SUPERSEDED, SYSTEM_REMOVED,
        TEST_DONE
    }

    /** The latest turn's status. */
    public enum TurnStatus {
        QUEUED, RUNNING, WAITING, SUCCEEDED, FAILED, CANCELLED
    }

    /** Whom the conversation waits on (today's resolver, ADR-0028). */
    public enum WaitingOn {
        PERSON, AGENT, RUNNER, NONE
    }

    /**
     * The subject, a reference and not a copy (open point 4): a company system with issues or change requests, the key
     * people know, its link and the title given at the start.
     *
     * @param systemId null once the system was removed
     */
    public record Subject(@Nullable UUID systemId, String key, @Nullable String url, @Nullable String title) {

        public Subject {
            Objects.requireNonNull(key, "key");
        }
    }

    /**
     * A repository of the workspace (§5.6).
     *
     * @param readOnly whether it was given read-only: the agent's access {@code READ} at the start, or an approval
     *                 that gave {@code READ}. A binding's read-only grant makes it read-only at each turn as well
     * @param source   {@code AGENT}: the agent's or the settings' at the start, which leaves when the agent no longer
     *                 lists it; {@code REQUESTED}: an approved request
     */
    public record WorkspaceEntry(UUID repositoryId, boolean readOnly, Source source) {

        public enum Source {
            AGENT, REQUESTED
        }
    }
}
