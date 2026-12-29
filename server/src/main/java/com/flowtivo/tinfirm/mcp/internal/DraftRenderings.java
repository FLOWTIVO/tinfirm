package com.flowtivo.tinfirm.mcp.internal;

import static com.flowtivo.tinfirm.mcp.internal.Renderings.bool;
import static com.flowtivo.tinfirm.mcp.internal.Renderings.items;
import static com.flowtivo.tinfirm.mcp.internal.Renderings.joined;
import static com.flowtivo.tinfirm.mcp.internal.Renderings.nextPage;
import static com.flowtivo.tinfirm.mcp.internal.Renderings.nonNull;
import static com.flowtivo.tinfirm.mcp.internal.Renderings.optional;
import static com.flowtivo.tinfirm.mcp.internal.Renderings.plural;
import static com.flowtivo.tinfirm.mcp.internal.Renderings.quoted;
import static com.flowtivo.tinfirm.mcp.internal.Renderings.s;
import static com.flowtivo.tinfirm.mcp.internal.Renderings.strings;

import java.util.List;

import org.jspecify.annotations.Nullable;

import tools.jackson.databind.JsonNode;

/**
 * The text renderings of the draft tools (ADR-0132) and of what a draft names, from the same JSON as the result's
 * {@code structuredContent}, as {@link SetupRenderings} does for the setup: names people chose stand in a labelled
 * block. A draft's body is not repeated: the client wrote it, and it is in {@code structuredContent}.
 */
final class DraftRenderings {

    private DraftRenderings() {
    }

    /** What a draft tool answers: {@code {draft, link, preview?}}. */
    static String drafted(JsonNode result, boolean made) {
        JsonNode draft = result.get("draft");
        ResultText text = new ResultText();
        text.line((made ? "Drafted" : "This draft waits already") + ": " + s(draft, "id") + " (" + s(draft, "kind")
                + "). Nothing changed in Tinfirm yet.");
        text.line("Tell the person what it does and give them this link, where they review it, adjust it if they want "
                + "and apply or discard it: " + s(result, "link"));
        text.line("Do not say it is done before they applied it; list_drafts shows when they did.");
        List<String> first = strings(draft.get("dependsOn"));
        if (!first.isEmpty()) {
            text.field("They apply first", String.join(", ", first));
        }
        JsonNode preview = result.get("preview");
        if (preview != null && preview.isObject()) {
            preview(text, preview);
        }
        return text.build();
    }

    /** What the trigger's save would make, as its editor shows it. */
    private static void preview(ResultText text, JsonNode preview) {
        JsonNode payer = preview.get("payer");
        if (payer != null && payer.isObject()) {
            text.field("Paid by", s(payer, "principalId") + ", " + s(payer, "state") + optional(": ", s(payer,
                    "reason")));
        }
        JsonNode hosts = preview.get("hosts");
        if (hosts != null && hosts.isObject() && !bool(hosts, "runnable")) {
            text.line("No runner host can run it now" + optional(": ", s(hosts, "reason")) + ".");
        }
        for (JsonNode account : items(preview.get("accounts"))) {
            if (!"OK".equals(s(account, "status"))) {
                text.line("Its account on the system " + s(account, "systemId") + " is " + s(account, "status")
                        + ": the person reconnects it in Tinfirm.");
            }
        }
        for (JsonNode system : items(preview.get("unavailableSystems"))) {
            text.line("It has no account on the system " + s(system, "systemId") + ", so its runs cannot use it: "
                    + "draft_account_connection asks the person for one.");
        }
        JsonNode open = preview.get("openToAnyone");
        if (open != null && open.isObject() && bool(open, "acknowledgementNeeded")) {
            text.line("People outside the company can fire it while tools that write run without asking: the person "
                    + "is warned and has to confirm that when they apply it.");
        }
        if (joined(preview.get("nextFirings")) != null) {
            text.field("Next firings", joined(preview.get("nextFirings")));
        }
        text.open("the trigger in one sentence, and Tinfirm's warnings, with the names people chose");
        text.line(nonNull(s(preview, "sentence")));
        for (String warning : strings(preview.get("warnings"))) {
            text.line("Warning: " + warning);
        }
        text.close();
    }

    static String drafts(JsonNode list, String link) {
        ResultText text = new ResultText();
        List<JsonNode> items = items(list.get("items"));
        long waiting = items.stream().filter(draft -> "PROPOSED".equals(s(draft, "state"))).count();
        text.line(items.isEmpty() ? "No AI client drafted anything for the person."
                : plural(items.size(), "draft") + ", " + waiting + " waiting for the person: " + link);
        for (JsonNode draft : items) {
            text.line("- Draft " + s(draft, "id") + ": " + s(draft, "kind") + ", " + s(draft, "state")
                    + optional(" at ", s(draft, "decidedAt")) + optional(", changes ", s(draft, "targetId"))
                    + optional(", made or changed ", s(draft, "objectId")) + optional(", after ", joined(draft.get(
                            "dependsOn"))) + ", drafted at " + s(draft, "createdAt"));
        }
        if (!items.isEmpty()) {
            text.open("what each draft makes or changes, and the client that drafted it");
            for (JsonNode draft : items) {
                text.line("- " + s(draft, "id") + ": " + quoted(s(draft, "title")) + optional(", from ", s(draft,
                        "clientName")));
            }
            text.close();
        }
        return text.build();
    }

    static String choices(JsonNode choices) {
        ResultText text = new ResultText();
        List<JsonNode> items = items(choices.get("items"));
        text.line(items.isEmpty() ? "The person can use nobody's accounts for this trigger."
                : "Whose accounts and budget the trigger's runs may use; give one's principal as runAs.");
        for (JsonNode choice : items) {
            text.line("- Principal " + s(choice, "principalId") + " (" + ("MEMBER".equals(s(choice, "kind"))
                    ? "the person" : "a service account") + ")" + budget(choice.get("budget")));
            for (JsonNode system : items(choice.get("systems"))) {
                text.line("  system " + s(system, "systemId") + ": " + s(system, "status") + optional(", access ",
                        s(system, "access")));
            }
        }
        if (!items.isEmpty()) {
            text.open("the names of the people, service accounts and systems");
            for (JsonNode choice : items) {
                text.line("- " + s(choice, "principalId") + ": " + nonNull(s(choice, "name")));
                for (JsonNode system : items(choice.get("systems"))) {
                    text.line("  " + s(system, "systemId") + ": " + nonNull(s(system, "systemName")));
                }
            }
            text.close();
        }
        return text.build();
    }

    private static String budget(@Nullable JsonNode budget) {
        if (budget == null || !budget.isObject()) {
            return "";
        }
        JsonNode models = budget.get("models");
        String allowed = models != null && models.isArray() ? models.isEmpty() ? ", any model of the gateway"
                : ", models " + joined(models) : "";
        return ", budget " + s(budget, "state") + optional(" (", s(budget, "reason"), ")") + allowed;
    }

    static String groups(JsonNode page) {
        ResultText text = new ResultText();
        List<JsonNode> items = items(page.get("items"));
        text.line(items.isEmpty() ? "The company has no groups." : plural(items.size(), "group") + ", by name.");
        if (!items.isEmpty()) {
            text.open("the groups' names and descriptions");
            for (JsonNode group : items) {
                text.line("- " + s(group, "id") + ": " + quoted(s(group, "name")) + ", " + plural(group.path(
                        "memberCount").asLong(), "member") + optional("; ", Renderings.oneLine(s(group,
                                "description"), 200)));
            }
            text.close();
        }
        nextPage(text, page);
        return text.build();
    }

    static String repositories(JsonNode page) {
        ResultText text = new ResultText();
        List<JsonNode> items = items(page.get("items"));
        text.line(items.isEmpty() ? "No repositories: an admin adds a code host's repositories in Tinfirm."
                : (items.size() == 1 ? "1 repository" : items.size() + " repositories") + ", by name.");
        if (!items.isEmpty()) {
            text.open("the repositories' names and addresses");
            for (JsonNode repository : items) {
                text.line("- " + s(repository, "id") + ": " + nonNull(s(repository, "name")) + optional(", ", s(
                        repository, "url")) + optional(", default branch ", s(repository, "defaultBranch")));
            }
            text.close();
        }
        nextPage(text, page);
        return text.build();
    }
}
