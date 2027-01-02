# Keep sensitive data on your own models

Everything an agent reads from a system goes to its model: a tool's answer is part of the next prompt. Security levels let you say which models may read what a system holds. Mark the HR system **Restricted**, and only a model your company runs itself reads what it answers. This page is for Owners and Admins. It covers where models run, the levels of systems, and what Tinfirm does with them. Security levels are in every edition.

## How it works

| Step | What happens |
|---|---|
| Confirm where models run | Under **Models and spend**, **Models**, you say of each of the gateway's models whether it runs in a **Cloud**, **Private cloud** or **Self-hosted**. A model nobody confirmed counts as **Cloud** |
| Give systems a level | Each system is **Standard**, **Confidential** or **Restricted**. **Standard** unless you choose another |
| Conversations keep the level | A conversation takes the highest level of the systems it reads, and keeps it |
| The model must meet it | At every turn and at every request to the gateway, a model that does not meet the conversation's level is refused, and Tinfirm says why |

## The levels

| Level | Which models may read what the system answers |
|---|---|
| **Standard** | Any model the company's gateway serves |
| **Confidential** | A model an admin confirmed as **Private cloud** or **Self-hosted** |
| **Restricted** | A model an admin confirmed as **Self-hosted** only |

## Where models run

| Hosting | What it means | Examples |
|---|---|---|
| **Cloud** | A vendor's model service, under the vendor's terms | Anthropic, OpenAI, Google Gemini, Mistral |
| **Private cloud** | A model service in a cloud account your company controls, under its contract, region and retention | Amazon Bedrock, Azure OpenAI, Google Vertex AI |
| **Self-hosted** | A model on machines your company runs | vLLM, Ollama, TGI, an OpenAI-compatible server of your own |

A member's subscription, or a provider key on their own runner host, always counts as **Cloud**: its requests go from the host to the vendor, and Tinfirm does not see them.

### Confirm where a model runs

1. Open **Models and spend**, **Models**. A model that may run with you asks **Where does it run?** under **Need you**; until you say, it counts as **Cloud**.
2. Choose the model. Under **Where it runs** stand the three places, and what the gateway says of it, for example *hosted_vllm at 10.0.4.2*.
3. Choose the place, then **Save**. **No answer of its own** takes yours back.
4. To say it of many models at once, choose **Add a model** and end its name with `*`, such as `ollama/*`. A model's own answer wins over a prefix, and a longer prefix over a shorter one.

A change counts at once, for the next request of every running turn too. Each change is in the [audit log](audit-log.md) as `model_hosting.changed`.

**Tinfirm suggests, you confirm.** Tinfirm reads the gateway's deployments behind each name (LiteLLM's model list): a provider such as `hosted_vllm` or `ollama`, or an OpenAI-compatible endpoint on a private address, suggests **Self-hosted**; `bedrock`, `azure` or `vertex_ai` suggest **Private cloud**; any other vendor's provider suggests **Cloud**. A name with several deployments gets the weakest of them. Your gateway's operator can also declare a deployment's hosting with `model_info: {tinfirm_hosting: SELF_HOSTED}` in LiteLLM's configuration. A suggestion is only a hint, and never applies by itself: a public address can be your own server, and a private one a proxy in front of a vendor. A gateway whose team makes the keys ([A gateway whose team makes the keys](model-access.md#a-gateway-whose-team-makes-the-keys)) shows no deployments, so you say it of each model yourself.

!!! warning "Fallbacks at the gateway"
    Tinfirm checks the model each request names. If LiteLLM's router falls back from a self-hosted model to a cloud one, that request goes to the cloud. Confirm a name as **Self-hosted** only when every deployment and fallback behind it is.

## Give a system a level

1. Open **Systems** and choose a system, then **Security level** on its **Setup** tab. For a new system, **More settings** of **Add a system** has the same field.
2. Choose its **Security level**.
3. Choose **Save**.

Owners and Admins set the level of the company's systems, and a member sets the level of their own MCP server. Every kind of system has one: a tracker's issues, a code host's repositories, an MCP server's tools, the events of a webhook or a feed, and the messages of a chat that start or hold a conversation. The change is in the audit log as `system.changed`.

An agent shows the highest level of its systems, and so does each system on its page and in the systems' list.

## What happens

- **When a member or a trigger's author chooses a model.** The model list in an agent's settings says where each model runs and which ones the agent's level rules out, for example *qwen3 · Self-hosted* and *claude-sonnet-4-5 (not for Restricted systems)*. Saving a model that does not meet the level of the systems the settings reach is refused, with the level, the systems and the model's hosting.
- **Before a conversation starts.** The agent's readiness says *Model not allowed at this security level*, and the start is refused, until the settings name a model that meets it.
- **A trigger** whose model does not meet the level of its source system and its agent's systems pauses itself before it starts a conversation, as **Its author may no longer use an account, the agent or the payer**, with the reason. Its author names a model that meets the level in its settings, then resumes it ([When a trigger pauses or waits by itself](../user-guide/triggers.md#when-a-trigger-pauses-or-waits-by-itself)).
- **At every turn.** A conversation takes the highest level of the system it began on (an issue's tracker, a webhook, a feed, a chat) and of every system its turns reach, tools and repositories alike. A turn whose model does not meet it fails with *Model not allowed at this security level*: change the model in the settings, then retry.
- **At every request.** A runtime can ask for another model during a turn: a smaller model for background work, a subagent, a `/model` command. Tinfirm checks each request's model, and refuses one that does not meet the level before it reaches the gateway. If the turn then fails, it says which model was refused.

## A conversation's level never comes down

A conversation keeps the highest level it has met, even after the system is taken off the agent, switched off in the settings, lowered or removed: its transcript, its session and its memory still hold what that system answered. Start a new conversation to work on a cloud model again.

Raising a system's level stops, at their next turn, the conversations and triggers whose model no longer meets it, each with the reason. Lowering a model's hosting does the same, at once for the next request.

## Memory, the Setup assistant and AI clients

What a conversation holds keeps its level wherever it goes next:

- **Memory.** A note keeps the level of the conversation that wrote it. A conversation reads only the notes at or below its own level. When Tinfirm tidies a memory ([Company settings](settings.md)), the tidying model reads only the notes its hosting meets; the others stay as they are.
- **The checks of tool calls.** A model that [checks tool calls](findings.md#check-tool-calls) is shown a conversation only when its hosting meets the conversation's level; otherwise it counts as a model that gives no answer.
- **The Setup assistant.** It reviews a run above its own level only when its model meets that level, and then keeps that level for the rest of its conversation. Otherwise it sees the run's facts, not what it read or wrote. Choose a self-hosted model as its **Model** under **Settings**, **Setup assistant** ([Company settings](settings.md#setup-assistant)) if members should review restricted runs with it.
- **AI clients.** Tinfirm cannot know which model a member's AI client uses, so it treats every client as a cloud model. A conversation above **Standard** is listed there by its key, agent and state, without its title, messages, results or questions, with a link to read it in Tinfirm; its questions and approvals are answered in Tinfirm. So are memory notes above **Standard**, and the deliveries of a webhook or feed above it. An Owner or Admin can say otherwise, for every app or for some: [Show them to people's AI apps](#show-them-to-peoples-ai-apps).

## Show them to people's AI apps

Members connect their own AI apps, such as Claude or ChatGPT, to Tinfirm ([Work with Tinfirm from your AI client](../user-guide/ai-clients.md)). Under **Settings**, **AI apps**, choose which of them are shown conversations above **Standard**:

- **No app.** The rule until you change it.
- **Only apps you choose.** Every other app, and every app a member connects later, sees none of their content.
- **Every app except some.** An app that a member connects later is shown them too.

The list has each app that members connected, with the domain of its maker and how many members use it. To choose an app before anybody connects it, choose **Add by its address** and enter its client ID, the address of the document its maker publishes. **Personal access tokens** are one entry: a token does not say which program uses it, so you allow every program with a token, or none.

The apps are shown **Confidential** conversations. Switch on **Restricted ones too** if they may see Restricted ones as well, which otherwise only a self-hosted model reads.

What an app is shown goes to its own model, under its vendor's terms: Tinfirm cannot check which model that is. A change holds from the app's next request on, and what the app read before stays with it. Each change is in the [audit log](audit-log.md).

!!! warning "Apps on a member's own computer"

    An app that runs on a member's computer, Claude Code for example, cannot prove that it is that app: another program on the same computer can pose as it, once the member allows it on the consent page. If that is too much for your data, choose only apps that run at their maker's address, or no app.

## What a level does not do

- It decides which model reads a system's data, not where an agent may write it: a Restricted conversation can still comment on a Standard tracker or post to a chat, within its tools' modes and approvals.
- It does not decide where a turn runs: a member's own runner host or a cloud VM still sees the data in its sandbox.
- A chat platform's messages and the Gmail add-on's cards pass through Slack's, Microsoft's or Google's services, as any message of theirs does.
