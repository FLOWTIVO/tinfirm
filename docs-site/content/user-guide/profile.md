# Your profile, sign-in and tokens

Your **Profile** belongs to you rather than to a company: your sign-in, the companies you are a member of, the access tokens you made, and the apps you allowed to act as you. This page is for every member: how to read it, change your password, manage your tokens and disconnect an app.

## Open your profile

Choose your name at the foot of the menu (on a phone, at the top of **More**), then the tab **Profile**.

At the top stand your name and email, as your sign-in gives them, and the badge **Instance admin** if you manage the installation itself: [Roles](../admin-guide/roles.md#instance-admins) explains what that means. Below them:

| Line | What it is |
|---|---|
| **Companies** | The companies you are a member of. Open it for your role in each |
| **Password** | How you sign in: with a password of Tinfirm's, or with single sign-on |
| **Access tokens** | The tokens that act as you from a script or an app, and whether one ends soon |
| **Connected apps** | The apps you allowed to act as you |
| **Theme** | **Light**, **Dark**, or the **Device**'s own, for this browser alone |
| **Your user ID** | Your id on this Tinfirm instance, which an operator may ask for, with a button to copy it |
| **Log out** | Ends your session in this browser |

Tinfirm's version stands at the end. On a computer, your tokens and connected apps are beside these lines. On a phone, **Access tokens** and **Connected apps** each open a page of their own.

## Your companies

**Companies** lists every company you are a member of, with your role in each: **Owner**, **Admin**, **Member** or **Viewer**. Choose one to open its inbox.

Each company has its own inbox, conversations, accounts and budget. To move between them, use the company's name at the top of the menu (on a phone, at the end of **More**): it lists **Your companies** with your role in each, and opens the same place in the one you choose. A role belongs to one company: you can be an Owner in one and a Member in another. [Roles](../admin-guide/roles.md) says what each role may do.

## Change your password

If **Password** says **You sign in with it**:

1. Choose **Password** and enter your **Current password**.
2. Enter a **New password** of at least 12 characters, different from the current one. A passphrase works well.
3. Repeat it under **The new one again**, and choose **Change it**.

Your other sessions, in other browsers and on other devices, are signed out; this one stays signed in. Your access tokens and connected apps stop: create the tokens again, and connect the apps again. The change is recorded in the instance's audit log.

With single sign-on, you have no Tinfirm password, and the line says so. Change your password with your identity provider. If you forgot a Tinfirm password, ask an instance admin to set a new one.

A session ends after 8 hours without activity, and after 7 days in any case, unless the operator set other times. Sign in again then.

## Access tokens

An access token lets a script, a CI job or an AI client without a browser reach a company's MCP endpoint as you. It works on that endpoint only: the rest of Tinfirm still needs you signed in. A token is yours, not a company's: it works in the companies you choose for it, with your role there, and never beyond what you let it do.

### Create a token

1. At **Access tokens**, choose **New token**.
2. Give it a **Name** you will recognise later, up to 100 characters, such as *Laptop scripts*.
3. Under **It may**, choose what it may do:

    | It may | What that is |
    |---|---|
    | **Read** | Read your conversations, decisions and inbox, and the agents you may use |
    | **Write** | Also start conversations, send messages, cancel, retry and end, and draft agents and triggers that you apply in Tinfirm. Never decide |
    | **Decide** | Also answer, approve or deny your own decisions. Only for a person at the keyboard |

    Choose the lowest the work needs: **Read** for anything that runs unattended.

4. If you are a member of several companies, choose where it works under **In**: **Every company of mine**, those you join later included, or **Only some**, which you tick. Leaving one of those revokes the token. With one company there is nothing to choose: the token works in that company only, not in one you join later, and leaving the company revokes it.
5. Under **Ends after**, choose **7 days**, **30 days** or **90 days**. The day it ends stands below. You can renew it before then.
6. Enter **Your password** and choose **Create**. If you sign in through your organisation's identity provider and did so more than 10 minutes ago, choose **Sign in again** first; after the sign-in you are back on your **Profile** and create the token from there.

The token is shown once. Copy it, then choose **I have copied it**: Tinfirm keeps only a hash. If you lose it, revoke it and create another. Send it as `Authorization: Bearer` to the company's MCP endpoint, and keep it in an environment variable, never in a file you commit. [Without a browser: an access token](ai-clients.md#without-a-browser-an-access-token) shows how to give it to Claude Code.

Conversations you start with a token are personal: agents act with your own accounts and are paid from your budget. Beside the new token stand the Owners of each company it works in, who can read such conversations in full; each read is recorded and shown to you.

### Your tokens

The list shows each token's name, when it ends, what it may do and when it was last used. One that ends soon is marked, and an expired one says so and no longer works. Choose a token to see the companies it works in and when you created it, and to:

- **Renew** it: it then works for 90 days from now, and stays the same token, so nothing that uses it changes. An expired token cannot be renewed; create a new one.
- **Revoke** it, after **Revoke {name}?** Scripts and clients that use it stop working at once. You cannot undo this.

Creating, renewing and revoking a token are recorded in the instance's audit log, never the token itself.

## Connected apps

**Connected apps** lists the AI clients you allowed to act as you, such as Claude Code, one line for each app and company:

- the app's name, and the domain it is published under;
- what it does: reads, reads and writes, or also decides;
- the company it acts in, when you are in several, since when, and when it was last used.

The Outlook add-in is listed here too, as **Tinfirm for Outlook**.

To stop one, choose **Disconnect** and confirm **Disconnect {app} from {company}?** It stops working there at once. To use it again, connect it again from the app. Removing a server from the client itself does not disconnect it in Tinfirm: disconnect it here, especially for a computer you lost.

An app stops working in a company when you leave it, are suspended there, or your Tinfirm account is deactivated. [Work with Tinfirm from your AI client](ai-clients.md) explains how to connect a client and choose its level.

### Gmail

Once you linked a Google account for the Gmail add-on, **Mail**, below the apps, lists each linked account, one per company: the Google address, the company, when it was last used and since when it is linked. **Disconnect** asks **Disconnect {address}?**; Gmail then stops acting as you in that company at once and asks you to sign in again there. [Ask an agent from Gmail](gmail.md) explains the add-on.

## When you leave a company

When you leave a company, are suspended there, or your Tinfirm account is deactivated, your connected apps stop working in that company; in your other companies they go on. When you leave, your accounts on the company's systems go with your membership, and your open conversations there end.
