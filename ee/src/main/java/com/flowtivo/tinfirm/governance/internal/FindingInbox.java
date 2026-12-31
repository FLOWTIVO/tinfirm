package com.flowtivo.tinfirm.governance.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.util.List;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.conversation.InboxItems;
import com.flowtivo.tinfirm.shared.api.model.InboxItem;
import com.flowtivo.tinfirm.shared.api.model.InboxItemKind;
import com.flowtivo.tinfirm.shared.api.model.InboxSecurityFindings;
import com.flowtivo.tinfirm.shared.directory.AgentDisplayNames;
import com.flowtivo.tinfirm.shared.licence.Feature;
import com.flowtivo.tinfirm.shared.licence.Licensing;

/**
 * The inbox's {@code SECURITY_FINDINGS} item (ADR-0125, decision 13; CONVENTIONS §15.33), computed when the inbox is
 * read: the open findings of severity {@code HIGH}, as one item however many they are, for those who read the findings
 * ({@code VIEW_AUDIT}: OWNER, ADMIN and an instance admin acting in the company). The reader is the one to act, so it
 * is not dismissible: it leaves once each has a status. Other severities stay on the Findings page. It names the agent
 * and the rule, as the finding does, never a conversation.
 */
@Component
class FindingInbox implements InboxItems {

    private final RunReviewStore store;

    private final RunRules rules;

    private final AgentDisplayNames agents;

    private final Licensing licensing;

    FindingInbox(RunReviewStore store, RunRules rules, AgentDisplayNames agents, Licensing licensing) {
        this.store = store;
        this.rules = rules;
        this.agents = agents;
        this.licensing = licensing;
    }

    @Override
    @Transactional(readOnly = true)
    public List<Item> itemsFor(Caller caller, int limit) {
        if (!caller.admin() || limit < 1 || !licensing.has(Feature.RUN_REVIEW)) {
            return List.of();
        }
        return store.serious(caller.companyId()).map(this::item).stream().toList();
    }

    private Item item(RunReviewStore.Serious serious) {
        RunReviewStore.FindingRow newest = serious.newest();
        return new Item(serious.since(), new InboxItem(InboxItemKind.SECURITY_FINDINGS, ts(serious.since()))
            .securityFindings(new InboxSecurityFindings(serious.count(), newest.id(),
                    rules.find(newest.ruleId()).map(RunRule::title).orElse(newest.ruleId()), newest.agentId())
                .newestAgentName(agents.names(List.of(newest.agentId())).get(newest.agentId())))
            .noticeKey(InboxItems.key(InboxItemKind.SECURITY_FINDINGS, newest.id()))
            .dismissible(false));
    }
}
