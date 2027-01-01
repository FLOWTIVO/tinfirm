# My settings for an agent

**My settings** is your own narrowing of an agent you may use: which runtime and model run your turns, who pays for them, instructions of your own, the systems, tools and skills you switch off, and the tools that ask you first. This page is for every member who talks to agents.

Your settings apply to your own conversations only: those you start in Tinfirm, from your AI client and in a chat's direct messages. A trigger has settings of its own, which its author sets ([Write a trigger](triggers.md#narrowed-for-its-runs)).

## Open your settings

On **Agents**, open the agent and choose the tab **My settings**: *How it works for you alone. It never lets it do more than its owner allowed.*

Each setting is a line that says what it is now, such as **Model**: *The runtime's default, high effort*. Choose a line to change it. On a phone it opens over the list; on a computer beside it.

Until you save anything, the tab says *Nothing is saved yet: these are the defaults.* You keep settings only of an agent you may use: your own, or one shared with you or your groups. An agent you may not use has no such tab, and its page says whom to ask.

The tab **About** says what your settings come to, under **When you use it**: whose accounts the agent works with, who pays and where its turns run.

## What a setting can and cannot do

Settings narrow the agent. They never widen it.

| A setting can | A setting cannot |
|---|---|
| Switch one of the agent's systems off for you | Add a system, a tool, a repository or a network host the agent does not list |
| Make a tool ask you first, or switch it off | Let a tool run unasked that asks first on the agent |
| Switch a skill off for you | Raise a repository to read and write |
| Add instructions after the agent's | Remove or override the agent's instructions |
| Pick a runtime and a model among those allowed | Pick a runtime the agent does not list, or a model your model access does not allow |
| Add your own MCP servers | Add anyone else's MCP server |

Your own MCP servers are the one thing settings add, and only what is yours ([below](#your-own-mcp-servers)).

When the agent's owner removes something, it is gone for you from your next turn, whatever your settings say. When they add something, you get it only after you accept their new version ([below](#accept-a-new-version)). A save is checked against the agent as it is now: if the agent changed while you edited, the save is refused with **Your settings can narrow the agent, never widen it.** Reload the page and save again.

## Runtime and who pays

*Fixed when a conversation starts: your open conversations keep the ones they started with.*

| Setting | What it does |
|---|---|
| **Who pays** | **Your budget**, which pays through the company's model gateway and shows what it has left; or a subscription of yours on one of your own runner hosts, such as **Claude subscription on {host}** or **ChatGPT subscription on {host}** (an Anthropic or OpenAI API key on your host shows the same way). A subscription is offered only when it serves the runtime you picked, and pays only on its own host. |
| **Runtime** | What runs the agent's turns, among the agent's runtimes. The agent's default is marked **(default)**. An agent with one runtime has nothing to pick. |

A subscription shows its state when it cannot pay right now: **Cooling down: turns wait until it can be used again**, **Its host says it no longer works**, or **Its host is offline**. If the subscription in your settings is gone from your host, new conversations are refused until you pick another, or your budget.

When the company's model gateway is not set up yet, your budget cannot pay, and only a subscription can. Connect a runner host of your own, and see what your budget has left, on **Accounts** ([Your budget and spend](spend.md)).

## Model, instructions and defaults

*Saved changes reach your open conversations too, from their next turn.*

| Setting | What it does |
|---|---|
| **Model** | Among the models your model access allows. Your budget pays only for a model, so with your budget a model is required. With a subscription you may leave **The runtime's default**. |
| **Effort**, with the model | How much the runtime thinks before it acts: **The runtime's default**, **Low**, **Medium**, **High**, **Extra high** or **Maximum**. |
| **Added instructions** | Added after the agent's own instructions in every prompt, for example *Answer in German. Keep briefs under a page.* Up to 20,000 characters. |
| **Repositories and projects** | **Repositories**: a new conversation's workspace, among the agent's repositories. None picked: every repository of the agent. **Projects**: for each of the agent's trackers, where a new conversation looks first: Jira project keys such as `SHOP, OPS`, or `acme/shop` on GitHub, GitLab and Bitbucket. Separate them with commas. |
| **Memory** | **Remember across your conversations**: the agent keeps short notes of what it learns in your conversations, such as how you work, your repositories and your systems. Only you see them, and only your conversations read them. Off keeps the notes, unread and unwritten. Offered only while the agent's editor allows memory. The notes are listed under the switch, and you can delete them there. [Agent memory](memory.md) says more. |
| **Retry failed turns** | A turn that fails because the model's provider is overloaded or unavailable, or its runner host was lost, is tried again by itself up to three times, after 1, 2 and 4 minutes. Each retry is paid as the turn was. You hear only of the failure that ends the retries. Off by default. |

**Memory** and **Retry failed turns** are switches, which save at once.

## Systems and tools

*You can only make it stricter.* Open conversations take this at their next turn.

Each of the agent's systems has a switch. Off, it is **Off for your conversations**: the agent cannot call its tools in your conversations, and its repositories stay out of your workspace.

Open a system to choose, for each tool:

| Choice | What happens |
|---|---|
| The first one, which names what the agent does: **Allowed**, **Asks first** or **Two approvers** | The agent's own choice applies, also when its editor changes it later. |
| **Asks first** | Each call waits for your approval, where the agent would call the tool without asking. It stays so for you when the agent's editor makes the tool ask, and is then called **Always asks first**. |
| **Two approvers** | Each call waits for [two approvers](inbox.md#an-approval-that-needs-two-approvers) other than you, also where the agent asks one. You can turn it on, never off for a tool the agent sets so. |
| **Off** | The agent cannot call it in your conversations. |

Each tool's line says its effect, and what you made stricter, such as *asks for you* or *off for you*.

**Ask before every write** makes every write and every unconfirmed tool you left alone ask first. No setting lets a tool run that the agent asks for.

A tool that asks waits for your approval in your **Inbox** and in the conversation ([Your inbox](inbox.md)).

## Your own MCP servers

*Add an MCP server of your own: only you see it, and its tools act with your account.*

The servers you registered yourself are listed here; you register one under **Accounts**, when the company allows members their own servers ([MCP servers](../admin-guide/mcp-servers.md)). Switch one on to add it to the agent for your conversations. *Its reads are allowed and its writes ask first, as it serves them*, until you change them: each of its tools is **Allowed** or **Asks first**. A tool you allowed while it read, and which now writes, asks first again until you allow it once more.

Your own servers reach only your conversations, never anyone else's. In a trigger, they are offered only while every account of the trigger is your own. You can add up to 20.

## Skills

Each of the agent's skills has a switch. Off, it is **Off for your conversations**. Your open conversations take the change at their next turn. [Skills](skills.md) explains what a skill is.

## Save, cancel, or go back to the defaults

**Save** stores the setting you have open, and **Cancel** drops what you changed in it. On a computer you can change several before you save: a setting you changed says *Changed, not saved* in the list, and **Save all changes** stores them together. Your conversations take them at their next turn.

**Back to defaults…**, under the list, asks **Back to the defaults?**: your model, effort, added instructions, default repositories and projects, every system and tool you narrowed and every skill you switched off go back to what the agent's owner set, from each conversation's next turn. New conversations start with the default runtime and payer. The version you accepted stays.

The runtime and who pays never change in a conversation that is already open: start a new conversation to use new ones.

## Accept a new version

When the agent's owner makes a version that may do more, the agent is among those that **need you** in the list, and its page says *Version N may do more. Your conversations keep version M until you accept it.* **Look at version N** shows what it adds: systems, tools, repositories and network hosts, and what changed in its instructions and skills. Until you choose **Accept version N**, your turns keep the version you accepted, without the additions. What the owner removed applies already. **Later** closes it, and nothing changes.

Meanwhile, the additions show in your settings, disabled, as *yours after you accept version N*. Once you accept, your conversations use the new version from their next turn.

[Make and share an agent](agents.md#change-an-agent-versions-widening-and-narrowing) says what counts as doing more.
