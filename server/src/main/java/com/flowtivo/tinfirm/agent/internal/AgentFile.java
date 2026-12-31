package com.flowtivo.tinfirm.agent.internal;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.BiFunction;
import java.util.function.Function;

import org.jspecify.annotations.Nullable;
import org.yaml.snakeyaml.DumperOptions;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;
import org.yaml.snakeyaml.error.MarkedYAMLException;
import org.yaml.snakeyaml.error.YAMLException;

import com.flowtivo.tinfirm.shared.api.model.Agent;
import com.flowtivo.tinfirm.shared.api.model.AgentHost;
import com.flowtivo.tinfirm.shared.api.model.AgentIsolationSetting;
import com.flowtivo.tinfirm.shared.api.model.AgentRepository;
import com.flowtivo.tinfirm.shared.api.model.AgentRepositoryAccess;
import com.flowtivo.tinfirm.shared.api.model.AgentRuntime;
import com.flowtivo.tinfirm.shared.api.model.AgentSkill;
import com.flowtivo.tinfirm.shared.api.model.AgentSystem;
import com.flowtivo.tinfirm.shared.api.model.AgentTool;
import com.flowtivo.tinfirm.shared.api.model.AgentToolMode;
import com.flowtivo.tinfirm.shared.api.model.ToolEffect;
import com.flowtivo.tinfirm.shared.text.Texts;
import com.flowtivo.tinfirm.system.SystemKind;

/**
 * An agent as one file (ADR-0139): Markdown whose front matter is the definition and whose body is the instructions,
 * so that it reads, compares and is reviewed in git as text. It names what the agent uses in people's words (a system
 * by its handle, kind and name, a repository, a skill), never by an id of one company, and holds no account, secret,
 * share, owner, trigger or test case. A pure function of its input: {@link AgentFiles} finds in the company what a
 * file names.
 * <p>
 * A key a file leaves out says nothing: a new agent gets the default, and one that is changed keeps what it has. An
 * export writes every key, so that it is the whole definition. A key the format does not know is refused, so that a
 * typing error never passes for a setting.
 */
final class AgentFile {

    /** The format, the value of the front matter's {@code tinfirm}; another one is a file this version cannot read. */
    static final String FORMAT = "agent/v1";

    /** Room for the instructions' 100,000 characters, and as many for the front matter. */
    static final int MAX_CHARS = 200_000;

    static final int MAX_NEXT_STEPS = 10;

    static final int MAX_STEP = 300;

    private static final String FENCE = "---";

    private static final String DEFAULT = "default";

    /** A tool that needs approval by two people (ADR-0124). */
    private static final String ASK_TWO = "ASK_TWO";

    private static final Set<String> KEYS = Set.of("tinfirm", "name", "handle", "description", "runtimes",
            "turnTimeLimitMinutes", "memoryAllowed", "notificationsAllowed", "isolation", "systems", "repositories",
            "hosts", "skills", "nextSteps");

    private AgentFile() {
    }

    /** A file that cannot be read: the reason, in the words of whoever wrote it. */
    static final class Refused extends RuntimeException {

        Refused(String message) {
            super(message, null, false, false);
        }
    }

    /**
     * What a file says. A null part is a key it leaves out.
     *
     * @param turnTimeLimitMinutes 0 for the deployment's default
     * @param nextSteps            what whoever uses the file does after it, in the words of its author
     */
    record Definition(@Nullable String name, @Nullable String handle, @Nullable String description,
            @Nullable List<AgentRuntime> runtimes, @Nullable Integer turnTimeLimitMinutes,
            @Nullable Boolean memoryAllowed, @Nullable Boolean notificationsAllowed,
            @Nullable AgentIsolationSetting isolation, @Nullable List<SystemEntry> systems,
            @Nullable List<RepositoryEntry> repositories, @Nullable List<HostEntry> hosts,
            @Nullable List<SkillEntry> skills, List<String> nextSteps, String instructions) {
    }

    /**
     * A system: by its handle, its name, or its kind alone.
     *
     * @param kinds the kinds it may be, one in an export; a template names those that serve it alike
     * @param tools by name; null: every tool the system serves, reads allowed and writes asking
     */
    record SystemEntry(@Nullable String handle, List<SystemKind> kinds, @Nullable String name,
            @Nullable Map<String, ToolSetting> tools) {

        /** What a person reads of it: its name, else its handle, else its kinds. */
        String label() {
            String kind = String.join(" or ", kinds.stream().map(SystemKind::label).toList());
            if (name != null) {
                return kind.equalsIgnoreCase(name) ? name : name + " (" + kind + ")";
            }
            return handle != null ? handle + " (" + kind + ")" : kind;
        }
    }

    enum ToolSetting {

        ALLOW, ASK, ASK_TWO
    }

    /** A repository of the code host the file names by {@code system}: its handle or its name. */
    record RepositoryEntry(String system, String name, AgentRepositoryAccess access) {
    }

    record HostEntry(String host, @Nullable String reason) {
    }

    record SkillEntry(String name, @Nullable Integer version) {
    }

    // ---- writing ---------------------------------------------------------------------------------------------------

    /** The agent as a file, every key written. */
    static String write(Agent agent) {
        Map<String, Object> front = new LinkedHashMap<>();
        front.put("tinfirm", FORMAT);
        front.put("name", agent.getName());
        front.put("handle", agent.getHandle());
        front.put("description", agent.getDescription() != null ? agent.getDescription() : "");
        front.put("runtimes", agent.getRuntimes().stream().map(AgentRuntime::getValue).toList());
        front.put("turnTimeLimitMinutes",
                agent.getTurnTimeLimitMinutes() != null ? agent.getTurnTimeLimitMinutes() : DEFAULT);
        front.put("memoryAllowed", !Boolean.FALSE.equals(agent.getMemoryAllowed()));
        front.put("notificationsAllowed", Boolean.TRUE.equals(agent.getNotificationsAllowed()));
        front.put("isolation", (agent.getIsolation() != null ? agent.getIsolation().getSetting()
                : AgentIsolationSetting.AUTOMATIC).getValue());
        front.put("systems", agent.getSystems().stream().map(AgentFile::system).toList());
        Map<Object, String> handles = new LinkedHashMap<>();
        agent.getSystems().forEach(system -> handles.put(system.getSystemId(), system.getHandle()));
        front.put("repositories", agent.getRepositories()
            .stream()
            .filter(repository -> handles.containsKey(repository.getSystemId()))
            .map(repository -> repository(repository, handles.get(repository.getSystemId())))
            .toList());
        front.put("hosts", agent.getHosts().stream().map(AgentFile::host).toList());
        front.put("skills", agent.getSkills().stream().map(AgentFile::skill).toList());
        String instructions = agent.getInstructions().strip();
        return FENCE + "\n" + dump(front) + FENCE + "\n" + (instructions.isEmpty() ? "" : "\n" + instructions + "\n");
    }

    private static Map<String, Object> system(AgentSystem system) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("handle", system.getHandle());
        entry.put("kind", system.getKind().getValue());
        entry.put("name", system.getName());
        Map<String, Object> tools = new LinkedHashMap<>();
        for (AgentTool tool : system.getTools()) {
            tools.put(tool.getName(), setting(tool).name());
        }
        entry.put("tools", tools);
        return entry;
    }

    /** The mode in effect: an "Allowed" chosen while the tool was a read asks once it writes (I19). */
    private static ToolSetting setting(AgentTool tool) {
        if (Boolean.TRUE.equals(tool.getTwoApprovers())) {
            return ToolSetting.ASK_TWO;
        }
        boolean outgrown = tool.getChosenForEffect() == AgentTool.ChosenForEffectEnum.READ
                && tool.getEffect() != null && tool.getEffect() != ToolEffect.READ;
        return tool.getMode() == AgentToolMode.ALLOW && !outgrown ? ToolSetting.ALLOW : ToolSetting.ASK;
    }

    private static Map<String, Object> repository(AgentRepository repository, String handle) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("system", handle);
        entry.put("name", repository.getName());
        entry.put("access", repository.getAccess().getValue());
        return entry;
    }

    private static Map<String, Object> host(AgentHost host) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("host", host.getHost());
        if (host.getReason() != null) {
            entry.put("reason", host.getReason());
        }
        return entry;
    }

    private static Map<String, Object> skill(AgentSkill skill) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("name", skill.getName());
        entry.put("version", skill.getVersion());
        return entry;
    }

    private static String dump(Map<String, Object> front) {
        DumperOptions options = new DumperOptions();
        options.setDefaultFlowStyle(DumperOptions.FlowStyle.BLOCK);
        options.setWidth(120);
        options.setIndicatorIndent(2);
        options.setIndentWithIndicator(true);
        options.setLineBreak(DumperOptions.LineBreak.UNIX);
        // Two empty lists are one object in Java: written as [] each, not as an anchor and its alias.
        options.setDereferenceAliases(true);
        return new Yaml(options).dump(front);
    }

    // ---- reading ---------------------------------------------------------------------------------------------------

    /** What the text says; {@link Refused} with the line of the format it breaks. */
    static Definition read(String text) {
        if (text.length() > MAX_CHARS) {
            throw new Refused("An agent's file has at most " + MAX_CHARS + " characters");
        }
        List<String> lines = (text.startsWith("\uFEFF") ? text.substring(1) : text).lines().toList();
        int start = 0;
        while (start < lines.size() && lines.get(start).isBlank()) {
            start++;
        }
        if (start == lines.size() || !lines.get(start).strip().equals(FENCE)) {
            throw new Refused("This is not an agent's file: it starts with a line ---, the agent's settings, and "
                    + "another line ---. Its instructions follow");
        }
        int end = start + 1;
        while (end < lines.size() && !lines.get(end).stripTrailing().equals(FENCE)) {
            end++;
        }
        if (end == lines.size()) {
            throw new Refused("The settings at the start of the file have no closing line ---");
        }
        Fields front = new Fields("the file", yaml(String.join("\n", lines.subList(start + 1, end))));
        String format = front.text("tinfirm", 40);
        if (format == null) {
            throw new Refused("The file does not say \"tinfirm: " + FORMAT + "\": is it an agent of Tinfirm?");
        }
        if (!format.equals(FORMAT)) {
            throw new Refused("The file is written as " + quoted(format) + "; this Tinfirm reads " + FORMAT);
        }
        front.only(KEYS);
        return new Definition(front.text("name", AgentService.MAX_NAME), front.text("handle", 50),
                front.words("description", AgentService.MAX_DESCRIPTION), runtimes(front), timeLimit(front),
                front.bool("memoryAllowed"), front.bool("notificationsAllowed"),
                front.choice("isolation", AgentIsolationSetting.values(), AgentIsolationSetting::getValue),
                front.list("systems", AgentService.MAX_SYSTEMS, AgentFile::readSystem),
                front.list("repositories", AgentService.MAX_REPOSITORIES, AgentFile::readRepository),
                front.list("hosts", AgentService.MAX_HOSTS, AgentFile::readHost),
                front.list("skills", AgentSkills.MAX_SKILLS, AgentFile::readSkill), nextSteps(front),
                String.join("\n", lines.subList(end + 1, lines.size())).strip());
    }

    private static @Nullable List<AgentRuntime> runtimes(Fields front) {
        List<String> names = front.texts("runtimes", AgentRuntime.values().length);
        if (names == null) {
            return null;
        }
        if (names.isEmpty()) {
            throw new Refused("runtimes names at least one runtime: " + values(AgentRuntime.values()));
        }
        return names.stream()
            .map(name -> choice("runtimes", name, AgentRuntime.values(), AgentRuntime::getValue))
            .toList();
    }

    private static @Nullable Integer timeLimit(Fields front) {
        Object value = front.values.get("turnTimeLimitMinutes");
        if (value == null) {
            return null;
        }
        if (DEFAULT.equals(value)) {
            return 0;
        }
        if (value instanceof Integer minutes && minutes >= AgentService.MIN_TURN_TIME_LIMIT
                && minutes <= AgentService.MAX_TURN_TIME_LIMIT) {
            return minutes;
        }
        throw new Refused("turnTimeLimitMinutes is " + DEFAULT + ", or a number of minutes from "
                + AgentService.MIN_TURN_TIME_LIMIT + " to " + AgentService.MAX_TURN_TIME_LIMIT);
    }

    private static List<String> nextSteps(Fields front) {
        List<String> steps = front.texts("nextSteps", MAX_NEXT_STEPS);
        if (steps == null) {
            return List.of();
        }
        for (String step : steps) {
            if (step.length() > MAX_STEP) {
                throw new Refused("A line of nextSteps has at most " + MAX_STEP + " characters");
            }
        }
        return steps;
    }

    private static SystemEntry readSystem(String where, Object value) {
        Fields fields = Fields.of(where, value);
        fields.only(Set.of("handle", "kind", "name", "tools"));
        List<SystemKind> kinds = fields.values.get("kind") instanceof List<?>
                ? Fields.required(where, "kind", fields.texts("kind", SystemKind.values().length))
                    .stream()
                    .map(kind -> choice(where + ".kind", kind, SystemKind.values(), SystemKind::name))
                    .toList()
                : List.of(Fields.required(where, "kind", fields.choice("kind", SystemKind.values(),
                        SystemKind::name)));
        if (kinds.isEmpty()) {
            throw new Refused(where + ".kind names at least one kind of system");
        }
        for (SystemKind kind : kinds) {
            if (!AgentService.KINDS.contains(kind)) {
                throw new Refused(where + " is a " + kind.label() + ", which no agent lists");
            }
        }
        return new SystemEntry(fields.text("handle", 100), kinds, fields.text("name", 200), tools(fields));
    }

    private static @Nullable Map<String, ToolSetting> tools(Fields system) {
        Object value = system.values.get("tools");
        if (value == null) {
            return null;
        }
        // "tools: []" is how a person writes none.
        if (value instanceof List<?> list && list.isEmpty()) {
            return Map.of();
        }
        if (!(value instanceof Map<?, ?> map)) {
            throw new Refused(system.where + ".tools names each tool with ALLOW, ASK or " + ASK_TWO);
        }
        if (map.size() > AgentService.MAX_TOOLS_PER_SYSTEM) {
            throw new Refused(system.where + ".tools names at most " + AgentService.MAX_TOOLS_PER_SYSTEM + " tools");
        }
        Map<String, ToolSetting> tools = new LinkedHashMap<>();
        for (Map.Entry<?, ?> tool : map.entrySet()) {
            String name = String.valueOf(tool.getKey());
            tools.put(name, choice(system.where + ".tools." + shown(name), String.valueOf(tool.getValue()),
                    ToolSetting.values(), ToolSetting::name));
        }
        return tools;
    }

    private static RepositoryEntry readRepository(String where, Object value) {
        Fields fields = Fields.of(where, value);
        fields.only(Set.of("system", "name", "access"));
        AgentRepositoryAccess access = fields.choice("access", AgentRepositoryAccess.values(),
                AgentRepositoryAccess::getValue);
        return new RepositoryEntry(Fields.required(where, "system", fields.text("system", 200)),
                Fields.required(where, "name", fields.text("name", 500)),
                access != null ? access : AgentRepositoryAccess.READ);
    }

    private static HostEntry readHost(String where, Object value) {
        if (value instanceof String host) {
            return new HostEntry(host.strip(), null);
        }
        Fields fields = Fields.of(where, value);
        fields.only(Set.of("host", "reason"));
        return new HostEntry(Fields.required(where, "host", fields.text("host", 260)),
                Texts.blankToNull(fields.words("reason", AgentService.MAX_REASON)));
    }

    private static SkillEntry readSkill(String where, Object value) {
        if (value instanceof String name) {
            return new SkillEntry(name.strip(), null);
        }
        Fields fields = Fields.of(where, value);
        fields.only(Set.of("name", "version"));
        Object version = fields.values.get("version");
        if (version != null && !(version instanceof Integer number && number >= 1)) {
            throw new Refused(where + ".version is a number from 1");
        }
        return new SkillEntry(Fields.required(where, "name", fields.text("name", 64)), (Integer) version);
    }

    /** A map of the front matter, read key by key, with where it is for the words of a refusal. */
    private record Fields(String where, Map<?, ?> values) {

        static Fields of(String where, Object value) {
            if (!(value instanceof Map<?, ?> map)) {
                throw new Refused(where + " is a map of keys and values");
            }
            return new Fields(where, map);
        }

        static <T> T required(String where, String key, @Nullable T value) {
            if (value == null) {
                throw new Refused(where + " has no " + key);
            }
            return value;
        }

        void only(Set<String> known) {
            for (Object key : values.keySet()) {
                if (!(key instanceof String name) || !known.contains(name)) {
                    throw new Refused("An agent's file has no key " + quoted(String.valueOf(key)) + " in " + where
                            + ": it may hold " + String.join(", ", new TreeSet<>(known)));
                }
            }
        }

        private String at(String key) {
            return where.equals("the file") ? key : where + "." + key;
        }

        /** One line of text; blank is null. */
        @Nullable String text(String key, int max) {
            String text = words(key, max);
            if (text == null || text.isBlank()) {
                return null;
            }
            if (text.lines().count() > 1) {
                throw new Refused(at(key) + " is one line of text");
            }
            return text;
        }

        /** Text, without the blanks around it; blank stays, so that a file can say "none". */
        @Nullable String words(String key, int max) {
            Object value = values.get(key);
            if (value == null) {
                return null;
            }
            if (value instanceof Map<?, ?> || value instanceof List<?>) {
                throw new Refused(at(key) + " is text");
            }
            String text = String.valueOf(value).strip();
            if (text.length() > max) {
                throw new Refused(at(key) + " has at most " + max + " characters");
            }
            return text;
        }

        @Nullable Boolean bool(String key) {
            Object value = values.get(key);
            if (value == null || value instanceof Boolean) {
                return (Boolean) value;
            }
            throw new Refused(at(key) + " is true or false");
        }

        <E> @Nullable E choice(String key, E[] all, Function<E, String> name) {
            String text = text(key, 100);
            return text == null ? null : AgentFile.choice(at(key), text, all, name);
        }

        @Nullable List<String> texts(String key, int max) {
            return list(key, max, (where, value) -> {
                if (value == null || value instanceof Map<?, ?> || value instanceof List<?>) {
                    throw new Refused(where + " is text");
                }
                return String.valueOf(value).strip();
            });
        }

        <T> @Nullable List<T> list(String key, int max, BiFunction<String, Object, T> read) {
            Object value = values.get(key);
            if (value == null) {
                return null;
            }
            if (!(value instanceof List<?> list)) {
                throw new Refused(at(key) + " is a list");
            }
            if (list.size() > max) {
                throw new Refused(at(key) + " names at most " + max);
            }
            List<T> entries = new ArrayList<>();
            for (int i = 0; i < list.size(); i++) {
                entries.add(read.apply(at(key) + "[" + (i + 1) + "]", list.get(i)));
            }
            return List.copyOf(entries);
        }
    }

    private static <E> E choice(String where, String text, E[] all, Function<E, String> name) {
        String wanted = text.strip().toUpperCase(Locale.ROOT);
        return Arrays.stream(all)
            .filter(each -> name.apply(each).equals(wanted))
            .findFirst()
            .orElseThrow(() -> new Refused(where + " is " + quoted(text) + "; it may be "
                    + String.join(", ", Arrays.stream(all).map(name).toList())));
    }

    private static String values(AgentRuntime[] all) {
        return String.join(", ", Arrays.stream(all).map(AgentRuntime::getValue).toList());
    }

    private static Map<?, ?> yaml(String text) {
        LoaderOptions options = new LoaderOptions();
        options.setAllowDuplicateKeys(false);
        options.setMaxAliasesForCollections(10);
        options.setAllowRecursiveKeys(false);
        options.setNestingDepthLimit(10);
        options.setCodePointLimit(MAX_CHARS);
        Object loaded;
        try {
            loaded = new Yaml(new SafeConstructor(options)).load(text);
        }
        catch (YAMLException ex) {
            // The mark counts from 0, after the line --- above the settings.
            String line = ex instanceof MarkedYAMLException marked && marked.getProblemMark() != null
                    ? ", at line " + (marked.getProblemMark().getLine() + 2) : "";
            throw new Refused("The settings at the start of the file are not valid YAML" + line);
        }
        if (!(loaded instanceof Map<?, ?> map)) {
            throw new Refused("The settings at the start of the file are a map of keys and values");
        }
        return map;
    }

    private static String quoted(String text) {
        return "\"" + shown(text) + "\"";
    }

    /** A word of the file inside a message: on one line, and short. */
    private static String shown(String text) {
        return Objects.requireNonNull(Texts.ellipsis(text.replaceAll("[\\p{Cntrl}\\p{Cf}]+", " ").strip(), 60));
    }
}
