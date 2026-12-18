package com.flowtivo.tinfirm.assistant.internal;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.agent.BuiltInAgents;
import com.flowtivo.tinfirm.conversation.ConversationAdmission;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.shared.api.model.CredentialMatch;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;
import com.flowtivo.tinfirm.vault.ScanReport;
import com.flowtivo.tinfirm.vault.VaultService;

/**
 * The check of a member's message to the Setup assistant (ADR-0127), at a conversation's start, at each message and at
 * a retry: the company offers it ({@code ASSISTANT_OFF}); the member's settled runs with it today (UTC) cost less than
 * the cap ({@code ASSISTANT_CAP_REACHED}; a cap of 0 offers it to nobody); none of their other conversations with it
 * has a turn queued or running ({@code ASSISTANT_BUSY}), so that the cap, which counts finished turns, is passed by one
 * turn at most, and parallel conversations cannot pass it further; and the message holds no value of a vault secret and
 * nothing that looks like a credential ({@code CREDENTIAL_IN_MESSAGE}), which the assistant never needs: a secret goes
 * in Tinfirm's own forms. A message to any other agent passes.
 */
@Component
class AssistantAdmission implements ConversationAdmission {

    private final Agents agents;

    private final AssistantSettingsService settings;

    private final AssistantSettingsStore store;

    private final Conversations conversations;

    private final VaultService vault;

    AssistantAdmission(Agents agents, AssistantSettingsService settings, AssistantSettingsStore store,
            Conversations conversations, VaultService vault) {
        this.agents = agents;
        this.settings = settings;
        this.store = store;
        this.conversations = conversations;
        this.vault = vault;
    }

    @Override
    public void admit(UUID companyId, UUID agentId, UUID principalId, @Nullable UUID conversationId, String message) {
        AgentInfo agent = agents.find(companyId, agentId).orElse(null);
        if (agent == null || !BuiltInAgents.SETUP.equals(agent.builtinKey())) {
            return;
        }
        AssistantSettingsStore.Row row = settings.settings(companyId);
        if (!row.enabled()) {
            throw ApiException.conflict(ProblemCode.ASSISTANT_OFF, "The company's admins switched the Setup "
                    + "assistant off");
        }
        // One turn at a time: the lock holds a parallel admission until this one's turn is stored, or rolled back, and
        // only then does it read the spend and the turns, so that it never acts on what it read before it waited.
        store.lockMember(principalId);
        BigDecimal spent = settings.spentToday(companyId, principalId, agentId);
        if (spent.compareTo(row.dailyCapUsd()) >= 0) {
            throw ApiException.conflict(ProblemCode.ASSISTANT_CAP_REACHED, "You reached today's cap of the Setup "
                    + "assistant, " + row.dailyCapUsd().toPlainString() + " USD; it resets at midnight UTC",
                    Map.of("details", Map.of("capUsd", row.dailyCapUsd(), "spentUsd", spent)));
        }
        conversations.turnActiveElsewhere(companyId, agentId, principalId, conversationId).ifPresent(other -> {
            throw ApiException.conflict(ProblemCode.ASSISTANT_BUSY, "Your other conversation with the Setup assistant "
                    + "is still working: it works on one at a time for you. Wait for it to finish, or cancel it.",
                    Map.of("details", Map.of("conversationId", other)));
        });
        ScanReport scan = vault.scan(companyId, message.getBytes(StandardCharsets.UTF_8));
        if (!scan.vaultSecrets().isEmpty() || !scan.formats().isEmpty()) {
            List<CredentialMatch> matches = new ArrayList<>();
            scan.vaultSecrets().forEach(name -> matches.add(new CredentialMatch(CredentialMatch.KindEnum.VAULT_SECRET,
                    name)));
            scan.formats().forEach(name -> matches.add(new CredentialMatch(CredentialMatch.KindEnum.FORMAT, name)));
            throw ApiException.unprocessable(ProblemCode.CREDENTIAL_IN_MESSAGE, "Your message looks like it holds a "
                    + "credential, which the Setup assistant never needs: nothing was sent. Type a secret only in "
                    + "Tinfirm's own forms, which open when you apply a draft or connect an account.",
                    Map.of("credentialMatches", matches));
        }
    }
}
