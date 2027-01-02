# Company runner hosts

This page is for a company's Owners and Admins. Agents' turns run on runner hosts, machines with Docker that run each turn in a sandbox of its own, never on the Tinfirm server. Under **Systems**, **Runner hosts**, you add the company's hosts, watch how they stand, and set how many turns each runs at a time. Without a company host, no turn paid by a budget runs.

Installing the host on its machine, its sandboxes and its upgrades are in the Operator guide: [Install and run runner hosts](../operator-guide/runner-hosts.md).

## Company hosts and personal hosts

| | Company host | Personal host |
|---|---|---|
| Who adds it | An Owner or Admin, here | Any member, for themselves, under their name, **You**, **Accounts** |
| What it runs | Any member's turns that a budget pays for, and triggers' turns paid by a budget | Only its owner's turns: those their own subscription on it pays for, and those their budget pays for when every account of the conversation is their own |
| Credentials on the machine | None: the turns reach their models through Tinfirm's model relay | Its owner's Claude or ChatGPT subscription, which never leaves the machine |
| Who sees it | Owners and Admins | Only its owner, Owners and Admins included |

This page lists the company's hosts only. Your own are on your page **You**, under **Accounts** ([Your runner hosts](../user-guide/accounts.md#your-runner-hosts)).

## Add a company runner host

1. Choose **Add a runner host** and give it a **Name**: letters, digits, dots, dashes and underscores, starting with a letter or digit, at most 100 characters, and not taken by another host of the company.
2. Choose **Next**. **Set up** and the name shows the commands to run on the machine, one step at a time, with the host's token in the first one.
3. Copy them now, one by one or with **Copy all**. **This is the only time Tinfirm shows the token**: the server keeps only its hash. If you lose it, remove the host and add it again.

4. Hand the commands to whoever runs the machine. They log the host in, build its images, check it and start it:

    ```sh
    tinfirm-runner-host login --server https://tinfirm.example.com --token tfr_…
    tinfirm-runner-host images build
    tinfirm-runner-host doctor
    tinfirm-runner-host run
    ```

On Docker Desktop, or another engine in a VM, `doctor` and `run` need `--open-network`: the sandboxes' egress proxy needs Docker Engine on Linux ([The egress proxy](../operator-guide/runner-hosts.md#the-egress-proxy)).

The host shows **Online** once it connects. Adding and removing hosts is recorded in the audit log.

## Read a host's page

The list shows the hosts that need you first, then **Online** and **Offline**, each with the runs at work. It updates every 10 seconds. A host opens beside the list on a wide screen, and as a page of its own on a phone:

| What | Meaning |
|---|---|
| **Online** | Connected now |
| **Offline**, since a time | Not connected; its turns wait or go to another host |
| **Offline**, not connected yet | Added, but never logged in and started |
| **Stopping** | Finishing its turns before it restarts, usually for an upgrade. It takes no new one |
| **Takes no runs** | Connected, and it reports a problem, such as a VM driver that can make no VM. The page says what it is and since when |
| **… of … runs at work now** | The turns running now, of those it takes at a time |
| **Runs at a time** | How many it may run at once ([below](#runs-at-a-time)) |
| **Ready sandboxes** | On a host that can keep them (Pro and Enterprise): sandboxes that wait, so that a run starts at once, with the times of the week they are kept |
| **Isolation**: **Reports machine**, **vm-jail** or **container** | The level of isolation the host reports. Unfold it for what an escape from a sandbox reaches on a host of that kind. See [Isolation levels](#isolation-levels) |
| **with gVisor** | A container host whose sandboxes run under gVisor. Its turns are placed as on any container host |
| **stated by the operator** | The level rests on what the host's operator configured, not on what the host can see |
| **Hardened**, **Not hardened**, **No machine of its own** | Whether the machine that runs the host's VMs is hardened. **No machine of its own**: a VM per run at a provider, whose hypervisor is the boundary |
| **Machine** | Its name, platform and version, such as `build-01`, Linux, `1.1.0` |

The version is the runner host's release, shown for support: any release that speaks runner protocol 2 takes turns ([Runner host reference](../reference/runner-host.md#compatibility)). When no host takes turns, because none is online without a problem and not stopping, the list warns **No host takes runs now**.

## Isolation levels

A host reports how well its sandboxes keep an agent's code away from the credentials. Tinfirm shows the report as it is and checks none of it: a company host is trusted with its own report, and a personal host runs only its owner's work.

| Level | The wall between an agent's code and the credentials | What an escape reaches |
|---|---|---|
| **machine** | Another machine: the credentials are not on the machine that runs the VM | No credential. Through the VM's monitor, no other run either; through the kernel's hypervisor, the other runs on that machine |
| **vm-jail** | A jail around each VM, on the machine that holds the credentials | Through the VM's monitor, no credential and no other run; through the kernel's hypervisor, every credential |
| **container** | The container and the kernel | Every credential and the other runs, after one kernel flaw |

On every level, a flaw in the runner host's code that reads what a sandbox sends reaches the runner host's credentials. A change of a host's level or hardening is recorded in the audit log.

A Kata Containers host reports **container**, as a host with Docker does. A host with a VM driver of the operator's own reports **container** unless its operator states another level. A host that has not connected since the server's upgrade shows no isolation, and its turns are placed as on a container host.

**Where turns run.** The company's hosts set the level: an agent's turns go to the strongest level among the company's hosts that may run them. A member's own host takes their turns too when it reports that level or a stronger one, and comes first while it is free; a member's own host that reports a weaker level takes none of them. No turn waits for a member's own host: while it is busy or offline, the company's hosts take the turn. Only a turn that no company host may run, such as one paid by a member's own subscription, goes by the level of the member's own hosts. Among the free hosts, a stronger one comes first, then a hardened one. When every company host of the level is busy or offline, the turn waits for one: it never goes to a weaker host by itself. A conversation whose session is on a weaker host stays there while that host can take its turns, and says so. Whoever edits an agent can choose a level for it among those the company's hosts report; its turns then run on the company's hosts of that level, and on a member's own host that reports it or a stronger one.

## Runs at a time

**Runs at a time** on the host's page sets how many turns the host runs at once: 1 to 16, more on a machine that allows more, or **Its limit**. The machine's owner sets a ceiling on the host, and the host uses the lower of the two: Tinfirm can run fewer, never more.

The change saves at once and applies without a restart. While the host has not confirmed it, the page says **Waiting for** the host **to apply the change**, or, while it is offline, that it **applies the change when it connects**. Fewer runs at a time never stops a running turn: the host takes no new one until fewer run.

## Remove a host

Choose :lucide-trash-2: on the host's page, then **Remove**. Its token stops working at once, and it takes no more turns: on the machine, `run` stops, and a service that runs it ends as failed and stays so until someone logs the host in again ([A host that the server rejects](../operator-guide/runner-hosts.md#a-host-that-the-server-rejects)). A host cannot be removed while turns are queued for it or running on it: cancel or let them end first. You can add the machine again later, with a new token.

Removing the last host of a level of isolation changes where turns run: agents set to **Automatic** go to the strongest level that is left, and an agent whose level is chosen keeps it, has its new conversations refused and its turns waiting until a host reports that level again. The audit log records the host's level and whether it was the last of it.

## Why a turn waits for a host

A turn paid by a budget goes to a company host that is online, not stopping, new enough, has a free slot and, when the agent has skills, delivers them. When the conversation's previous host has a free slot, it gets the next turn, so that the agent resumes its session there; otherwise the host with the most free slots does. When no host can take it, the turn waits, and the conversation says why. For Owners and Admins, the reason links to the page of the host concerned.

| Waits with | What it means | What to do |
|---|---|---|
| **No runner host** | No connected host can run the agent's runtime, or none is new enough for a budget | Start or upgrade a company host |
| **Host offline** | The only host that may run it is offline; for a subscription, its owner's personal host is | Start the host again |
| **Host busy** | Every slot of the hosts that may run it is in use | Wait, raise **Runs at a time** up to the ceiling, or add a host |
| **Host restarting** | The host finishes its turns before it restarts | Wait: it takes turns again after the restart |
| **No host may run it** | Only personal hosts are connected, and they run their owners' work only | Start a company host |
| **No host of its level** | The agent's level of isolation is chosen, and no runner host that may run it reports that level | Add or upgrade a host that reports it, or choose another level for the agent |
| **No host for its skills** | The agent has [skills](../user-guide/skills.md), and none of the connected hosts that may run it delivers skills. A host delivers them when it runs with Docker and speaks runner protocol 2, as the current runner host does; it says so when it connects. | Upgrade the runner host, or start one that delivers skills. The turn never runs without its skills. |
| **Subscription busy** | The subscription that pays already runs as many turns as its owner allows | Wait |

A host can also refuse a turn it was sent, for example while its images are missing; the turn then waits a few seconds and is sent again.
