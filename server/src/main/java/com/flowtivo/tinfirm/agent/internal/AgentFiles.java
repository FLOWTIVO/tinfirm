package com.flowtivo.tinfirm.agent.internal;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AgentImports;
import com.flowtivo.tinfirm.runner.RuntimeKind;
import com.flowtivo.tinfirm.shared.access.CompanyAccessGuard;
import com.flowtivo.tinfirm.shared.access.CompanyPermission;
import com.flowtivo.tinfirm.shared.api.model.Agent;
import com.flowtivo.tinfirm.shared.api.model.AgentCreateRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentDefinitionRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentHostInput;
import com.flowtivo.tinfirm.shared.api.model.AgentIsolationSetting;
import com.flowtivo.tinfirm.shared.api.model.AgentRepositoryInput;
import com.flowtivo.tinfirm.shared.api.model.AgentRuntime;
import com.flowtivo.tinfirm.shared.api.model.AgentSkill;
import com.flowtivo.tinfirm.shared.api.model.AgentSkillInput;
import com.flowtivo.tinfirm.shared.api.model.AgentSystem;
import com.flowtivo.tinfirm.shared.api.model.AgentSystemInput;
import com.flowtivo.tinfirm.shared.api.model.AgentTool;
import com.flowtivo.tinfirm.shared.api.model.AgentToolInput;
import com.flowtivo.tinfirm.shared.api.model.AgentToolMode;
import com.flowtivo.tinfirm.shared.security.CurrentActor;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.skill.SkillInfo;
import com.flowtivo.tinfirm.skill.Skills;
import com.flowtivo.tinfirm.system.RepositoryInfo;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.Systems;
import com.flowtivo.tinfirm.system.ToolEffect;
import com.flowtivo.tinfirm.system.ToolInfo;

/**
 * Agents to and from their files (ADR-0139). A file names what its agent uses; here each name is found in the company,
 * as the caller sees it: a system by its handle, then by its name, then as the only one of its kind, but for an MCP
 * server and another git host, whose kind says nothing of what they are; a repository by its name on its code host; a
 * skill by its name in the library. What is not found is left out and said, never replaced by something else without a
 * word, and never a reason to refuse the rest: the person reviews what is there before anything is made. A tool is
 * chosen for the effect it has now, so that a tool that becomes a write between the review and its apply asks (I19).
 */
@Component
class AgentFiles implements AgentImports {

    /** Leads the words of the file's author, which are not Tinfirm's. */
    private static final String FROM_FILE = "The file says: ";

    private final AgentService agents;

    private final AgentStore store;

    private final AgentIsolations isolations;

    private final Systems systems;

    private final Skills library;

    private final CompanyAccessGuard companyAccess;

    AgentFiles(AgentService agents, AgentStore store, AgentIsolations isolations, Systems systems, Skills library,
            CompanyAccessGuard companyAccess) {
        this.agents = agents;
        this.store = store;
        this.isolations = isolations;
        this.systems = systems;
        this.library = library;
        this.companyAccess = companyAccess;
    }

    /** An agent's file, with the name it is saved under. */
    record Export(String fileName, String text) {
    }

    /** The agent as a file, for whoever sees it. */
    @Transactional(readOnly = true)
    public Export export(UUID companyId, UUID agentId) {
        Agent agent = agents.get(companyId, agentId);
        return new Export(agent.getHandle() + ".agent.md", AgentFile.write(agent));
    }

    @Override
    @Transactional(readOnly = true)
    public NewAgent newAgent(UUID companyId, String text) {
        companyAccess.require(companyId, CompanyPermission.VIEW_AGENTS);
        return newAgent(companyId, read(text), FROM_FILE);
    }

    /** A new agent from what a file says, a person's or a template's; {@code from} leads what the file asks to do. */
    NewAgent newAgent(UUID companyId, AgentFile.Definition file, String from) {
        List<String> notes = new ArrayList<>();
        if (file.name() == null) {
            throw ApiException.invalid("The file does not name the agent: give it a name", "text");
        }
        if (file.runtimes() == null) {
            throw ApiException.invalid("The file names no runtimes: give at least one", "text");
        }
        Parts parts = parts(companyId, file, null, file.runtimes(), notes);
        String name = freeName(companyId, file.name());
        if (!name.equals(file.name())) {
            notes.addFirst("This company has an agent named " + file.name() + ": this one is " + name + ".");
        }
        String handle = file.handle();
        if (handle != null && store.handlesLike(companyId, handle.toLowerCase(Locale.ROOT), null)
            .contains(handle.toLowerCase(Locale.ROOT))) {
            // Made from its name, as when nobody gives one.
            handle = null;
        }
        file.nextSteps().forEach(step -> notes.add(from + step));
        return new NewAgent(new AgentCreateRequest(name, file.runtimes())
            .handle(handle)
            .description(file.description() == null || file.description().isEmpty() ? null : file.description())
            .instructions(file.instructions().isEmpty() ? null : file.instructions())
            .turnTimeLimitMinutes(file.turnTimeLimitMinutes())
            .memoryAllowed(file.memoryAllowed())
            .notificationsAllowed(file.notificationsAllowed())
            .isolation(parts.isolation())
            .systems(parts.systems())
            .repositories(parts.repositories())
            .hosts(parts.hosts())
            .skills(parts.skills()), notes);
    }

    @Override
    @Transactional(readOnly = true)
    public Change change(UUID companyId, UUID agentId, String text) {
        Agent agent = agents.get(companyId, agentId);
        AgentFile.Definition file = read(text);
        List<String> notes = new ArrayList<>();
        boolean named = file.name() != null && !file.name().equals(agent.getName());
        boolean handled = file.handle() != null && !file.handle().equalsIgnoreCase(agent.getHandle());
        if (named || handled) {
            notes.add("It keeps the name " + agent.getName() + " and the handle @" + agent.getHandle()
                    + ": an import changes neither.");
        }
        Parts parts = parts(companyId, file, agent, Objects.requireNonNullElse(file.runtimes(), agent.getRuntimes()),
                notes);
        file.nextSteps().forEach(step -> notes.add(FROM_FILE + step));
        String instructions = file.instructions();
        if (instructions.isEmpty()) {
            instructions = null;
        }
        else if (instructions.equals(agent.getInstructions().strip())) {
            // An export strips the blanks around them, which is no change.
            instructions = agent.getInstructions();
        }
        return new Change(new AgentDefinitionRequest().description(file.description())
            .instructions(instructions)
            .runtimes(file.runtimes())
            .turnTimeLimitMinutes(file.turnTimeLimitMinutes())
            .memoryAllowed(file.memoryAllowed())
            .notificationsAllowed(file.notificationsAllowed())
            .isolation(parts.isolation())
            .systems(parts.systems())
            .repositories(parts.repositories())
            .hosts(parts.hosts())
            .skills(parts.skills()), notes);
    }

    static AgentFile.Definition read(String text) {
        try {
            return AgentFile.read(text);
        }
        catch (AgentFile.Refused ex) {
            throw ApiException.invalid(Objects.requireNonNull(ex.getMessage()), "text");
        }
    }

    /** The parts of a file that name something of the company, found in it; null for a part the file leaves out. */
    private record Parts(@Nullable AgentIsolationSetting isolation, @Nullable List<AgentSystemInput> systems,
            @Nullable List<AgentRepositoryInput> repositories, @Nullable List<AgentHostInput> hosts,
            @Nullable List<AgentSkillInput> skills) {
    }

    private Parts parts(UUID companyId, AgentFile.Definition file, @Nullable Agent current, List<AgentRuntime> runtimes,
            List<String> notes) {
        Map<String, SystemInfo> found = new HashMap<>();
        List<AgentSystemInput> systemInputs = file.systems() != null
                ? systems(companyId, file.systems(), current, found, notes) : null;
        if (systemInputs == null && current != null) {
            Map<UUID, SystemInfo> own = systems.findAll(companyId,
                    current.getSystems().stream().map(AgentSystem::getSystemId).toList());
            own.values().forEach(system -> named(found, system.handle(), system.name(), system));
        }
        List<AgentRepositoryInput> repositories = file.repositories() != null
                ? repositories(companyId, file, found, notes) : null;
        List<AgentHostInput> hosts = file.hosts() != null
                ? file.hosts().stream().map(host -> new AgentHostInput(host.host()).reason(host.reason())).toList()
                : null;
        List<AgentSkillInput> skills = file.skills() != null ? skills(companyId, file.skills(), current, notes) : null;
        return new Parts(isolation(companyId, file, current, runtimes, notes), systemInputs, repositories, hosts,
                skills);
    }

    // ---- systems ---------------------------------------------------------------------------------------------------

    /** The file's systems found in the company; {@code found} gets each by the names the file gives it. */
    private List<AgentSystemInput> systems(UUID companyId, List<AgentFile.SystemEntry> entries,
            @Nullable Agent current, Map<String, SystemInfo> found, List<String> notes) {
        List<SystemInfo> company = systems.visibleTo(companyId, null)
            .stream()
            .filter(system -> !system.personal() && AgentService.KINDS.contains(system.kind()))
            .toList();
        Map<AgentFile.SystemEntry, SystemInfo> matched = new HashMap<>();
        Set<UUID> taken = new HashSet<>();
        // Each entry's own system first, so that no other entry gets it as "the only one of its kind".
        for (AgentFile.SystemEntry entry : entries) {
            byName(entry, company, taken).ifPresent(system -> {
                matched.put(entry, system);
                taken.add(system.id());
            });
        }
        List<AgentSystemInput> inputs = new ArrayList<>();
        for (AgentFile.SystemEntry entry : entries) {
            SystemInfo system = matched.get(entry);
            if (system == null) {
                system = byKind(entry, company, taken, notes);
                if (system == null) {
                    continue;
                }
                taken.add(system.id());
            }
            named(found, entry.handle(), entry.name(), system);
            inputs.add(new AgentSystemInput(system.id()).tools(tools(companyId, entry, system, current, notes)));
        }
        return inputs;
    }

    private static Optional<SystemInfo> byName(AgentFile.SystemEntry entry, List<SystemInfo> company,
            Set<UUID> taken) {
        List<SystemInfo> free = company.stream()
            .filter(system -> entry.kinds().contains(system.kind()) && !taken.contains(system.id()))
            .toList();
        return free.stream()
            .filter(system -> system.handle().equalsIgnoreCase(entry.handle()))
            .findFirst()
            .or(() -> free.stream().filter(system -> system.name().equalsIgnoreCase(entry.name())).findFirst());
    }

    /** The only system of the entry's kinds, said when the file names it otherwise; null, said why, for none. */
    private static @Nullable SystemInfo byKind(AgentFile.SystemEntry entry, List<SystemInfo> company, Set<UUID> taken,
            List<String> notes) {
        // An MCP server or another git host is any server at all: its kind tells nothing of what it is.
        List<SystemInfo> free = company.stream()
            .filter(system -> entry.kinds().contains(system.kind()) && system.kind().hasFixedTools()
                    && !taken.contains(system.id()))
            .toList();
        if (free.size() == 1) {
            SystemInfo only = free.getFirst();
            if (entry.handle() != null || entry.name() != null) {
                notes.add(entry.label() + " is not here: it uses " + only.name() + ", the only " + only.kind().label()
                        + " of this company.");
            }
            return only;
        }
        if (free.isEmpty()) {
            notes.add("This company has no " + entry.label() + ": it is left out.");
        }
        else {
            notes.add("It can use " + entry.label() + ", and this company has "
                    + String.join(", ", free.stream().map(SystemInfo::name).toList()) + ": add the one it works with.");
        }
        return null;
    }

    private @Nullable List<AgentToolInput> tools(UUID companyId, AgentFile.SystemEntry entry, SystemInfo system,
            @Nullable Agent current, List<String> notes) {
        if (entry.tools() == null) {
            return null;
        }
        Map<String, ToolInfo> served = systems.tools(companyId, system.id())
            .stream()
            .filter(ToolInfo::enabled)
            .collect(Collectors.toMap(ToolInfo::name, Function.identity(), (a, b) -> a));
        Map<String, AgentTool> had = current == null ? Map.of() : current.getSystems()
            .stream()
            .filter(each -> each.getSystemId().equals(system.id()))
            .flatMap(each -> each.getTools().stream())
            .collect(Collectors.toMap(AgentTool::getName, Function.identity(), (a, b) -> a));
        List<AgentToolInput> inputs = new ArrayList<>();
        List<String> missing = new ArrayList<>();
        entry.tools().forEach((name, setting) -> {
            AgentToolMode mode = setting == AgentFile.ToolSetting.ALLOW ? AgentToolMode.ALLOW : AgentToolMode.ASK;
            ToolInfo tool = served.get(name);
            if (tool != null) {
                inputs.add(new AgentToolInput(name, mode).twoApprovers(setting == AgentFile.ToolSetting.ASK_TWO)
                    .chosenForEffect(tool.effect() == ToolEffect.READ ? AgentToolInput.ChosenForEffectEnum.READ
                            : AgentToolInput.ChosenForEffectEnum.WRITE));
            }
            else if (had.containsKey(name) && had.get(name).getMode() == mode) {
                // A tool that is switched off now keeps its row on the agent, with the approvers the file names.
                inputs.add(new AgentToolInput(name, mode).twoApprovers(setting == AgentFile.ToolSetting.ASK_TWO));
            }
            else {
                missing.add(name);
            }
        });
        // A file for any of several kinds names the tools of each: one that this kind does not have is no news.
        if (!missing.isEmpty() && entry.kinds().size() == 1) {
            notes.add(system.name() + " does not serve " + String.join(", ", missing) + ": "
                    + (missing.size() == 1 ? "it is" : "they are") + " left out.");
        }
        return inputs;
    }

    private static void named(Map<String, SystemInfo> found, @Nullable String handle, @Nullable String name,
            SystemInfo system) {
        if (name != null) {
            found.put(name.toLowerCase(Locale.ROOT), system);
        }
        if (handle != null) {
            found.put(handle.toLowerCase(Locale.ROOT), system);
        }
    }

    // ---- the rest --------------------------------------------------------------------------------------------------

    private List<AgentRepositoryInput> repositories(UUID companyId, AgentFile.Definition file,
            Map<String, SystemInfo> found, List<String> notes) {
        List<AgentRepositoryInput> inputs = new ArrayList<>();
        Set<String> missing = new LinkedHashSet<>();
        Map<UUID, List<RepositoryInfo>> bySystem = new HashMap<>();
        Set<UUID> seen = new HashSet<>();
        for (AgentFile.RepositoryEntry entry : Objects.requireNonNull(file.repositories())) {
            SystemInfo system = found.get(entry.system().toLowerCase(Locale.ROOT));
            Optional<RepositoryInfo> repository = system == null || !system.kind().hasRepositories() ? Optional.empty()
                    : bySystem.computeIfAbsent(system.id(), id -> systems.repositories(companyId, id))
                        .stream()
                        .filter(each -> each.name().equalsIgnoreCase(entry.name()))
                        .findFirst();
            if (repository.isEmpty()) {
                missing.add(entry.name());
            }
            else if (seen.add(repository.get().id())) {
                inputs.add(new AgentRepositoryInput(repository.get().id(), entry.access()));
            }
        }
        if (!missing.isEmpty()) {
            notes.add((missing.size() == 1 ? "The repository " : "The repositories ") + String.join(", ", missing)
                    + (missing.size() == 1 ? " is" : " are") + " not on a code host it uses here: left out.");
        }
        return inputs;
    }

    /** The file's skills in the library, each at the version it names, else at the latest. */
    private List<AgentSkillInput> skills(UUID companyId, List<AgentFile.SkillEntry> entries, @Nullable Agent current,
            List<String> notes) {
        UUID userId = CurrentActor.requireUser().id();
        Map<String, AgentSkill> pinned = current == null ? Map.of() : current.getSkills()
            .stream()
            .collect(Collectors.toMap(AgentSkill::getName, Function.identity(), (a, b) -> a));
        Map<String, SkillInfo> live = library.live(companyId, names(entries));
        List<AgentSkillInput> inputs = new ArrayList<>();
        Set<UUID> seen = new HashSet<>();
        List<String> missing = new ArrayList<>();
        for (AgentFile.SkillEntry entry : entries) {
            AgentSkill pin = pinned.get(entry.name());
            Integer version = entry.version();
            if (pin != null && (version == null || version.equals(pin.getVersion()))) {
                if (seen.add(pin.getSkillId())) {
                    inputs.add(new AgentSkillInput(pin.getSkillId()).version(pin.getVersion()));
                }
                continue;
            }
            SkillInfo skill = live.get(entry.name());
            if (skill == null || !library.sees(companyId, skill.id(), userId)) {
                missing.add(entry.name());
                continue;
            }
            if (!seen.add(skill.id())) {
                continue;
            }
            if (version != null && version > skill.latestVersion()) {
                notes.add("The skill " + entry.name() + " has no version " + version + " here: it is at "
                        + skill.latestVersion() + ", its latest.");
                version = skill.latestVersion();
            }
            inputs.add(new AgentSkillInput(skill.id()).version(version != null ? version : skill.latestVersion()));
        }
        if (!missing.isEmpty()) {
            notes.add((missing.size() == 1 ? "The skill " : "The skills ") + String.join(", ", missing)
                    + (missing.size() == 1 ? " is" : " are") + " not in the library you see: left out.");
        }
        return inputs;
    }

    private static Collection<String> names(List<AgentFile.SkillEntry> entries) {
        return entries.stream().map(AgentFile.SkillEntry::name).collect(Collectors.toSet());
    }

    /** The level the file names, while a runner host here offers it; else automatic, said. */
    private @Nullable AgentIsolationSetting isolation(UUID companyId, AgentFile.Definition file,
            @Nullable Agent current, List<AgentRuntime> runtimes, List<String> notes) {
        AgentIsolationSetting setting = file.isolation();
        if (setting == null || setting == AgentIsolationSetting.AUTOMATIC
                || current != null && current.getIsolation() != null
                        && current.getIsolation().getSetting() == setting) {
            return setting;
        }
        List<RuntimeKind> kinds = runtimes.stream().map(each -> RuntimeKind.valueOf(each.getValue())).toList();
        if (isolations.offered(companyId, kinds).contains(AgentIsolations.chosen(setting))) {
            return setting;
        }
        notes.add("No runner host here offers the isolation " + setting.getValue() + ": it is automatic.");
        return AgentIsolationSetting.AUTOMATIC;
    }

    /** The name, or it with the first free number from 2 when a live agent has it. */
    private String freeName(UUID companyId, String name) {
        String free = name;
        for (int number = 2; store.nameTaken(companyId, free, null); number++) {
            String suffix = " " + number;
            free = name.substring(0, Math.min(name.length(), AgentService.MAX_NAME - suffix.length())).strip()
                    + suffix;
        }
        return free;
    }
}
