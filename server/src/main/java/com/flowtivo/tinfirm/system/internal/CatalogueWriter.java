package com.flowtivo.tinfirm.system.internal;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemEvents;
import com.flowtivo.tinfirm.system.internal.CatalogueReadStore.With;
import com.flowtivo.tinfirm.system.internal.http.Json;
import com.flowtivo.tinfirm.system.internal.mcp.McpClient;

/**
 * Stores what a read of an MCP server's catalogue found, whoever asked for it: a person's refresh, the check of a
 * server that needs no account at its registration or change, or Tinfirm by itself (ADR-0134). In the caller's
 * transaction, the system locked. No read confirms a tool's effect: a new tool is {@code UNKNOWN}, and one whose
 * description, schema or hints changed goes back to it (the security review of the redesign, row 13), which the inbox
 * of whoever confirms the server's tools tells ({@code TOOLS_CHANGED}).
 */
@Component
class CatalogueWriter {

    private final CatalogueStore catalogue;

    private final CatalogueReadStore reads;

    private final SystemStore systems;

    private final AuditLog auditLog;

    private final ApplicationEventPublisher events;

    private final CatalogueReadProperties properties;

    private final TimeSource time;

    CatalogueWriter(CatalogueStore catalogue, CatalogueReadStore reads, SystemStore systems, AuditLog auditLog,
            ApplicationEventPublisher events, CatalogueReadProperties properties, TimeSource time) {
        this.catalogue = catalogue;
        this.reads = reads;
        this.systems = systems;
        this.auditLog = auditLog;
        this.events = events;
        this.properties = properties;
        this.time = time;
    }

    /**
     * What a catalogue is read with.
     *
     * @param with         nothing, a credential of the system, or a member's own account
     * @param credentialId the credential; null for the others
     * @param automatic    whether Tinfirm reads by itself, nobody having asked for it
     */
    record Reader(With with, @Nullable UUID credentialId, boolean automatic) {

        /** A read that a person asked for. */
        static Reader asked(With with, @Nullable UUID credentialId) {
            return new Reader(with, credentialId, false);
        }
    }

    /** What a read changed: the tools' names, sorted as the server listed them, those removed by name. */
    record Changes(List<String> added, List<String> removed, List<String> unconfirmed) {
    }

    /**
     * The server listed its tools: the catalogue follows it, the system is {@code OK}, and Tinfirm's next read of its
     * own is an interval later, after a refresh too. A read of Tinfirm's own removes no tool of a company server that a
     * member's own account read last: that account may see more than the system's credential does, and the
     * confirmations of its tools would go with them. A refresh removes them.
     */
    Changes listed(SystemStore.SystemRow system, McpClient.Listed listed, Reader reader) {
        UUID companyId = system.companyId();
        UUID systemId = system.id();
        Instant now = time.now();
        boolean keeps = reader.automatic() && !system.personal() && reads.find(companyId, systemId)
            .filter(read -> read.with() == With.OWN)
            .isPresent();
        Map<String, CatalogueStore.ToolRow> stored = new HashMap<>();
        catalogue.tools(companyId, systemId).forEach(tool -> stored.put(tool.name(), tool));
        List<String> added = new ArrayList<>();
        List<String> unconfirmed = new ArrayList<>();
        Set<String> changed = new LinkedHashSet<>();
        Set<String> listedNames = new LinkedHashSet<>();
        for (McpClient.ListedTool tool : listed.tools()) {
            listedNames.add(tool.name());
            CatalogueStore.ToolRow fresh = CatalogueStore.ToolRow.listed(tool.name(), tool.title(),
                    tool.description(), tool.inputSchema(), tool.readOnlyHint(), tool.destructiveHint());
            CatalogueStore.ToolRow known = stored.get(tool.name());
            if (known == null) {
                catalogue.insertTool(companyId, systemId, fresh, now);
                added.add(tool.name());
                changed.add(tool.name());
                continue;
            }
            boolean differs = !Objects.equals(known.description(), fresh.description())
                    || !known.inputSchema().equals(fresh.inputSchema())
                    || !Objects.equals(known.hintReadOnly(), fresh.hintReadOnly())
                    || !Objects.equals(known.hintDestructive(), fresh.hintDestructive());
            if (differs || !Objects.equals(known.title(), fresh.title())) {
                catalogue.updateTool(companyId, systemId, fresh, differs && known.confirmed(), now);
                changed.add(tool.name());
                if (differs && known.confirmed()) {
                    unconfirmed.add(tool.name());
                }
            }
        }
        List<String> removed = keeps ? List.of()
                : stored.keySet().stream().filter(name -> !listedNames.contains(name)).sorted().toList();
        for (String name : removed) {
            catalogue.deleteTool(companyId, systemId, name);
            changed.add(name);
        }
        systems.updateStatus(companyId, systemId, "OK", null);
        reads.answered(companyId, systemId, now, keeps ? With.OWN : reader.with(),
                keeps ? null : reader.credentialId(), reader.automatic() ? null : next(now));
        if (!changed.isEmpty()) {
            AuditRecord.Builder audit = AuditRecord.company(companyId, AuditAction.SYSTEM_TOOLS_REFRESHED,
                    CurrentActor.actor())
                .target(SystemService.TARGET, systemId)
                .detail("added", added)
                .detail("removed", removed)
                .detail("unconfirmed", unconfirmed);
            if (reader.automatic()) {
                audit.detail("automatic", true);
            }
            auditLog.record(audit.build());
            events.publishEvent(new SystemEvents.SystemToolsChanged(companyId, systemId, changed));
        }
        return new Changes(added, removed, unconfirmed);
    }

    /**
     * Why a read failed.
     *
     * @param reason what the system's page says
     * @param asked  whether the server only asked for the credential that was not sent: it was reached
     */
    record Failed(String reason, boolean asked) {
    }

    /**
     * The server did not list its tools: the catalogue stays, and the system says why. A server that needs accounts and
     * asks for a credential when none was sent was reached, as a test without an account finds: its status is
     * {@code OK}, and Tinfirm sends it nothing by itself until it has one.
     */
    Failed failed(SystemStore.SystemRow system, CallResult.Failure failure, Reader reader) {
        UUID companyId = system.companyId();
        boolean refused = failure.kind() == CallResult.Kind.UNAUTHORIZED;
        boolean asked = refused && reader.with() == With.NONE;
        if (asked && system.accountsRequired()) {
            systems.updateStatus(companyId, system.id(), "OK", null);
            reads.asked(companyId, system.id(), time.now());
            return new Failed(Json.cut(system.name() + " asks for a token: add a credential, or connect your own "
                    + "account, and refresh again (" + failure.message() + ")", 500), true);
        }
        String reason = Json.cut(asked
                ? system.name() + " asks for a credential now, though it is set to need no account: "
                        + failure.message()
                : refused ? system.name() + " refused " + (reader.with() == With.OWN ? "your account"
                        : "the credential") + ": " + failure.message()
                : "The catalogue could not be read: " + failure.message(), 500);
        systems.updateStatus(companyId, system.id(), "ERROR", reason);
        return new Failed(reason, false);
    }

    /** When Tinfirm reads the catalogue next by itself, after a read that ended now; ignored while its reads are off. */
    Instant next(Instant now) {
        return now.plus(properties.on() ? properties.catalogueReadInterval() : CatalogueReadProperties.SHORTEST);
    }
}
