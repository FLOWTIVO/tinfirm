# Add systems and lend their accounts

A system is a service agents work with: a tracker, a code host, an MCP server, a chat, a webhook that other software posts to, or a feed that Tinfirm reads. This page is for Owners and Admins. It shows how to add Jira, Linear, GitHub, GitLab, Bitbucket and Git, set up sign-in, test a system, and add the company's accounts on it. It also covers lending those accounts to groups and service accounts, and how a conversation picks the account it acts with. MCP servers, webhooks, feeds and chats have pages of their own: [MCP servers](mcp-servers.md), [Receive webhooks](webhooks.md), [Read a feed](feeds.md) and [Set up Slack and Microsoft Teams](chat-systems.md).

Only Owners and Admins add, change, test, pause and remove a company system. The same goes for its sign-in app, the company's accounts on it and their lending. Everyone but a Viewer can connect their own account on a system, under their name, **You** ([Connect your accounts](../user-guide/accounts.md)).

An account of the company on a system is a token or a sign-in that Tinfirm keeps in its vault. The API, the audit log and some messages call it a *credential*.

## The kinds of system

**Systems** lists the company's systems: those that need you first, then **Working** and **Paused**. Each row shows the system's name, its kind, its state, what it waits for, and how many agents and triggers use it. The buttons above the list narrow it to **Needs you** or **Paused**. A system opens beside the list on a wide screen, and as a page of its own on a phone.

| Kind | Under | What agents get | Address | Sign-in app | Triggers |
|---|---|---|---|---|---|
| **Jira** Data Center | Trackers and code | Issues; read and write tools | **Base URL** | Yes | Issues, polled |
| **Jira** Cloud | Trackers and code | The same | **Site URL** | Yes | Issues, polled |
| **Linear** | Trackers and code | The same | **Workspace URL** | Yes | Issues, polled |
| **GitHub** | Trackers and code | Issues, pull requests, repositories | **API URL** | Yes | Issues and pull requests, polled |
| **GitLab** | Trackers and code | Issues, merge requests, projects | **Instance URL** | Yes | Issues and merge requests, polled |
| **Bitbucket** Cloud | Trackers and code | Pull requests, repositories | **API URL** | Yes | Pull requests, polled |
| **Bitbucket** Data Center | Trackers and code | The same | **Base URL** | Yes | Pull requests, polled |
| **Other Git server** | Trackers and code | Repositories on any https git host, cloned and pushed with a token | None | No: tokens only | None |
| **MCP server** | Tools | The server's own tools ([MCP servers](mcp-servers.md)) | **MCP endpoint** | Found by discovery | None |
| **Slack**, **Teams** | Chats | Direct messages and channels through Tinfirm's bot ([Set up Slack and Microsoft Teams](chat-systems.md)) | Fixed | Slack only | Channel triggers |
| **Webhook** | They tell Tinfirm | Deliveries other software posts ([Receive webhooks](webhooks.md)) | None: Tinfirm gives it a URL | No | Webhook triggers |
| **Feed** | They tell Tinfirm | Each new item of an RSS, Atom or JSON feed ([Read a feed](feeds.md)) | **Feed URL** | No account; a token of its own for a feed that is not public | Feed triggers |

## Add a system

1. Open **Systems** and choose **Add a system**.
2. Say what to connect: pick the kind, or describe it to the [Setup assistant](../user-guide/setup-assistant.md), which drafts what it can for you to apply.
3. For Jira and Bitbucket, say **Where it runs**: **Jira Cloud** or **Bitbucket Cloud**, or **Our own server** for a Data Center.
4. Enter the address, named as the table above shows, and the **Name**. The name has 1 to 100 characters, and no other system of the company may have it, ignoring case.
5. **More settings** holds what you rarely change: the **Security level** ([Keep sensitive data on your own models](security-levels.md)) and, for a tracker or a code host with triggers, **Check for changes every**, from 30 seconds to an hour and every minute at first. More often reacts sooner and uses more of the system's rate limit.
6. Choose **Add**. The system's page opens.

Then, on the system's page: **Test** it ([Test a system](#test-a-system)). Under **Setup**, set the **Sign-in app** if people should sign in rather than paste tokens. Under **Accounts**, **Add an account** and lend it to the groups and service accounts that act there. On GitHub, GitLab, Bitbucket and Git, **Add a repository** for each repository agents clone. Then write the triggers that watch it ([Write a trigger](../user-guide/triggers.md)). A Git server has no test and no sign-in app: add an account, lend it, and add the repositories.

Tinfirm makes the system's **handle** from its name, for example `support_jira` for *Support Jira*. The handle prefixes the system's tools in a run, such as `support_jira_comment`. Nobody types it, and it never changes, so renaming a system keeps every tool's name.

The kind and the address never change. Tinfirm sends a token only to the address it was connected at. To move a system to another address, add a new one. An MCP server's endpoint and a feed's URL are the exceptions ([Move a server to a new endpoint](mcp-servers.md#move-a-server-to-a-new-endpoint), [Read a feed](feeds.md#add-a-feed)): a feed's token goes with it only to another page of the same host.

## The system's page

Under the name stand the system's state and its kind. The one thing to do next has a button of its own, such as **Add an account**, **Resume** or **Test again**; the three dots hold **Test**, **Change**, **Pause** and **Remove**. A paused system, a failed test and a bot that is missing say so at the top of the page. On a wide screen, **About** and **Used by** stand beside the page: the address, the handle, the last test, and the agents and triggers that use it.

The tabs depend on the kind, and each says how much it holds:

| Tab | Kinds | What it holds |
|---|---|---|
| **Accounts** | Jira, Linear, GitHub, GitLab, Bitbucket, Git, MCP server, Slack | The company's accounts, those that need you first, and how many members use their own |
| **Tools** | Jira, Linear, GitHub, GitLab, Bitbucket, MCP server, Slack | The tools, named as a run names them |
| **Repositories** | GitHub, GitLab, Bitbucket, Git | The repositories agents may clone |
| **Channels** | Slack, Microsoft Teams | [Set up Slack and Microsoft Teams](chat-systems.md) |
| **Deliveries**, **Mapping** | Webhook | [Receive webhooks](webhooks.md) |
| **Items** | Feed | [Read a feed](feeds.md) |
| **Setup** | All | One line for each thing you set once: the name and address, the security level, the **Sign-in app**, the **GitHub App**, how often it is read, its **Triggers** and its **Connection**. A line opens what it is about |

**Change** renames the system and changes its settings, such as how often Tinfirm checks it for changes.

## Addresses and tokens, per kind

A token is a user's token at the system. For an account of the company, use a user of the company's own, such as a machine user: whoever the account is lent to acts as that user. Give the token only the permissions agents need. An account lent read-only needs only the read permissions. Tinfirm checks every token, except a Git token, by asking the system whose it is before it keeps it.

=== "Jira Data Center"

    - **Base URL**: the address you open Jira at, without `/rest`, for example `https://jira.example.com`. Jira Data Center or Server 8.14 or later.
    - **Token**: a personal access token of the Jira user.
    - **Permissions** in the projects agents and triggers use: *Browse projects* to read and poll; *Add comments* to comment; *Transition issues* to move issues; *Create attachments* for a trigger that attaches documents; *Link issues* to link an issue to a change request Tinfirm opened.

=== "Jira Cloud"

    - **Site URL**: the site without a path, for example `https://acme.atlassian.net`.
    - **Token**: the Atlassian account's email and an API token, joined by a colon without spaces: `alice@example.com:api-token`. Create the API token at id.atlassian.com, under *Security*, *API tokens*.
    - **Or a service account**: an Atlassian service account's OAuth 2.0 credential, its **Client ID** and **Client secret** ([Add a Jira Cloud service account](#add-a-jira-cloud-service-account)). Its API tokens do not work here: they are valid only through Atlassian's gateway, which a token is never sent to.
    - **Permissions**: the same as on Data Center.

=== "Linear"

    - **Workspace URL**: the address of your workspace, for example `https://linear.app/acme`, with nothing after the workspace's name. An account of another workspace is refused.
    - **Token**: a personal API key of the Linear user. In Linear: *Settings*, *Account*, *Security & Access*. An admin of the workspace may have switched API keys off for members.
    - **Or the application itself**: the *Client ID* and *Client secret* of an OAuth application of yours ([Add a Linear application](#add-a-linear-application)).
    - **Permissions**: *Read* to read and poll; *Write* to comment, label and move issues. A key can be kept to some teams.

=== "GitHub"

    - **API URL**: `https://api.github.com`, or `https://<host>/api/v3` on GitHub Enterprise Server.
    - **Token**: a personal access token of the GitHub user. With a fine-grained token: *Issues*, *Pull requests* and *Metadata* read to read and poll; *Issues* and *Pull requests* read and write to comment, label and close; *Contents* read to clone; *Contents* read and write to push and open pull requests.
    - Leave out *Workflows*, so that GitHub refuses a push that changes a workflow. A classic token needs `repo` (without `workflow`), which reaches every repository the user can.

=== "GitLab"

    - **Instance URL**: the instance's address, for example `https://gitlab.com`. Tinfirm adds `/api/v4`.
    - **Token**: a personal, group or project access token. A group or project token keeps it to those projects.
    - **Scopes**: `read_api` to read and poll; `api` to comment, label, close and open merge requests; `read_repository` to clone; `write_repository` to push.

=== "Bitbucket Cloud"

    - **API URL**: `https://api.bitbucket.org/2.0`, the same for every workspace.
    - **Token**: an API token with scopes of the Atlassian account, for the app Bitbucket. Create it at id.atlassian.com, under *Security*, *API tokens*.
    - An access token of a repository, a project or a workspace does not work: it is no account's, so Tinfirm could not tell its own comments from other people's.
    - **Scopes**: read on the *account*, *repositories* and *pull requests* to read, poll and clone; write on *pull requests* to comment, decline and open them; write on *repositories* to push.

=== "Bitbucket Data Center"

    - **Base URL**: the address you open Bitbucket at, without `/rest`, for example `https://bitbucket.example.com`, with its context path if it has one.
    - **Token**: a personal HTTP access token of the Bitbucket user: in Bitbucket, *Manage account*, *HTTP access tokens*. Take a personal one rather than a project's or a repository's: comments and pull requests then carry that user's name.
    - **Permissions**: *Repository read* to read, poll, clone and comment; *Repository write* to push, to open pull requests and to decline them.

=== "Git"

    - No address: the system holds repositories on any https git host.
    - **Token**: one the host accepts for git over https, with read access to clone and write access to push. Tinfirm keeps it as it is, without a check: the first clone uses it.
    - A Git server has no sign-in app, no **Test** and no tools, and Tinfirm opens no change request there.

## Set up the sign-in app

A system's **Sign-in app** is its one OAuth client. With it, members connect their own accounts, and you add the company's, by signing in at the system. Without it, accounts connect by token only. Jira Data Center, Jira Cloud, Linear, GitHub, GitLab and Bitbucket take an app you register at the provider. An MCP server's app is usually found by itself ([MCP servers](mcp-servers.md#sign-in-with-oauth)).

1. On the system's **Setup** tab, open **Sign-in app** and copy the address under **Register this address at** and the system's name, for example `https://tinfirm.example.com/api/oauth/callback`. It is the callback URL, and it must match exactly at the provider.
2. Register an OAuth app at the provider with that callback URL (below).
3. In the same panel, enter the **Client ID**, the **Client secret** and, if you want other than the kind's defaults, the **Scopes**, with a space between them. Choose **Save**.

The client secret goes into the company's vault and is never shown again. Leave the secret empty when you change the app later to keep the stored one. **Remove**, in the panel, stops sign-ins: accounts that signed in keep working until their sign-in expires, then ask to be connected again.

Every sign-in expires after 10 minutes if it is not finished, and returns to the page it started from. Tinfirm refreshes the access token before it expires, so people sign in once.

| Kind | Where to register the app | Default scopes |
|---|---|---|
| Jira Cloud | The Atlassian developer console: create an *OAuth 2.0 integration*. Under *Permissions*, add the Jira API with `read:jira-work`, `read:jira-user` and `write:jira-work`, and the user identity API with `read:me`. Under *Authorization*, add the callback URL. Under *Distribution*, allow sharing so that others than its owner can authorize it. Copy the client ID and secret from *Settings*. | `read:jira-work read:jira-user write:jira-work offline_access read:me` |
| Jira Data Center | In Jira, *Administration*, *Applications*, *Application links*: create a link to an *External application* with *Incoming* authentication. Enter the callback URL as the *Redirect URL*, and set the *Application permission* to *Write* (or *Read*, with the scope `READ`). | `WRITE` |
| Linear | In Linear, *Settings*, *Administration*, *API*: create an *OAuth application*. Enter the callback URL. Copy the client ID and the client secret. | `read,write` |
| GitHub | *Settings*, *Developer settings*, *OAuth Apps*, *New OAuth App*, of the organization that owns the repositories or of a user; on GitHub Enterprise Server, on your host. Enter Tinfirm's address as the *Homepage URL* and the callback URL as the *Authorization callback URL*, then *Generate a new client secret*. | `repo` |
| GitLab | Your user settings, *Applications* (or a group's, or the *Admin Area*'s), *Add new application*. Enter the callback URL as the *Redirect URI*, tick *Confidential* and the scope `api`. Save, and copy the *Application ID* as the client ID, and the *Secret*. | `api` |
| Bitbucket Cloud | In the workspace's settings, *OAuth consumers*, *Add consumer*. Enter the callback URL, tick *This is a private consumer*, and give it the permissions *Account: Read*, *Repositories: Write* and *Pull requests: Write*. Copy the *Key* as the client ID, and the *Secret*. | None: a consumer's permissions are what it may do |
| Bitbucket Data Center | In Bitbucket, *Administration*, *Application links*: create a link to an *External application* with *Incoming* authentication. Enter the callback URL as the *Redirect URL*, and set the permission *Repositories: Write*. | `REPO_WRITE` |

For agents that only read, narrow the scopes at the provider and on the app: `read_api` (and `read_repository`) on GitLab, `READ` on Jira Data Center, `REPO_READ` on Bitbucket Data Center, a consumer with read permissions only on Bitbucket Cloud, and on Jira Cloud the default scopes without `write:jira-work`. GitHub's OAuth scopes cannot be narrowed to reading private repositories: use `public_repo` for public repositories only, or ask for fine-grained tokens. An organization that restricts third-party OAuth apps must approve the app first.

A Jira Cloud sign-in must include the system's site: Atlassian asks which sites to allow. Jira, GitHub and Bitbucket offer Tinfirm no way to revoke a grant. When you remove an account there, or a member disconnects their account, revoke the grant at the provider too. On GitLab and Linear, Tinfirm revokes it for you.

## Set up the GitHub App

A GitHub system can hold one GitHub App: your company's own, registered at GitHub by you. Each installation of the App becomes an account of the company, and every agent run that acts through it gets a token of its own: only for the run's repositories, only to read and write code and pull requests, and valid for one hour. Tinfirm renews it while the run works and checks, each time, that the conversation may still use the account. A stolen copy of such a token is worth an hour of the run's repositories, never your other repositories, and never your workflows.

Before you start, ask your operator to upgrade the runner hosts: a run on an App's installation runs only on a host that can renew its tokens. Until one is connected, it waits with *No host for its GitHub App*. The App's panel counts the hosts that cannot yet.

1. At GitHub, in your organisation's **Settings**, **Developer settings**, **GitHub Apps**, choose **New GitHub App**. Give it a name, any homepage URL, and turn **Webhook** off.
2. Under **Repository permissions** give it:

    | Permission | Access |
    |---|---|
    | Contents | Read and write |
    | Pull requests | Read and write |
    | Metadata | Read-only |
    | Issues | Read and write, when agents use the system's issue tools |
    | Workflows | **No access** |

    Never give it Workflows: Tinfirm never asks for it, so an agent cannot change your CI.
3. Create the App, note its **App ID**, and under **Private keys** choose **Generate a private key**. GitHub downloads a `.pem` file.
4. **Install App** on your organisation, with all repositories or the ones agents work in.
5. In Tinfirm, on the GitHub system's **Setup** tab, open **GitHub App**, enter the **App ID**, paste the whole `.pem` file as the **Private key**, and choose **Save**. Tinfirm asks GitHub for the App with the key. The key goes to the vault; nobody sees it again.
6. Under **Accounts**, choose **Add an account**, then **GitHub App**, and pick the installation. Lend the new account to groups or service accounts like any other.

To rotate the key, generate a new one at GitHub, paste it in the same panel as the **New private key** and choose **Replace the key**, then delete the old key at GitHub. To remove the App, or to set another App in its place, remove its installations' accounts first: each one stands for an installation of the App it was added for, so Tinfirm refuses another App ID while one remains. If the App is replaced while you add an installation, Tinfirm does not add it: pick the installation again from the new App's list.

When GitHub refuses the App, an installation's account shows **Check again**, with GitHub's answer under it. The conversations that act with it wait, and the triggers that act with it pause. This happens when the App's private key was deleted at GitHub before the new one was stored here, or when the server's clock is wrong. Put the cause right first: store the App's current key with **Replace the key**, or ask your operator to correct the clock. Then choose **Check again** on the account. Tinfirm asks GitHub for the installation, and once GitHub accepts it the account works again as it is, with its name and everything it is lent to; the conversations go on, and the triggers that paused are resumed by their author or an admin. While GitHub still refuses, the page shows GitHub's answer and nothing changes. Do not remove the account to repair it: that ends its lending too. Only an installation that was removed at GitHub does not come back: installing the App again makes a new installation, which you add as a new account.

A revoked run loses the App's token on its runner host at once, but the token itself stays valid at GitHub until its hour ends: Tinfirm keeps no run's token, and does not ask GitHub to revoke it.

A repository on another GitHub account, or one the installation does not include, cannot be worked on through it: the turn ends with a message that names the repository. Install the App there, and retry.

GitHub Enterprise Server works the same way, with the system's address `https://<your host>/api/v3`. That setup has not yet been tested against a real GitHub Enterprise Server.

Members who connect their own GitHub accounts keep doing so: their tokens are not shortened, but a running turn still loses its access when their account can no longer be used ([Revoked git access](#revoked-git-access)).

## Test a system

**Test**, behind the three dots, opens a panel with the last test, and reaches the system anew when you choose **Test** or **Test again**. It uses, in this order:

1. the account you pick under **With** (**The usual account** or one of the company's), offered when the system holds more than one;
2. your own working account on the system;
3. the company's only enabled, working account;
4. no account at all.

With an account, Tinfirm asks the system who the account is, and the panel reads, for example, *Reached with CI bot, as ci-bot.* GitHub does not answer that for a GitHub App installation, so Tinfirm asks which repositories the installation reaches, and names the account it is installed on. Without one, it makes a request that needs no account. A system that answers is reached; when it asks for an account and none works yet, the panel offers **Add an account**. An account you pick that is disabled or must be signed in again is not sent.

The result becomes the system's state and its last test, replacing the one before. Every member who sees the system can read when it was tested and how that ended; who ran the test and with which account, only Owners and Admins. A failed test stays at the top of the system's page with its reason and **Test again**.

| State | Set by |
|---|---|
| **Not tested yet** | Adding the system |
| **Reachable** | A test that passed |
| **Unreachable** | A test that failed |

A paused system shows **Paused** and cannot be tested. A Git server and a webhook have nothing to test. A feed's test reads the feed, with its token when it has one, and says how many items it lists ([Read a feed](feeds.md)).

## Add an account

An account of the company is a token or a sign-in on a system. A system can hold any number, each with its own name.

1. On the system's **Accounts** tab, choose **Add an account**.
2. **Name**: what it is for, as the system's page and the trigger editor name it. 1 to 100 characters, unique on the system, ignoring case.
3. **How**: **Token**, or **Sign in** where the system's sign-in app is set up. A Git server takes tokens only. Jira Cloud also takes **Service account** ([below](#add-a-jira-cloud-service-account)), and Linear **Application** ([below](#add-a-linear-application)). GitHub, once its GitHub App is set up, also takes **GitHub App** ([below](#set-up-the-github-app)).
4. With a token, paste it under **Token** and choose **Add**. Tinfirm checks it with the system and keeps it in the vault: nobody sees it again. With a sign-in, choose the sign-in button, sign in at the system as the user the account should be, and come back. The page says: *The account is connected. Lend it to a group or a service account.*

A new account is lent to nobody. Lend it next ([Lend an account](#lend-an-account)).

One user at a system is either a member's own account or the company's, never both. A token whose user is a member's own account is refused: *This … user is a member's own account. Use a user of the company's own, such as a machine user.* Two accounts of the company may share one user, such as two tokens of one machine user with different scopes.

### Add a Jira Cloud service account

An Atlassian service account is a user of the organization's own, with no email and no sign-in, made for integrations. Tinfirm acts as it with its OAuth 2.0 credential (the `client_credentials` grant): no Sign-in app, no browser, no refresh token. Tinfirm mints a new access token itself whenever the last one expires, every hour.

1. In Atlassian Administration, *Directory*, *Service accounts*, create the service account and give it access to Jira on the site, and the project permissions above.
2. On the service account, *Create credentials*, *OAuth 2.0*. Choose the scopes: `read:jira-work` and `read:jira-user` to read and poll, and `write:jira-work` to comment, transition, attach and link. Leave out `write:jira-work` for agents that only read. Copy the **Client ID** and **Client secret**: Atlassian shows the secret once.
3. On the system's **Accounts** tab, **Add an account**, **How**: **Service account**. Enter its name, the client ID and the secret, and choose **Add**.

Tinfirm mints a token, reads the site's cloud id from `https://<site>.atlassian.net/_edge/tenant_info`, and asks Jira who the token is through Atlassian's gateway, `https://api.atlassian.com/ex/jira/{cloudId}`. Anything refused there refuses the account, with the status and error code Atlassian answered. When Atlassian refuses the client later (its credential was revoked or expired), the account shows **Store new client credentials**: create new ones on the service account and store them with **New secret**.

Like any account, it is lent to nobody at first: lend it to a group or to a Tinfirm service account ([Lend an account](#lend-an-account)), whose triggers then act as the Atlassian service account.

### Add a Linear application

An OAuth application of Linear can act as itself, not as a person: its comments carry its name, it takes no seat, and people delegate issues to it. A trigger on **Assigned to the trigger's account** that acts with it fires on what they delegate.

1. In Linear, *Settings*, *Administration*, *API*, create an *OAuth application*, or take the one of the Sign-in app. Switch on *client credentials* for it. Copy the **Client ID** and the **Client secret**.
2. On the system's **Accounts** tab, **Add an account**, **How**: **Application**. Enter its name, the client ID and the secret, and choose **Add**.

Tinfirm mints an access token for it whenever the last one expires, every 30 days. When Linear refuses the client later, the account shows **Store new client credentials**, and **New secret** takes them. The application sees the public teams of the workspace; give it a private team in Linear.

## Keep an account working

Each account on the **Accounts** tab shows its state and whom it is lent to, those that need you first. Open one for the rest: who it **acts as** at the system and how it was connected, who connected it and when, when it was last used, whom it is lent to, and what you may do with it.

| State | Meaning | What to do |
|---|---|---|
| **Working** | The system accepts it | Nothing |
| **Sign in again**, **Store a new token**, **Store new client credentials**, **Check again** | The system refused it, or its sign-in expired and could not be refreshed | Open it: it asks for what it needs. For a GitHub App installation, see [Set up the GitHub App](#set-up-the-github-app) |
| **Not working** | It failed otherwise; the last error is shown with it | Read the error, then store a new token or sign in again |
| **Disabled** | You disabled it: nothing acts with it | **Enable** |

When an account lent to a group or a service account breaks, the conversations that act with it wait, and Owners and Admins get an inbox item.

The opened account offers:

- **New token**, **New secret** or **Sign in again** keeps its name, its id and what it is lent to, so the triggers and conversations that act with it go on. To rotate a token, create the new one at the system, store it here, then revoke the old one at the system.
- **Rename** keeps what it is lent to and its triggers.
- **Disable** stops every use of it, by groups and service accounts, at its next check, until you **Enable** it. Conversations that act with it wait for an admin and go on once you enable it. Triggers that act with it pause, and stay paused until their author or an admin resumes them. A turn running now with it loses its git access at once: its next fetch fails, and Tinfirm does not push its repositories on that system when it ends (see [Revoked git access](#revoked-git-access)).
- **Remove** ends its lending to groups, then to service accounts (their triggers that act with it pause until their authors name another account), then deletes the account and its token. A sign-in is revoked at the system where the system allows that. Conversations that act with it stop at their next use of it.

**Of its members**, under the company's accounts, counts the members who use an account of their own on the system, and how many of those need signing in again. Their accounts are theirs: you see whether they hold one and its state on [Members](members.md), never the login or the token.

The token of a company account is a managed company secret. **Settings**, **Secrets** lists it but cannot replace or delete it: change it on the system's page.

## Lend an account

You lend an account on the system's page: open the account and choose **Lend it**. Pick **To**, **A service account** or **A group**, which one, and what **It may** do, then choose **Lend it**. The account lists everyone it is lent to.

### To a group

| It may | Means |
|---|---|
| **Read-only** | No write tool is called with it, and its repositories are read-only in the workspace: nothing is pushed |
| **Read and write** | Write tools are called with it, as the agent and the person allow |

The group's members act with the account on the system in their own conversations, when they hold no account of their own there. Change what it may do on the group's row: each call reads it anew, so open conversations follow at their next call. The **×** on the row stops lending: a conversation that acts through it can no longer use the system and says so. An account is lent to a group once. Groups are made on [Members](members.md).

### To a service account

The triggers that act as the service account act with this account on the system, and the service account's budget pays.

A service account borrows at most one account on each system. Lending it another one replaces the one it borrows, and the panel says so first. Its triggers that acted with the old one name the new one at once, their open conversations take it at their next check, and their authors are told in their inbox, unless they lent it themselves. **Withdraw** (the **×** on the row) leaves the service account without an account on the system: its triggers that act with it pause until their authors name another account. [Service accounts](service-accounts.md) says more.

## Which account a conversation acts with

An agent holds no accounts. Each conversation binds one account per system, at the system's first use: its first call of one of the system's tools, or its first turn with one of the system's repositories.

In a person's own conversation:

1. **Their own account**, when it works.
2. Else, when they hold **no account of their own** there, a working, enabled account lent to one of their groups. One such grant binds at once, and the thread says so, for example *GitHub: via Analysts, read-only*. With several, the person picks one; read and write grants are offered before read-only ones, then the oldest first.
3. Else the conversation shows *Connect GitHub to continue*, and the call waits until the person connects their own account.

A person's own account that stopped working is never passed over silently: they choose between signing in again and the grant. The binding is kept for the conversation's life and checked at every use. It never switches: connecting an account later changes new conversations only.

A trigger's conversation acts with what the trigger names for each system: its author's own account, or a service account and the account lent to it ([Write a trigger](../user-guide/triggers.md)). An MCP server that needs no account binds no account at all ([MCP servers](mcp-servers.md#a-server-that-needs-no-account)).

When a binding waits on an account of the company, the conversation shows *GitHub waits for an admin*, and Owners and Admins are told in their inbox.

## Repositories

On a GitHub, GitLab, Bitbucket or Git system, the **Repositories** tab lists what agents may clone into their workspace. **Add a repository** asks for:

- **URL**: the repository's https address, at most 500 characters, without a password, a query or a fragment. On GitHub, `https://<host>/owner/repo` on the system's host (`github.com` for `api.github.com`); on GitLab, `https://<host>/group/project`; on Bitbucket Cloud, `https://bitbucket.org/workspace/repository`; on Bitbucket Data Center, the clone address `https://<host>/scm/project/repository.git`; on Git, any https address the token can clone.
- **Default branch**: empty takes the host's default.

The repository's name is its path, for example `acme/shop`. Removing it (the **×** on its row) means agents no longer get it in new workspaces; the repository itself stays where it is.

An agent gets a repository on its definition ([Make and share an agent](../user-guide/agents.md)). A run clones and pushes with the account its conversation acts with, so a read-only grant never pushes. The runner host uses the account's token for git and never passes it into the sandbox. After a turn that pushed to GitHub, GitLab or Bitbucket, Tinfirm opens the pull or merge request itself, as the agent's settings say.

## Tools

The **Tools** tab lists the system's tools, those that read and those that write. Open one to read what it does and its name in a run: the handle, then the tool. Jira's, Linear's, GitHub's, GitLab's, Bitbucket's and Slack's are Tinfirm's own and fixed:

| Tool | Kinds | Effect | What it does |
|---|---|---|---|
| `get` | Jira, Linear, GitHub, GitLab, Bitbucket | Reads | Reads one issue, pull request or merge request by its key, with its newest comments |
| `search` | Jira, Linear, GitHub, GitLab, Bitbucket | Reads | Searches with JQL, GitHub's issue search syntax, GitLab's search terms, on Linear words with `team:`, `status:`, `label:`, `project:`, `assignee:` and `is:open` or `is:closed`, or on Bitbucket the repository with words, such as `repo:acme/shop login is:open`; at most 50 results |
| `comment` | Jira, Linear, GitHub, GitLab, Bitbucket | Writes | Adds a comment, written in Markdown, which starts with the agent's name |
| `transition` | Jira, Linear | Writes | Moves an issue through a transition its status offers; on Linear, to any status of its team |
| `label` | Linear, GitHub, GitLab | Writes | Adds or removes labels; GitHub and GitLab create a label that does not exist yet, Linear takes only those its teams have |
| `close` | GitHub, GitLab, Bitbucket | Writes | Closes an issue, pull request or merge request; on Bitbucket, declines the pull request |
| `open_change_request` | GitHub, GitLab, Bitbucket | Writes | Opens the pull or merge request of a conversation's branch. The agent never calls it: Tinfirm does after a turn that pushed, as its mode on the agent says |
| `history` | Slack | Reads | Reads a channel's or a thread's messages, with the conversation's own Slack account |

A tool that writes is refused with an account lent read-only, whatever the agent allows. An MCP server's tools are its own catalogue, which you confirm one by one ([MCP servers](mcp-servers.md#confirm-what-each-tool-does)).

## How Tinfirm reads a tracker

Tinfirm reads Jira, Linear, GitHub, GitLab and Bitbucket for the triggers that watch them. Each read uses one account: a member's own account for their triggers, or one of the company's, whose one read serves the triggers of every service account that borrows it. A read sees only what its account sees.

- **Setup**, **Checked for changes**, shows how often, and changes it.
- **Setup**, **Triggers**, opens the triggers that watch the system. **How it is read** lists each read there, with the account it uses, its state (**Read**, **Idle: no active trigger**, **Waiting**), **Last read**, the requests left of the system's rate limit, and its last error.

When less than a tenth of the system's rate limit is left, Tinfirm reads it half as often. When the system refuses the account, the account shows **Sign in again** or **Store a new token**, and the read waits until it works again. When the system answers that one project, team or repository is forbidden or not found, only the triggers that watch it wait; the others are read. On a rate limit, Tinfirm backs off until the limit resets, at most an hour. When the system cannot be reached, it backs off up to 30 minutes, and after an hour of failures its triggers wait. Changes are not lost while a read waits: they are read later. A system takes at most 100 live triggers.

## Revoked git access

When the account a running turn cloned a repository with can no longer be used, Tinfirm tells the turn's runner host to drop that repository's git token at once. This happens when:

- an account of the company is disabled, removed, or needs a new token or sign-in;
- its lending is withdrawn, or the person leaves the group it is lent to;
- a member's own account is disconnected or needs signing in again;
- an account's holder is suspended or leaves;
- the system is paused or removed;
- a trigger's service account borrows another account on the system.

The agent's next fetch from that repository fails, and Tinfirm does not push it when the turn ends. A turn with unpushed commits there ends failed; its run page shows **Git access revoked** on the repository with the reason, and the commits stay only on the runner host, if its operator keeps failed workspaces. The turn's other repositories go on as usual. Under the reason, the run page says whether the runner host has heard: "The runner host dropped the token." once the host confirms it, that it was sent and not confirmed yet, that the host is told when it reconnects, or that the host is too old to drop a token. The audit log records each revocation as `run.git_revoked`, and the host's confirmation as `run.git_revoke_confirmed`.

What a revocation does not stop:

- a fetch or push already under way;
- what the agent's sandbox has already cloned or read;
- the token itself at the code host. Tinfirm cannot rotate a member's personal access token: when it may have been copied, rotate it at the code host. A GitHub App's token stays valid at GitHub until its hour ends.

When the runner host is not connected, it is told when it reconnects, before it can push the turn's work, and the run page says so until then. This holds also for a turn that ended, or was lost, while the host was away: a host that comes back with such a turn is told before it is told to cancel it.

A runner host of an older release cannot drop a token. Its turns keep their access until they end, the conversation says so, and the run page says that the host cannot drop a token. Ask your operator to upgrade the runner hosts.

## The three switches

Three switches stop an account's use, each at a different reach. None is undone by time.

| Switch | Where | What stops |
|---|---|---|
| **Disable** an account | The opened account, on the system's **Accounts** tab | Every use of that account, by groups and service accounts |
| **Suspend** a service account | The service account's page | What acts through that service account or on its budget. Groups that borrow the same accounts go on |
| **Pause** a system | The three dots on the system's page | Every account on the system, its tools, its triggers |

Paused systems and suspended service accounts are listed on [Kill switches](kill-switches.md).

## Pause, resume and remove a system

**Pause** asks first: *Its accounts act for nothing, no agent gets its tools and its triggers wait, until someone resumes it.* **Why** is required, and is shown on the page and on **Kill switches** with your name. Turns that need the system wait. Tick **Also stop the turns running now that use it** to stop those too.

While it is paused, adding accounts, testing and reading tools wait. A webhook system answers deliveries but stores and fires nothing. A feed is not read, and what it listed meanwhile never fires.

**Resume**, on the page, makes its accounts work again, and waiting turns go on. **Resume its … triggers too**, ticked at first, resumes the triggers the pause paused. Nothing that happened during the pause fires. A trigger you leave out stays paused until its author or an admin resumes it.

**Remove** cannot be undone. Tinfirm lists what stops at once and asks:

- every account on the system is disconnected: members' own, and the company's with what they are lent to;
- agents lose its repositories and tools;
- the sign-in app's client secret is deleted;
- the triggers that watch it are deleted, and their conversations end. These are the triggers that start from the system: on its issues, its channels or its deliveries.

Other triggers that only act with an account on the system are not deleted: they pause, shown as **A system it used was removed**, and their author checks their accounts, then resumes them ([When a trigger pauses or waits by itself](../user-guide/triggers.md#when-a-trigger-pauses-or-waits-by-itself)). Conversations that used it stay, readable in the app. Grants made through the sign-in app are not revoked at the provider: revoke them there.

## Systems on your own network

Tinfirm reaches systems only over https, follows no redirects, and refuses loopback, link-local, private and other non-public addresses, such as the documentation and benchmarking ranges. A Jira Data Center, GitLab or Bitbucket Data Center on your company network therefore needs your operator. They can either let company systems reach private addresses, or name the system's host as an internal host, which may then use private addresses and http. If the system's certificate comes from your own certificate authority, the operator adds that authority to the Tinfirm server's trust store. [Server configuration](../reference/configuration.md) lists the settings.

Tinfirm calls a system from the Tinfirm server, never from a runner host. When the server's outbound traffic is limited, the operator allows each system and each sign-in host.

## Troubleshooting

| What you see | Cause | What to do |
|---|---|---|
| *baseUrl is not usable: it must be https* | An http address, which your operator does not allow | Use https, or ask your operator ([Systems on your own network](#systems-on-your-own-network)) |
| *baseUrl is not usable: the host … resolves to a private address* | The system is on a private network | Ask your operator to allow it |
| *A Jira Cloud base URL is the site* | A path after the site | Enter the site only, such as `https://acme.atlassian.net` |
| *The credential is of the Linear workspace …* | The API key or the application belongs to another workspace than the system's | An account of the workspace the system names |
| *… it is an access token of a repository, a project or a workspace* | Bitbucket Cloud took the token, or refused a wrong one, but it is no account's | An API token of the Atlassian account |
| *Bitbucket did not take the token: it answered as to nobody signed in* | The HTTP access token is wrong, expired or revoked | A new token |
| *… answered 401 when asked whose the token is* | The token is wrong, expired or revoked. On Jira Cloud, the email or the colon is missing | A new token; on Jira Cloud `email:api-token` |
| *The host … is unknown*, *… could not be reached*, *The TLS connection to … failed* | DNS, the network, or the certificate | Ask your operator |
| Back from a sign-in: *The system did not hand over the account* | The callback URL is not registered exactly, or the client ID or secret is wrong | Check the app at the provider and under **Setup**, **Sign-in app** |
| Back from a sign-in: *The sign-in did not include this Jira site* | The Atlassian grant left out the system's site | Sign in again and choose that site |
| Back from a sign-in: *Another credential of the system took this name in the meantime, so nothing was added* | Someone added an account of the same name while you signed in | Add it again under another name |
| There is no **Add an account** | The system is paused | **Resume** it |
| A conversation waits with *… waits for an admin* | The lent account is disabled, refused or needs a sign-in, or its service account is suspended | Fix it from the inbox item, or resume the service account |
| A write is refused although the agent allows it | The conversation acts through an account lent read-only | Lend it read and write, or the person connects their own account |
