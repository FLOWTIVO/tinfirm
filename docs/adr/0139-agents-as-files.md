# ADR-0139: An agent as a file, a copy and a template

- Status: Accepted
- Date: 2026-12-30
- Decided by: the owner, who asked on 2026-12-30 for the features of a list whose sixth is this one: duplicate an agent, export and import one as files, and templates, in this order, without credentials, where an import goes through the draft review that exists and never applies by itself. They answered the points under "Confirmed by the owner" on 2026-12-31
- Edition: the core, in every edition
- Sources: [ADR-0127](0127-the-setup-assistant.md) and [ADR-0132](0132-ai-clients-draft-changes.md) (drafts that only a person applies), [ADR-0064](0064-skills-library.md) (skills and their pins), [PLATFORM.md](../PLATFORM.md) §6 and §14
- Changes: V114 (`setup_draft`: source `IMPORT`, `file_name`, kind `AGENT_DEFINITION`); `AgentFile`, `AgentFiles` and `AgentTemplates` in the agent module, with its port `AgentImports`; the assistant module's `DraftImports`; the operations `exportAgent`, `importAgent`, `replaceAgentDefinition`, `listAgentTemplates` and `getAgentTemplate`, and `skills` in `createAgent`; the web app's agent page, agent editor, templates page and drafts; [CONVENTIONS.md](../CONVENTIONS.md) §15.45

## Context

An agent exists only in the company it was made in. Whoever wants the same agent for another team, in a second installation or under version control types it again: its instructions, its tools one by one, its hosts. A new company starts from an empty form.

A file solves this, and brings a danger with it. The agent's reach is in that file: the tools that run without asking, a repository it may write to, a network host. A file comes from a repository, an email or a stranger's gist. If importing it changed an agent, whoever wrote the file would set what the agent may do.

Tinfirm already has a place where a person reads what something else proposed before it exists. An AI client and the Setup assistant propose there. A file can too.

## Decision

1. **One Markdown file for each agent, `{handle}.agent.md`:** the settings as YAML front matter, the instructions as the text. A person reads and edits both, and a diff in a repository shows a changed line as a changed line. The first line of the settings, `tinfirm: agent/v1`, names the format.
2. **The file names things; it holds no id.** A system by its handle, kind and name, a repository, a host and a skill by theirs. So the file means the same in another company, and an export tells nobody an id. **It holds no credential, account, person, share, owner, trigger or test case.** What looks like a credential in it refuses the import.
3. **An export writes every setting; a person writes what they mean.** A setting that the file leaves out keeps the agent's on a change, and takes the default on a new agent. A setting that Tinfirm does not know refuses the file, with its name: a misspelt `tools` must not become an agent with every tool.
4. **An import makes a draft and nothing else.** A new agent is an `AGENT` draft. A change of an agent is one draft of a new kind, `AGENT_DEFINITION`, which says everything the file changes, against the agent as it is when the person reads it, and what widens. It applies in one request, all or nothing, by the rules of the editor's own saves, so the people who use the agent keep the version they accepted. Only whoever may edit the agent imports a change of it. A draft from an import belongs to the person who imported it.
5. **What the file names is found in this company, and what is missing is left out and named.** A system is found by its handle, then by its name, then as the only one of its kind. The last is said, and is never done for an MCP server or another git host, whose kind tells nothing of what it is. A tool a system does not serve, a repository, a skill or a skill's version that is not there: each gets a sentence in the draft. Nothing is widened to replace it.
6. **An import never renames.** A new agent whose name is taken gets a number. A change keeps the agent's name and handle and says so.
7. **A copy is the form of a new agent, filled in.** Duplicate opens it with what the person sees of the agent. It is private to them and shared with nobody. Nothing is stored before they save.
8. **Templates are such files, shipped with Tinfirm:** seven to start with. Each opens the same form, with what it names found in this company. Every write in them asks first. They are part of a release, not data of a company.

## Confirmed by the owner

The owner answered each of these points on 2026-12-31; the quote in italics is the answer.

1. **A company has no templates of its own.** An agent shared with everyone, and Duplicate, does the same with one thing fewer to keep up to date. The alternative is a library of templates like the one of skills. *"Leave them out".*
2. **Whoever sees an agent exports it.** The file says nothing its page does not say to them. The alternative is to leave it to those who edit the agent. *"Yes, whoever sees it".*

## Consequences

- An agent can live in a git repository and be reviewed there. Tinfirm does not follow that repository: an import is a person's act each time.
- The file of an agent with an MCP server works only in a company that has a server of the same handle or name. Otherwise the server is left out.
- Two companies whose systems differ get two different agents from one file. The draft's sentences are how the person learns that.
- The reviewer reads the file author's words in the instructions and in `nextSteps`. The draft marks them as the file's.

## Not decided here

- An export of everything a company has set up, or of a trigger. A trigger names who pays and whose accounts act, which a file must not.
- An import that follows a repository, or runs without a person.
- An AI client that exports or imports: it reads an agent and drafts one already ([ADR-0132](0132-ai-clients-draft-changes.md)).
