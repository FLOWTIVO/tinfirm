# The Instance admin pages

This page is for the instance admins of a Tinfirm installation: the people who manage its users, see its companies, read the instance's own audit log, and enter its licence key. It says who is an instance admin, how the first one comes about, and what each page of **Instance** does.

An instance admin sees **Instance** in the menu, under **Tinfirm**, with the tabs **Users**, **Companies**, **Audit log**, **Errors** and **Licence**. On a phone, **Instance** is a list of these pages, each with a line of how it stands, and the arrow on a page leads back to it. In the company switcher, **All companies** opens **Companies**.

## Who is an instance admin

Instance admin is a flag on a user, separate from any role in a company. It lets the user manage the instance's users, see every company, and enter the licence key. It gives them no role in a company: in a company they are a member of, they act by their role there, like anyone else.

### The first instance admin

On its first start, while the database holds no user at all, the server creates one local user who is an instance admin, from two settings:

| Variable | Helm |
|---|---|
| `TINFIRM_BOOTSTRAP_ADMIN_EMAIL` | `bootstrap.secretKeys.adminEmail` in the Secret `bootstrap.existingSecret` |
| `TINFIRM_BOOTSTRAP_ADMIN_PASSWORD` | `bootstrap.secretKeys.adminPassword` in the same Secret |

Both must be set, or the server creates no one. It does this once: when a user exists, the values are ignored, and changing them later changes no user. Sign in with them, then change the password on your **Profile**. A declared company that names no `owner` takes the bootstrap admin's email as its Owner, at every start while it has none, a company declared later included: keep the Secret, or name every company's `owner`. [Try Tinfirm with Docker Compose](quick-start.md#2-sign-in) shows the first sign-in.

A user who signs in through an identity provider is never made an instance admin by it. An instance admin makes others so on **Users**.

## Users

**Users** lists everyone with an account on the instance: their name, how they sign in (**Password**, kept by Tinfirm, **Single sign-on**, **SAML**, or **SCIM** for one it created who has not signed in yet), when they last did, and **Admin** or **Deactivated** where it holds. **Find a person** searches names and emails.

Choose a person for the rest: their email, since when they have the account, whether they are an **Instance admin**, and what you can do.

### Create a local user

1. Choose **New user**.
2. Enter their **Email**, **Name** (up to 100 characters) and a **First password** of at least 12 characters. Turn on **Instance admin** if they should be one.
3. Choose **Create**, and give them the password securely. They can change it on their **Profile**.

The email must not belong to another user. People who sign in with single sign-on are not created here: they are created on their first sign-in through their company's identity provider.

A new user belongs to no company. A company's Owners and Admins add them on its **Members** page, by their email: [Members and groups](../admin-guide/members.md).

### Set a password

For someone who signs in with a password, their panel offers **Set a password**. Enter it twice and choose **Set it**. It works at once: they are signed out everywhere, and their access tokens and connected apps stop. Someone who signs in with single sign-on has no password in Tinfirm.

### Make someone an instance admin

Choose the person and turn **Instance admin** on or off. The instance always keeps an active instance admin: the last one cannot be demoted or deactivated (**This is the last active instance admin. Make another user an instance admin first.**).

### Deactivate and activate

**Deactivate**, in the person's panel, ends their sessions at once, and they can't sign in, locally or through single sign-on, until you activate them again. You can't deactivate yourself.

Their memberships stay, but in every company they belong to they are suspended: nothing acts as them, with their accounts or on their budget, and their running turns are cancelled ([Kill switches](../admin-guide/kill-switches.md#suspend-a-member-or-a-service-account)). Those turns do not push what their agent committed with the user's accounts: their git access is revoked before the cancel, and each run page says why on the repository. A company's Owners and Admins cannot lift that suspension; the page tells them that the user was deactivated.

**Activate** lets them sign in again, and lifts those suspensions, and only those. A deactivated user holds no seat; activating them takes their seats back, and is refused when every seat of the licence is taken.

Tinfirm has no way to delete a user.

## Companies

Companies are declared in the deployment's configuration, never created in the app: `companies` in the Helm values, or `TINFIRM_COMPANIES_<KEY>_NAME` and its siblings in Docker Compose. At every start, the server creates each declared company that does not exist yet. Removing a declaration deletes no company. [Declare companies and how their people sign in](sign-in.md) gives the details.

**Companies** lists every company on the instance, with the key the deployment declares it by, or **No key** for a company older than that, your role in it, or **You are not in it**, and when it was created. Choose one to open it.

!!! note "Enterprise"

    Several companies in one instance need an Enterprise licence. Without it, the page says so. A declared company beyond the ones the licence allows is not created: the server logs a warning, and creates it once a key that holds it is entered. A company that exists keeps working whatever the licence.

### Open a company you are not a member of

Choose its name. You get an Admin's view of the company, with one addition: you may appoint an Owner, for a company that has no Owner left to reach. You cannot:

- read people's personal conversations;
- demote, suspend or remove an Owner;
- change retention, set legal holds or erase content, which are the Owner's.

Every request you make there is recorded in the company's audit log as `admin.company.accessed`, with what it needed, and its Owners and Admins can see it. Prefer having the company's own Owner act, and open a company only when they cannot.

## Instance audit log

**Audit log** shows the events outside any company, by day, newest first, each as one line that says who did what: sign-ins and sign-outs, users created and changed, passwords set, licence keys applied, error reporting, and the vault's keys. Choose one for everything that is stored of it. Each event is chained to the one before it, as a company's are: [The audit log](../admin-guide/audit-log.md#the-hash-chain).

!!! note "Pro and Enterprise"

    Every event is recorded and chained in every edition. Community shows the last 90 days; **Check the log** needs a Pro or Enterprise licence.

**Check the log** recomputes every hash of the instance's chain and says whether anything was altered, with the first event that does not match.

## Errors

**Errors** lists the errors of this installation's server and web app, scrubbed when they happened: what you see there is what would be sent, and nothing more. [Error reports](error-reports.md) explains the page and whether reports leave the instance.

## Licence

**Licence** is where you enter the instance's licence key, see the edition and the seats, and hold a renewal for later. One key covers every company. [Enter and renew a licence key](licence.md) gives the steps.
