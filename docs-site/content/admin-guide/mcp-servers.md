# Give agents the tools of an MCP server

An MCP server is a system whose tools agents can call: search your CRM, read your wiki, query a database. You add the server once. Tinfirm reads its tools into a catalogue and keeps it up to date, you confirm what each tool does, and each agent gets the tools it needs. This page is for Owners and Admins. It also covers the MCP servers members add for themselves, and the switch that turns those off.

What every system shares, such as the company's accounts, lending, **Test**, pausing and removing, is in [Add systems and lend their accounts](systems.md).

## How it works

| Step | What happens |
|---|---|
| Add | You add the server under **Systems**, with its endpoint, and say whether it needs an account |
| Account | Each call acts with an account: a person's own, one of the company's lent to a group or a service account, or none for a server that checks no credential |
| Catalogue | Tinfirm reads the server's tools by itself, right after you add the server and every few hours. You confirm whether each one reads or writes, and may switch any off |
| Agent | Whoever edits an agent gives it the server's tools, each **Allowed** or **Asks first** |
| Run | A run lists the agent's tools as `{handle}_{tool}`, for example `crm_search_customers`. The Tinfirm server makes each call with the conversation's account and gives the result to the agent |

The agent never sees the server's address or token, and cannot call a tool it was not given. Your server sees the account the conversation acts with, and answers each person by its own rules.

## What the server must offer

Share this with whoever runs the server:

- **MCP over Streamable HTTP** at one https URL, with the `initialize`, `tools/list` and `tools/call` requests. Any official MCP SDK does this.
- **A certificate the Tinfirm server trusts**: a public certificate authority, or your own one added by your operator.
- **Reachable from the Tinfirm server**, which reads the catalogue and makes every call. Runner hosts and sandboxes never reach the server.
- **A credential, or none**: a bearer token, a token in a header of its own name, a sign-in with OAuth, or nothing for a server only Tinfirm's network reaches. Map each token or sign-in to a user and enforce that user's permissions.
- **Answers in time**: each request within 20 seconds and each tool call within 60 seconds, unless your operator changed them.
- **Small results**: arguments up to 64 KiB and results up to 800 KiB. Give tools a `limit` or a page.
- **Text results**: text reaches the agent as it is. An image, audio or a resource in a result is replaced by a text that names its type.
- **Tool names** of 1 to 64 letters, digits, `_` and `-`, unique ignoring case. A tool with another name is skipped.
- **Refusals that mean something**: a `401` or `403` to `initialize` tells Tinfirm the account was refused, so it asks for a new token or a new sign-in. A `403` to a tool call is the tool's answer for that account: the agent sees it as the tool's error.

## Add a company MCP server

1. Open **Systems**, choose **Add a system**, and under **Tools** choose **MCP server**.
2. Enter the **MCP endpoint**, the URL the server answers MCP at, for example `https://tools.example.com/mcp`, and the **Name**. Use https, without a user name, password, query or fragment.
3. Turn **Needs no account** on if the server checks no credential ([A server that needs no account](#a-server-that-needs-no-account)).
4. **More settings** holds the rest. Where your operator declared networks, **Network** chooses how Tinfirm reaches the server: directly, or through one of them ([Servers behind a VPN](#servers-behind-a-vpn)). **Token header** is the header a token goes in: leave it empty for `Authorization: Bearer`, or name another, such as `X-Api-Key`, if the server reads the token there. **Security level** is as for every system.
5. Choose **Add**.

The name makes the handle that prefixes the server's tools in a run: *CRM* gives `crm`, and the tool `search_customers` is `crm_search_customers`. A rename keeps the handle.

**A server that needs no account** is reached before it is added. When it answers, its page opens on **Tools**, with the tools it lists. Confirm what each one does, and give them to agents: nothing else is needed.

**A server that needs accounts** is added at once. Tinfirm looks for its sign-in and sets it up where it can ([Sign in with OAuth](#sign-in-with-oauth)). Then:

1. Choose how calls sign in: under **Accounts**, **Add an account** and lend it to groups and service accounts, or let members connect their own. **Test** tells you beforehand whether the server answers without a token or asks for one.
2. Open **Tools**. Tinfirm reads them within seconds after the account is stored. Confirm what each tool does.
3. Give the tools to agents.

## Sign in to the server

Every call acts with one account. The order is the same as on every system:

| Who calls | The account |
|---|---|
| A person's own conversation | Their own account on the server, else an account lent to one of their groups |
| A trigger's conversation | What the trigger names: its author's own account, or the account lent to its service account |
| **Test**, **Refresh** on the tools | The account you pick there; else your own working account; else the company's only enabled, working one; else none |
| Tinfirm, when it reads the tools by itself | The company's account that read them last, else the oldest that works. Never a member's own account, but for a server of their own |
| Any call to a server that needs no account | None |

A person who holds no account, and whose groups are lent none, is asked to connect one when the agent first calls the server: the call waits and runs once they connect.

Tinfirm knows whether a tool writes only from what you confirm ([Confirm what each tool does](#confirm-what-each-tool-does)). An account lent read-only refuses the tools confirmed or counted as writes, and nothing more. Scope the token or the sign-in at the server too, so that the limit holds there.

### With a token

Paste the token the server issued: as an account of the company, with **Add an account** on the server's page, or as a member's own, on their page **You**. Tinfirm checks it with an `initialize` call in the **Token header** and keeps it only when the server accepts it. A token from a sign-in always goes as `Authorization: Bearer`, whatever the token header.

### Sign in with OAuth

A server that offers OAuth is signed in to through its **Sign-in app**. Tinfirm finds the server's authorization server as the MCP specification describes, when the server is added and whenever you save the app.

- **Set up by itself.** Where the authorization server accepts Tinfirm's client metadata document, or lets clients register themselves, nothing needs registering by hand. **Sign-in app**, on the server's **Setup** tab, says that it is set up, and its panel names the address people sign in at.
- **Set up by hand.** When the authorization server offers neither, open **Sign-in app** on the **Setup** tab and register a client there with the address it shows, for example `https://tinfirm.example.com/api/oauth/callback`. Then enter its **Client ID**, its **Client secret** (empty for a public client), and **Scopes** if you want others than the server's, and choose **Save**. Saving with the client ID empty looks for the sign-in again and says what is missing.

Once the app is set, **Add an account** offers **Sign in**, and members can sign in on their page **You**. Tinfirm refreshes access tokens before they expire. It revokes a grant at the server when its account is removed, where the server has a revocation endpoint. Removing the whole server revokes nothing: revoke the grants at the server.

??? note "What the server's authorization side must support"

    - Answer an `initialize` without a token with `401` and a `WWW-Authenticate: Bearer` header naming its protected-resource metadata, or serve that document at `/.well-known/oauth-protected-resource`. It names the authorization servers and, as its `resource`, the MCP endpoint exactly.
    - Publish authorization server metadata with the authorization and token endpoints, `code_challenge_methods_supported` listing `S256`, and if it has them, the revocation and registration endpoints and `scopes_supported`.
    - Take Tinfirm as a client by a client ID you enter, by Tinfirm's client metadata document, or by dynamic registration, with the callback URL as a redirect URI. The authorization server must reach your Tinfirm's public address to fetch the metadata document.
    - Accept the `resource` parameter, issue access tokens for your MCP endpoint, and issue refresh tokens.

## Confirm what each tool does

The server's **Tools** tab shows its catalogue, and says when it was last read and when Tinfirm reads it next. Open a tool for its description and its name in a run.

**Tinfirm reads the tools by itself**: within seconds after the server is added or moved, and after an account of the company is added, signed in again or enabled; then every six hours, unless your operator set another time or switched these reads off. It reads with the company's own account on the server, never with a member's. Where the company has none, because every member signs in with their own account, the tab reads the tools with your account when you open it, at most once a day.

You need not wait: **Refresh**, above the tools, then **Read them**, reads them now, with **The usual account** or one of the company's that you pick under **With**. It says what changed, for example that two tools were added and one removed.

Whoever reads them, the same holds:

- **New tools** join the catalogue unconfirmed. No agent gets one until its editor adds it. The list of **Systems** puts a server with tools **to confirm** under **Needs you**, with how many, so that you notice one that came overnight.
- **A tool the server no longer lists** leaves the catalogue. Runs no longer list it.
- **A tool whose description, input schema or hints changed** loses its confirmation and must be confirmed again: until then it counts as a write, and an agent that was allowed to run it asks first. A changed title alone keeps it. Owners and Admins are told in their [inbox](../user-guide/inbox.md#if-you-are-an-owner-or-admin), *{server} changed 2 of its tools*, and for your own server you are. It opens the server on its tools: those that changed come first and say when. The item leaves once each is confirmed again, or is off.
- **A failed read** keeps the catalogue as it was. The server then shows **Unreachable**, and its page says why. Tinfirm tries again by itself, after five minutes at first and then less and less often. When the server asks for an account and there was none, it was reached: add one (the button is offered there), and the tools are read with it at once.

**Every tool counts as a write until you confirm it.** That holds everywhere: agents ask before each call to it, and an account lent read-only never calls it. The unconfirmed tools stand first, under **to confirm**, each with two buttons:

| Choice | Means |
|---|---|
| **Reads** | It only reads: agents may call it without asking, where their settings say so |
| **Writes** | It counts as a write: agents ask first where their settings say so, and an account lent read-only never calls it |

Open a tool to read its description first. The server's own hints only suggest an answer: the choice that they point at says so (`readOnlyHint`, `destructiveHint`), but nothing is confirmed until you choose. Confirm effects as they are: Tinfirm knows a write only by your word. To change your answer later, open the tool.

Each confirmed tool has a switch, **Offer it to agents**: an agent whose definition names an offered tool gets it, and no agent gets a tool that is off.

## Give the tools to agents

In an agent's editor, whoever may edit it adds the server under **What it may use**, **Add a system** ([Make and share an agent](../user-guide/agents.md)). A server new to the agent brings every tool it offers: confirmed reads **Allowed**, writes and unconfirmed tools **Asks first**. **Asks first** makes each call wait for an approval, from the person in their own conversation, or from the trigger's team.

- An **Allowed** tool that later counts as a write, because you confirmed it writes or a later read dropped its confirmation, needs approval again until the agent's editor allows it again.
- A person's settings, or a trigger's, may switch the server off or make an allowed tool need approval, never the reverse.
- A run lists a tool only when the server offers it, the server is not paused, the agent has it, the settings leave it on, and the conversation's account may use it.
- An agent holds at most 100 systems and 200 tools of one system. A run lists at most 200 tools in all.

## A server that needs no account

Some servers check no credential: they are reachable only from Tinfirm's network, and their network policy is their boundary. Set such a server to need no account, rather than give every person and service account a token it ignores.

Turn **Needs no account** on when you add the server, or later with **Change** on its page. Tinfirm then calls `initialize` and `tools/list` without a credential. If the server does not answer both, the form says what it answered, and nothing is added or changed. If it asks for a credential, turn **Needs no account** off.

From then on, every conversation calls the server without a credential, and a trigger needs no account there. The server's page and each member's page **You** say that it needs no account, and so does the trigger editor. Accounts connected before stay, but are not used.

Set it only on a server that truly checks nothing, and only when nothing but Tinfirm can reach it. Anyone who can reach the server can call it as Tinfirm does.

Turn it off to need accounts again. A person's conversation that used the server then waits for an account at its next call. A trigger's conversation cannot use it until the trigger names an account there. If a server starts asking for a credential while set to need none, its calls are refused and the agent says so.

## Web search for agents

Agents search the web through Tinfirm, never through the model's provider. The model relay refuses every request that asks the provider to run a tool itself: its web search or web fetch, its code execution, its connection to an MCP server. There is no setting that allows it. The runtimes' own web search through the provider is switched off in Tinfirm's runs (Claude Code's **WebSearch**, Codex's web search), so an agent that needs search gets it as an MCP tool, like any other.

To give agents web search:

1. Run a search MCP server that agents may use: one in front of a search engine you choose, such as a SearXNG of your own, or one of a search service your company has a key for. Keep the key on the MCP server's side or store it as an account of the company here, never in a prompt.
2. Add it as a company MCP server ([Add a company MCP server](#add-a-company-mcp-server)). If it is reachable only from Tinfirm's network and checks no credential, turn on [**Needs no account**](#a-server-that-needs-no-account), so that no member has to connect one.
3. Confirm its search tool as one that **Reads**, and add the server to the agents that should search.

Each search is then a tool call the Tinfirm server makes: it appears in the audit log with the conversation, the run, the agent and the query, it follows the agent's tool settings and the approvals they ask for, and it counts as data sent to that server (see [Keep it safe](#keep-it-safe)). What a search returns comes from the web: treat it as untrusted, as any tool result.

Claude Code's **WebFetch** stays on: it fetches pages from the sandbox, through the runner host's egress proxy, which reaches only the hosts your operator allows.

## Move a server to a new endpoint

When the server moves to another host, port or path, **Change** takes the new **MCP endpoint**. A token is sent only where it was given, so saving the new endpoint:

- removes every account on the server, members' own and the company's, with their lending (the form warns before it saves);
- removes the sign-in app found at the old address, and looks for one at the new address;
- makes the server **Not tested yet** again.

It keeps its name, handle, tools with their confirmed effects, agents' tools and triggers. Afterwards, add an account for the new address and lend it again, and ask the people who used the server to connect their accounts again. Tinfirm reads the tools at the new address by itself, as after you added the server. A tool whose definition differs there loses its confirmation.

## Servers on your own network

Tinfirm reaches MCP servers over https only, and refuses private addresses. For a company server on your own network, ask your operator to name its host as an internal host: that host may then be reached at a private address and over http. Your operator may also let every company system reach private addresses. [Server configuration](../reference/configuration.md) lists the settings. When the Tinfirm server's outbound traffic is limited, your operator also allows the server's host.

## Servers behind a VPN

Your operator can declare **networks**: each is a VPN, such as an office behind OpenVPN, a NetBird network or a tailnet, that Tinfirm reaches through a gateway the operator runs ([Networks of MCP servers](../operator-guide/networks.md)). For a company MCP server inside one, choose that network under **More settings**, **Network**, when you add it, or later with **Change**. Tinfirm then sends every request to the server through the network's gateway, which finds the server's host inside the VPN; the endpoint may use a name that resolves only there. The server's **Setup** tab names the network.

- **Only the networks your operator declares for your company** are offered, and only on company servers: a member's own server is never reached through a network.
- **Another network is a new endpoint.** The same address through another route may be another server, so choosing another network, or none, removes every account on the server, as a new endpoint does ([Move a server to a new endpoint](#move-a-server-to-a-new-endpoint)). The form says so before you save.
- **https only**, unless your operator allows http through that network.
- **Signing in with OAuth** opens the server's sign-in page in your own browser, not through the network: if that page is inside the VPN too, connect to the VPN first, or use a token.
- **When your operator removes a network**, its servers stay, and their **Setup** says *the deployment no longer declares: nothing is sent*. Choose another network, or none.

## Members' own MCP servers

Any member may add an MCP server of their own, on their page **You**, under **Your own MCP servers**, **Add**: its address and **Name**, whether it **Needs no account**, and the header for their token.

- **Only its owner** sees it, changes it and uses it. To anyone else, Admins and Owners included, it does not exist. Its page says *Your own MCP server: it acts for you only, with your own account, and nobody else sees it, admins included.*
- **Its owner manages it** as you manage a company server: the sign-in app, **Test**, **Refresh**, confirming effects, switching tools off, whether it needs an account, and removing it. They connect their own account on it on their page **You**, and Tinfirm reads its tools with that account.
- **It holds no account of the company**, cannot be paused, and goes when its owner leaves the company.
- **It must be on a public address.** It never reaches a private address, whatever your operator allows, and internal hosts do not apply to it.
- **Its tools reach only its owner's conversations**, through **My settings** of each agent, under **Your own MCP servers** ([My settings for an agent](../user-guide/my-settings.md)), never through an agent's definition. A trigger may add its author's own servers only while it acts with the author's own accounts everywhere.

The company decides whether members may do this, under **Settings**, **What members may use**: **Their own MCP servers**, on by default ([Company settings](settings.md#their-own-mcp-servers)). Turning it off asks first: *The servers members added stay, but no conversation uses them, and nobody can add one until you turn this on again.* **Kill switches** then shows **Members’ own MCP servers**, *Off for everyone*, and a conversation that needs such a server says it is switched off.

## Keep it safe

- **An account lent is the company's.** Whoever it is lent to acts at the server as its user. Lend it read-only where you can, and give its user at the server only what the groups and service accounts that borrow it need.
- **The server receives what agents pass to its tools.** A call's arguments go to the server as the agent wrote them, a read tool's too, and they can include what the agent read elsewhere in the conversation: a ticket, a file, another system's answer. Nothing asks before such a call. The server's page says so under its name, and calls a server that is neither on one of your operator's internal hosts nor reached through one of their networks, a member's own included, *a third-party server*. Give an agent a third-party server's tools only where what its conversations read may go there. A call's arguments are at most 64 KiB as JSON; a larger call is refused and nothing is sent.
- **What a tool returns comes from outside.** A tool that reads a ticket or a web page can return text written to steer the agent. Tinfirm tells the agent that tool results are other people's words, but the agent may still follow them. Give agents that read such content no tool that writes to anything they could be steered against.
- **Confirm effects as they are.** Tinfirm knows a write only by your word. Leave writes at **Asks first** on agents unless their work needs otherwise, and switch off what no agent should call.
- **Rotate a token** by storing the new one on the account, or a member on their own, then revoking the old one at the server.
- **The Tinfirm server calls the endpoint you entered**, with the account's token. If it should reach nothing else on your network, ask your operator to limit its outbound traffic to the systems it needs.

## Limits

| Limit | Value |
|---|---|
| A tool's name | 1 to 64 letters, digits, `_` and `-`, unique on the server ignoring case |
| A tool's title and description kept | 200 and 4000 characters |
| Pages of the server's tool list read | 10 |
| Tools of one server | 500, each schema at most 64 KiB, 2 MiB in all; each page of the list at most 1 MiB. Beyond, the read fails and says which limit |
| Refreshes of one server | One a minute |
| Tinfirm's own reads of one server | Every 6 hours, unless your operator set another time |
| A tool's name in a run | At most 64 characters; a longer one is cut and given a short hash |
| Arguments of a call | 64 KiB as JSON; a larger call is refused, never sent |
| A result given to the agent | 800 KiB |
| The token header | 1 to 64 letters, digits and `-`, not a header Tinfirm or the transport sets |
| Systems on one agent | 100, with at most 200 tools of one system |
| Tools in one run | 200, every system counted |

## Troubleshooting

| What you see | Cause | What to do |
|---|---|---|
| *Couldn't read the server's tools: … answered 404 to initialize* (or 405) | The endpoint is not the server's MCP URL | **Change** it to the URL the server answers MCP at, often ending in `/mcp` |
| *The server's answer to initialize is not a JSON-RPC message with the request's id* | The URL answers a web page or another API | The same |
| *The gateway of the network … refused to open a connection to …* | The network's gateway does not allow the server's host or port, cannot find the host inside the VPN, or the server does not answer | Check the endpoint; ask your operator whether the network allows it ([Networks of MCP servers](../operator-guide/networks.md#troubleshooting)) |
| *… could not be reached through the network …* | Tinfirm cannot reach the network's gateway | Ask your operator |
| *… a network the deployment no longer declares: nothing is sent* | Your operator removed the network, or no longer offers it to your company | **Change** the server: another network, or none |
| *The server asks for an account, and there was none* | The server wants a token, and nobody's account could be used | **Add an account**, or connect your own on your page **You** |
| *The server refused the account it was read with* | The token is wrong or revoked, the **Token header** is not the one the server reads, or the sign-in was revoked | **Store a new token** or **Sign in again**; check the token header with **Change** |
| **Needs no account** is refused | The server asks for a credential, or does not answer `tools/list` without one | Turn it off, and add an account |
| Tools lose their confirmation again and again | The server changes their description, schema or hints at each answer, for example with a date in them | Ask whoever runs the server to keep them the same |
| **Sign-in app** says the server offers no sign-in | It answers without a token, its discovery failed, or Tinfirm could not register | Read the reason, fix the server's metadata, or use tokens |
| A tool is missing from an agent's run | It is switched off or gone, the agent does not have it, the person's settings switch it off, the server is paused, or the tool writes and the conversation acts through an account lent read-only | The **Tools** tab, the agent's **Systems and tools**, the settings |
| The agent sees *The server refused tools/call: …* | The server answered the call with an error | Its message is in the result: fix the arguments or the server |
| The agent's call is refused as too large | A result above 800 KiB | Let the tool take a `limit` or a page |
| The agent's call fails after a minute | The tool took longer than the tool timeout | Make the tool answer within 60 seconds |
