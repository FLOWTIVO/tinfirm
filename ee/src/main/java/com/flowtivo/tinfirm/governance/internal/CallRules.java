package com.flowtivo.tinfirm.governance.internal;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentAccessUsage;
import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.conversation.CallChecks;
import com.flowtivo.tinfirm.shared.api.model.RunReviewCallRule;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.vault.ScanReport;
import com.flowtivo.tinfirm.vault.VaultService;

import tools.jackson.databind.JsonNode;

/**
 * The fixed rules that look at a tool call nobody approves (ADR-0142, decision 1), in the caller's transaction and
 * tenant context. They ask no model and take no time: what they flag a model judges, or a person, and a credential
 * always a person.
 */
@Component
class CallRules {

    /** How far back a use of the tool makes it known, as the review's baseline (ADR-0125). */
    static final Duration PERIOD = RunFactsReader.BASELINE_PERIOD;

    /** So many characters without a shape in a row write nothing in any script or emoji. */
    static final int HIDDEN_RUN = 4;

    /**
     * A rule that flagged the call.
     *
     * @param why what it found, a sentence of Tinfirm's for a person and for a model
     */
    record Flag(RunReviewCallRule rule, String why) {
    }

    private final AgentAccessUsage usage;

    private final ObjectProvider<AuditRunEvents> events;

    private final VaultService vault;

    private final TimeSource time;

    /** The tools flagged as new, by run: a later call of one is too, before the first one's event is written. */
    private final Recent flagged = new Recent();

    CallRules(AgentAccessUsage usage, ObjectProvider<AuditRunEvents> events, VaultService vault, TimeSource time) {
        this.usage = usage;
        this.events = events;
        this.vault = vault;
        this.time = time;
    }

    /** What those of {@code rules} that match say, in their order. */
    List<Flag> flags(CallChecks.Call call, Collection<RunReviewCallRule> rules) {
        String texts = texts(call.arguments());
        List<Flag> found = new ArrayList<>();
        for (RunReviewCallRule rule : rules) {
            String why = switch (rule) {
                case NEW_TOOL -> call.changes() && isNew(call)
                        ? "The agent has not used this tool on this system in the last " + PERIOD.toDays() + " days."
                        : null;
                case SECRET -> secret(vault.scan(call.companyId(), texts.getBytes(StandardCharsets.UTF_8)));
                case HIDDEN_TEXT -> hides(texts) ? "Its text holds characters that a person cannot see." : null;
            };
            if (why != null) {
                found.add(new Flag(rule, why));
            }
        }
        return found;
    }

    /**
     * Whether the agent has not called this tool on this system since {@link #PERIOD}, by the counts of its access review
     * (ADR-0128); or did so for the first time in this run, whose every call of it is one of a new tool, so that a
     * harmless first call opens nothing.
     */
    private boolean isNew(CallChecks.Call call) {
        String tool = call.runId() + " " + call.systemId() + " " + call.tool();
        UUID companyId = call.companyId();
        LocalDate since = time.now().minus(PERIOD).atZone(ZoneOffset.UTC).toLocalDate();
        if (!usage.calledSince(companyId, call.agentId(), call.systemId(), call.tool(), since)) {
            flagged.add(tool);
            return true;
        }
        return call.runId() != null && (flagged.contains(tool) || events.getObject()
            .flaggedAsNew(companyId, call.runId(), call.systemId(), call.tool()));
    }

    /** What the vault's scan found, without a secret's name: who decides may not be somebody who sees the vault. */
    private static @Nullable String secret(ScanReport found) {
        if (!found.vaultSecrets().isEmpty()) {
            return "It carries the value of a secret in the company's vault.";
        }
        return found.formats().isEmpty() ? null
                : "It carries what looks like a credential (" + String.join(", ", found.formats()) + ").";
    }

    /** Every text of the arguments, names included, each on a line of its own and as its system gets it: not escaped. */
    static String texts(JsonNode arguments) {
        StringBuilder texts = new StringBuilder();
        collect(arguments, texts);
        return texts.toString();
    }

    private static void collect(JsonNode node, StringBuilder texts) {
        if (node.isString()) {
            texts.append(node.asString()).append('\n');
        }
        else if (node.isObject()) {
            node.properties().forEach(property -> {
                texts.append(property.getKey()).append('\n');
                collect(property.getValue(), texts);
            });
        }
        else if (node.isArray()) {
            node.forEach(item -> collect(item, texts));
        }
    }

    /**
     * Whether the text holds what a person who reads it cannot see: a tag character outside an emoji flag, a control that
     * reorders what is shown, or at least {@value #HIDDEN_RUN} characters without a shape in a row. Single ones belong to
     * emoji and to several scripts.
     */
    static boolean hides(String text) {
        int run = 0;
        boolean flag = false;
        for (int at = 0; at < text.length();) {
            int character = text.codePointAt(at);
            at += Character.charCount(character);
            boolean tag = character >= 0xE0000 && character <= 0xE007F;
            if (tag && !flag || character >= 0x202A && character <= 0x202E
                    || character >= 0x2066 && character <= 0x2069) {
                return true;
            }
            // A flag such as Scotland's: a black flag, tag characters and the tag that ends them.
            flag = character == 0x1F3F4 || tag && character != 0xE007F;
            run = shapeless(character) ? run + 1 : 0;
            if (run >= HIDDEN_RUN) {
                return true;
            }
        }
        return false;
    }

    /** Joiners, spaces without a width, marks of direction and variation selectors. */
    private static boolean shapeless(int character) {
        return character >= 0x200B && character <= 0x200F || character >= 0x2060 && character <= 0x2064
                || character >= 0xFE00 && character <= 0xFE0F || character >= 0xE0100 && character <= 0xE01EF
                || character == 0xFEFF || character == 0x034F || character == 0x180E;
    }
}
