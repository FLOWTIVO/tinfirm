package com.flowtivo.tinfirm.agent.internal;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.AgentTemplate;
import com.flowtivo.tinfirm.shared.api.model.AgentTemplateList;
import com.flowtivo.tinfirm.shared.api.model.AgentTemplateSummary;
import com.flowtivo.tinfirm.shared.api.model.SystemKind;
import com.flowtivo.tinfirm.shared.web.ApiException;

/**
 * The templates of agents that ship with Tinfirm (ADR-0139): agents' files in {@code agent/templates/}, read once. A
 * template is offered as the editor of a new agent filled in, with what it names found in the company as an import
 * finds it; nothing is made until the person saves.
 */
@Component
class AgentTemplates {

    /** In the order the app shows them. */
    static final List<String> KEYS = List.of("issue-triager", "issue-developer", "change-request-reviewer",
            "issue-writer", "vulnerability-watch", "release-writer", "weekly-brief");

    private static final String FOLDER = "/agent/templates/";

    private final Map<String, AgentFile.Definition> templates = new LinkedHashMap<>();

    private final AgentFiles files;

    private final CompanyAccessGuard companyAccess;

    AgentTemplates(AgentFiles files, CompanyAccessGuard companyAccess) {
        this.files = files;
        this.companyAccess = companyAccess;
        KEYS.forEach(key -> templates.put(key, AgentFile.read(BuiltInAgentsImpl.shipped(FOLDER + key + ".agent.md"))));
    }

    @Transactional(readOnly = true)
    public AgentTemplateList list(UUID companyId) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        List<AgentTemplateSummary> items = new ArrayList<>();
        templates.forEach((key, file) -> items.add(new AgentTemplateSummary(key, Objects.requireNonNull(file.name()),
                Objects.requireNonNullElse(file.description(), ""), kinds(file))));
        return new AgentTemplateList(items);
    }

    @Transactional(readOnly = true)
    public AgentTemplate get(UUID companyId, String key) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        AgentFile.Definition file = templates.get(key);
        if (file == null) {
            throw ApiException.notFound("Template not found");
        }
        AgentFiles.NewAgent made = files.newAgent(companyId, file, "");
        return new AgentTemplate(key, made.request(), made.notes());
    }

    private static List<SystemKind> kinds(AgentFile.Definition file) {
        Set<SystemKind> kinds = new LinkedHashSet<>();
        if (file.systems() != null) {
            file.systems().forEach(system -> system.kinds()
                .forEach(kind -> kinds.add(SystemKind.fromValue(kind.name()))));
        }
        return new ArrayList<>(kinds);
    }
}
