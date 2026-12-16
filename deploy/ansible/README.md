# Ansible: Tinfirm runner hosts, control hosts and sandbox nodes

Three playbooks:

| Playbook | Role | What it makes |
|---|---|---|
| `runner-host.yml` | `tinfirm_runner_host` | A runner host whose sandboxes are Kata Containers microVMs of its own Docker (this page, up to [Sandbox nodes and their control host](#sandbox-nodes-and-their-control-host)) |
| `control-host.yml` | `tinfirm_runner_host`, with `tinfirm_runner_host_executor: vm` | A control host: the runner host with `run --executor vm --vm-driver node`, which holds the credentials and runs no agent code ([ADR-0112](../../docs/adr/0112-no-credential-on-a-sandbox-machine.md)) |
| `sandbox-node.yml` | `tinfirm_sandbox_node` | A sandbox node: the node agent, Firecracker, the guest kernel, the VM image and the node's own firewall. It holds no credential |

The last two are not ready for production. The roles ran on machines once (2026-11-20, Ubuntu
24.04), with ten conversations with real runtimes through the node; a node's hardening has not
run on a machine yet. Tinfirm publishes no VM image: you build it
([below](#the-vm-image)).

## Runner hosts with Kata Containers

The playbook `runner-host.yml` and the role `tinfirm_runner_host` turn a Linux VM with nested
virtualisation into a Tinfirm runner host whose sandboxes are Kata Containers microVMs, with
the agent's own Docker inside ([ADR-0025](../../docs/adr/0025-kata-sandbox-runtime.md)). Each
VM runs several sandboxes; more VMs add capacity.

The role:

1. checks the target: Ubuntu, Debian or the RHEL family on x86_64 or aarch64, and `/dev/kvm`
   (nested virtualisation). Without KVM it stops: Kata needs it;
2. installs Docker Engine from Docker's repository (or a mirror of it), with its signing key
   checked by fingerprint (`tinfirm_runner_host_docker_key_fingerprint`);
3. installs the Kata Containers static release (pinned, checked against its SHA-256, Go
   runtime, Cloud Hypervisor), writes
   `/etc/kata-containers/configuration.toml` from Cloud Hypervisor's configuration, runs
   `kata-runtime check`, and registers the runtime `kata` in `/etc/docker/daemon.json`;
4. creates the runner host's user (uid 1990, not the sandbox's 1000), installs the
   `tinfirm-runner-host` binary (a release archive only against its line of the release's
   `SHA256SUMS`, trusted once `SHA256SUMS.sig` verifies against the public key the role ships),
   and logs in to the server with the host token. With the sandbox bridge it then asks the
   installed binary (`doctor`) whether this machine can confine what the host reads from
   sandboxes, and stops with the reason where it cannot: `run` would refuse to start there, and
   the unit would only be started again and again;
5. builds the runner images with `images build` and the build arguments of your mirrors;
6. makes the egress proxy's internal Docker network `tinfirm-sandbox-egress` as `run` makes it
   (internal, no traffic between its containers, its bridge named `tinfirm-sbx0`), and loads the
   sandbox firewall: a table of nftables that drops what the sandboxes send to this VM, but TCP to
   the runner host's own ports ([ADR-0119](../../docs/adr/0119-the-egress-proxy-is-the-default.md);
   "Things to know" below);
7. installs the systemd unit `tinfirm-runner-host` with
   `run --sandbox-runtime kata --sandbox-docker --egress-proxy --sandbox-bridge
   --sandbox-bridge-ports 29400-29463` (the egress proxy is `run`'s default since ADR-0119; the unit
   names it for a runner host of an earlier release, whose default was an open network) and the
   `--sandbox-env` mirror settings, sandboxed by systemd (`NoNewPrivileges`,
   `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, writable only its own directories),
   and starts it when it does not run
   ([What the play does to the service](#what-the-play-does-to-the-service)). A stop's signal goes
   to `run` alone (`KillMode=mixed`), which cancels its runs
   and pushes their work; sent to every process of the unit, it would also end the git commands
   and the readers that `run` needs for that. systemd starts `run` again after a drain, a crash
   and a failure (`Restart=always`), but not after the server rejected the host's token or gave
   the host to another process (`RestartPreventExitStatus=75 77`): the service is then failed
   ([A runner host that the server rejects](#a-runner-host-that-the-server-rejects)).

A company runner host receives the git token and the prompt of every conversation it runs:
treat it as a tier-0 asset beside the server (threat model 5.13). The role's defaults are
the hardened ones; each can be turned off, and the [security review of
2026-10-27](../../docs/reviews/2026-10-27-security-review.md) (L27, D7) says why they are
on.

It adds no credentials, and a company runner host needs none. Register the host on the
company's **Runner hosts** page (**Register a runner host**), which makes it a company host:
it runs any conversation paid by a budget and holds no credentials of its own. Each run gets
its model access from the server: the address of the server's model relay and a one-run
token, which the host's model proxy keeps out of the sandbox, while the provider keys stay in
the company's LiteLLM ([docs/operations/litellm.md](../../docs/operations/litellm.md)). A
member's own subscriptions belong on a personal runner host, not on a host this role
installs.

### Requirements

| Where | What |
|---|---|
| Control node | ansible-core 2.15 or newer (the role uses only `ansible.builtin`). For a target with Ubuntu 26.04, ansible-core 2.20 or newer: its Python is 3.14, which earlier releases do not support on a target |
| Target VM | Ubuntu 22.04, 24.04 or 26.04, Debian 12 or 13, or RHEL, Rocky or AlmaLinux 9 or 10; systemd; sudo for the Ansible user |
| Target VM | With the sandbox bridge (the default): Linux 5.19 or later with Landlock enabled at boot, so that the host can confine what it reads from sandboxes (runner/README.md, "The reader"). The first kernel of Ubuntu 22.04 (5.15) is too old: use a newer one (its HWE kernel), or see `tinfirm_runner_host_allow_unconfined_reader` below. The role asks the installed binary and stops where the machine cannot |
| Target VM | Nested virtualisation: `/dev/kvm` exists in the VM. Enable it in the hypervisor (VMware: "Expose hardware assisted virtualization to the guest OS"; Proxmox and KVM: CPU type `host`; Hyper-V: `Set-VMProcessor -ExposeVirtualizationExtensions $true`) |
| Network | The Tinfirm server's URL, Docker's repository, the Kata release, and the mirrors below, or their mirrors |

Docker Engine 23 or newer is required for a shim runtime by path; the role installs the
current one.

On Ubuntu 26.04 the role ran on 2026-12-05, on one VM with nested virtualisation and the runner
host of 1.0.0-rc.4: kernel 7.0, the distribution's ansible-core 2.20.1 on Python 3.14, sudo-rs
for `become`, Docker 29.9.3 from Docker's `resolute` suite, Kata Containers 4.3.1 with Cloud
Hypervisor and nftables 1.1.6. A second run changed nothing but the login it was told to repeat.
Conversations ran there in Kata guests with Docker in them, `doctor` passed with the sandbox
firewall and failed without it, and the service ended as failed after the statuses 75 and 77.

### Use

An inventory, with the secrets in Ansible Vault:

```yaml
tinfirm_runner_hosts:
  hosts:
    runner-1.internal:
  vars:
    tinfirm_runner_host_server_url: https://tinfirm.internal
    tinfirm_runner_host_token: "{{ vault_tinfirm_runner_token }}"   # Runner hosts → Register a runner host
    # Any runner host release (below); <version> as in the release's asset names.
    tinfirm_runner_host_binary_url: https://nexus.internal/repository/tinfirm/tinfirm-runner-host-<version>-x86_64-unknown-linux-musl.tar.gz
    # SHA256SUMS and SHA256SUMS.sig beside it: the role checks the signature, then the archive.
    tinfirm_runner_host_kata_download_url: https://nexus.internal/repository/kata-releases
    tinfirm_runner_host_kata_checksum: "sha256:…"                   # only for a version the role knows no checksum of
    tinfirm_runner_host_max_concurrent_runs: 4
    # This VM's dockerd pulls the images' base image (Docker Hub) through this mirror.
    tinfirm_runner_host_docker_registry_mirrors: [https://nexus.internal:8443]
    # The mirrors inside every sandbox (`run --sandbox-env`).
    tinfirm_runner_host_sandbox_registry_mirrors: [https://nexus.internal:8443]
    tinfirm_runner_host_sandbox_maven_mirror: https://nexus.internal/repository/maven-public/
    tinfirm_runner_host_sandbox_npm_registry: https://nexus.internal/repository/npm/
    tinfirm_runner_host_sandbox_pip_index: https://nexus.internal/repository/pypi/simple
    # The image build on a VM without internet (runner/README.md, "Image build arguments").
    tinfirm_runner_host_images_build_args:
      APT_MIRROR: http://nexus.internal/repository
      DOCKER_APT_URL: https://nexus.internal/repository/docker-debian
      NPM_REGISTRY: https://nexus.internal/repository/npm/
      PIP_INDEX_URL: https://nexus.internal/repository/pypi/simple
      MAVEN_REPOSITORY_URL: https://nexus.internal/repository/maven-central
      GRADLE_DOWNLOAD_URL: https://nexus.internal/repository/gradle-distributions
```

```sh
ansible-playbook -i inventory.yml deploy/ansible/runner-host.yml --ask-vault-pass
```

[`defaults/main.yml`](roles/tinfirm_runner_host/defaults/main.yml) documents every variable.
The main ones:

| Variable | Default | Meaning |
|---|---|---|
| `tinfirm_runner_host_binary_src` / `_binary_url` | — | The runner host binary: a file on the control node, or a release archive to download. Set exactly one. Any release works with a server that speaks its protocol ([runner/README.md](../../runner/README.md#compatibility-with-the-server)). Take the archive of a release, for v1.0.0 `https://github.com/FLOWTIVO/tinfirm/releases/download/v1.0.0/tinfirm-runner-host-1.0.0-x86_64-unknown-linux-musl.tar.gz` (or `aarch64-unknown-linux-musl`), whose signed `SHA256SUMS` the role checks with FLOWTIVO's release key. For development, the `rolling` prerelease's archive, whose `<version>` is `rolling-<short sha>`, with `tinfirm_runner_host_public_key` set to the rolling key ([docs/operations/auto-deploy.md](../../docs/operations/auto-deploy.md#1-what-ci-publishes)) |
| `tinfirm_runner_host_server_url`, `tinfirm_runner_host_token` | — | Login, done once; `tinfirm_runner_host_relogin: true` repeats it at every run of the play, and each login reloads a host that runs, which drains it: pass it for the one run that needs it (`-e tinfirm_runner_host_relogin=true`), not in the inventory. Use the server's public URL (`TINFIRM_PUBLIC_URL`): the model proxy sends the host's token only to that origin, and the relay refuses the model requests of a host without it |
| `tinfirm_runner_host_kata_version` | `4.3.1` | Kata Containers static release. The role knows the checksum of 4.3.1; another version needs `tinfirm_runner_host_kata_checksum` |
| `tinfirm_runner_host_kata_runtime_name` | `kata` | Docker runtime name; must start with `kata` |
| `tinfirm_runner_host_sandbox_docker` | `true` | `run --sandbox-docker` |
| `tinfirm_runner_host_egress_proxy` | `true` | The egress proxy, `run`'s default: the sandboxes reach only the model, the mirrors of the sandbox settings and `tinfirm_runner_host_egress_allow` (ADR-0044, ADR-0119). `false` is `run --open-network`: an open network (R24), which a site whose sandboxes must use a proxy of its own (`HTTPS_PROXY` in `tinfirm_runner_host_sandbox_env_extra`) needs; the role refuses such a variable with the egress proxy. `--open-network` needs a runner host of ADR-0119's release or later, and so does `--egress-allow-public`: an earlier one refuses the option and does not start |
| `tinfirm_runner_host_egress_allow` | `[]` | `run --egress-allow`, one per entry; only with the egress proxy |
| `tinfirm_runner_host_egress_allow_public` | `false` | `run --egress-allow-public`: the egress proxy admits any host and port whose addresses are public; loopback, link-local, the metadata services and private addresses stay refused. For agents that need the open internet, short of an open network |
| `tinfirm_runner_host_sandbox_firewall` | `true` | The sandbox firewall (below): the table `inet tinfirm_runner_host`, loaded at every boot by `tinfirm-runner-host-firewall.service`. `false` removes the table and its unit |
| `tinfirm_runner_host_sandbox_bridge` | `true` | `run --sandbox-bridge` (ADR-0095): the host's listeners on loopback, the run's credentials out of the container's settings. Needs a static build of the runner host (the release archives are), else `tinfirm_runner_host_bridge_binary`. `false` puts the listeners on Docker's bridge (R28) |
| `tinfirm_runner_host_sandbox_bridge_ports` | `29400-29463` | `run --sandbox-bridge-ports FROM-TO`, with the sandbox bridge only: the ports from which each sandbox's bridge listener takes one, on the sandbox network's gateway address, which the sandbox firewall admits (below). At least `tinfirm_runner_host_max_concurrent_runs` ports: a run that finds none free fails. The default lies below the usual range for local ports, so that no outgoing connection takes one. Empty: the system picks each port from `net.ipv4.ip_local_port_range`, and the sandbox firewall admits that whole range. Not used, and not checked, without the bridge and on a control host |
| `tinfirm_runner_host_allow_unconfined_reader` | `false` | `run --allow-unconfined-reader`, with the sandbox bridge and on a control host: starts the host on a machine that cannot confine the reader of what sandboxes send back and each sandbox's front process (before Linux 5.19, or Landlock off at boot), where `run` otherwise refuses to start and the play stops. It gives that confinement up: a flaw in the reading of a sandbox's archive, git bundle, bridge or HTTP then reaches every file of the host's user, its token and stored credentials among them. Prefer a newer kernel |
| `tinfirm_runner_host_public_key` | `cosign.pub` (the role's `files/`) | The key the release's `SHA256SUMS.sig` must verify against before any checksum in `SHA256SUMS` is trusted (with `openssl`, as auto-deploy does): FLOWTIVO's release key, a copy of `deploy/compose/auto-deploy/cosign.pub`. For `rolling`, the rolling key `deploy/compose/auto-deploy/cosign-rolling.pub` |
| `tinfirm_runner_host_release_url` | the archive's directory | Where the release's `SHA256SUMS` and `SHA256SUMS.sig` are |
| `tinfirm_runner_host_allow_unsigned` | `false` | `true` installs a release whose `SHA256SUMS.sig` is missing (404) against `tinfirm_runner_host_binary_checksum`, with a warning; a signature that does not verify is refused even then |
| `tinfirm_runner_host_binary_checksum`, `tinfirm_runner_host_kata_checksum` | — | `sha256:<hex>`. The archive's is taken from the signed `SHA256SUMS`; set, it must be that line, and it is required only for an unsigned release. Kata's defaults to the known checksum of the pinned version, and the role stops when there is none |
| `tinfirm_runner_host_docker_key_fingerprint` | Docker's release key | The fingerprint the downloaded repository key must have |
| `tinfirm_runner_host_sandbox_*` | empty | `TINFIRM_SANDBOX_*` mirror settings for every sandbox; never credentials |
| `tinfirm_runner_host_images_build_args` | `{}` | `images build --build-arg`; never credentials |
| `tinfirm_runner_host_user`, `_uid` | `tinfirm`, `1990` | The runner host's user (see below) |

### Things to know

- **No credentials in mirror settings or build arguments.** `--sandbox-env` values reach every
  sandbox unredacted, and build arguments stay in the image's history. The runner host
  refuses credential-like names and URLs with a user name or password. Mirrors that need
  authentication need a credential path that does not exist yet.
- **The sandbox firewall.** With the egress proxy ([ADR-0044](../../docs/adr/0044-sandbox-egress-proxy.md),
  `run`'s default since [ADR-0119](../../docs/adr/0119-the-egress-proxy-is-the-default.md)) a
  sandbox cannot leave the machine, but it can still connect to any service that listens on the
  sandbox network's gateway address, which is an address of the VM: without a rule, SSH on port 22
  answers from a sandbox there. Docker's chains (`DOCKER-USER` and the others) see only what is
  forwarded, never what is addressed to the VM, so the role adds its own table,
  `inet tinfirm_runner_host` in `/etc/tinfirm/runner-host-firewall.nft`, which
  `tinfirm-runner-host-firewall.service` (a oneshot, before the network, Docker and the runner host)
  loads at every boot. From the bridges `tinfirm-sbx0` (the internal network's) and `docker0` (an
  open network's) it admits the answers to what the VM opened and TCP to the runner host's own
  ports (`tinfirm_runner_host_sandbox_bridge_ports` with the sandbox bridge, else the system's range
  for local ports), and drops the rest, counted. It is a table of its own: ufw's, firewalld's and
  Docker's stay as they are, and each can narrow what it admits, never widen it. Other containers on
  `docker0` lose this VM's services too, a registry or mirror on the VM itself among them: run
  those elsewhere, or set `tinfirm_runner_host_sandbox_firewall: false`. `doctor` names every
  service on all addresses or the gateway that a sandbox still reaches.
- **An internal network made before ADR-0119.** `run` of an earlier release made
  `tinfirm-sandbox-egress` with Docker's bridge name `br-<id>`. The role names that bridge in the
  sandbox firewall as well, and says so; to give it the fixed name, drain the runner host, stop it,
  remove the network (`docker network rm tinfirm-sandbox-egress`) and run the role again.
- **uid 1990, not 1000.** The sandbox runs the agent as uid 1000. With the sandbox bridge the
  workspaces and homes travel over the bridge, so the runner host's user needs no uid of the
  sandbox's, and the role creates `tinfirm` with uid 1990: a file the agent leaves is never
  the runner host's. Without the bridge (`tinfirm_runner_host_sandbox_bridge: false`) the
  workspaces are bind mounts written as uid 1000, and the role requires
  `tinfirm_runner_host_uid: 1000`. Where the user `tinfirm` already has uid 1000, drain the
  host, then run the role, which changes the uid (and the owner of the files in its home); or
  keep 1000 by setting it.
- **systemd sandboxing.** The unit runs the host with `NoNewPrivileges`,
  `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp` and the kernel protections, writable
  only in its home, config and data directories, which must therefore not be under `/home`,
  `/root` or `/run/user` (the role checks).
- **Docker socket access is root-equivalent** on the VM. The runner host's user is in the
  `docker` group.
- **The role owns `/etc/docker/daemon.json`.** Extra keys go in
  `tinfirm_runner_host_docker_daemon_extra`. A change restarts Docker, which stops every
  running sandbox: drain first (`sudo systemctl reload tinfirm-runner-host` and wait until
  `systemctl status` shows it running again with no active runs).
- **Upgrades** drain: a new binary or a changed unit triggers `systemctl reload` of a host that
  runs, the active runs finish, and systemd starts the new binary (runner/README.md, "Drain and
  upgrades"; [What the play does to the service](#what-the-play-does-to-the-service)).
  The role builds the images before the reload; `images build` records the build arguments,
  and `run` rebuilds at its start any image that is still not its binary's
  ([ADR-0062](../../docs/adr/0062-runner-host-rebuilds-its-images.md)).
  A new binary also rebuilds the images (the Dockerfiles are embedded in it).
- **No `privileged_without_host_devices`.** That option belongs to containerd's CRI plugin
  and CRI-O; Docker has none, and a privileged Kata container under Docker would get every
  host block device hot-plugged into its VM. The runner host therefore never starts a
  privileged sandbox (ADR-0025), and the role sets nothing for it in the Kata configuration.
- **The Kata configuration** is `/etc/kata-containers/configuration.toml`, copied from Cloud
  Hypervisor's configuration when Kata is installed or upgraded. Change it with
  `tinfirm_runner_host_kata_config_lines` (for example `default_memory`), not by hand.
- **Firewalls.** With the sandbox bridge (the default), each sandbox's bridge listens on a port
  of its own on the sandbox network's gateway address, and the sandbox reaches the git proxy and
  tools, its model proxy and the egress proxy only through tunnels inside that bridge: the
  proxies need no rule. The sandbox firewall admits TCP to the bridge ports,
  `tinfirm_runner_host_sandbox_bridge_ports` (`29400-29463` by default, at least
  `tinfirm_runner_host_max_concurrent_runs` ports), or, set empty, the system's local port range
  (`net.ipv4.ip_local_port_range`); another host firewall (ufw, firewalld) between the sandbox
  network and that address must admit the same. During the
  first start after an upgrade from a version with one shared bridge port, that port (kept in
  `runs/bridge.json` under the data directory) is opened once more, only while the runs of the
  version before are taken back, and closes when the last of them has ended: the sandbox firewall
  does not admit it when it lies outside the range, so drain the runner host before such an
  upgrade (the role's reload drains). Without the bridge
  (`tinfirm_runner_host_sandbox_bridge: false`) the sandboxes reach the git proxy and the model
  proxies on the network's gateway, on ports the system picks: the sandbox firewall admits the
  system's range for local ports then (runner/README.md, "Git in the sandbox", "Model proxy"), and
  another firewall must too.
- **Ports an image leaves free.** With the sandbox bridge, the bridge listens inside each
  sandbox on 127.0.0.1 ports 18761 (git proxy and tools), 18762 (model proxy) and 18763 (egress
  proxy). A program of a sandbox image that holds one of them fails the run at its start, with
  an error that names the service and the port.
- **Smoke test.** With `tinfirm_runner_host_kata_smoke_test_image` set (an image this VM can
  pull, such as a mirrored `alpine`), the role runs `uname -r` in it under Kata and checks
  that the kernel differs from the VM's.

### What the play does to the service

The play acts on the service `tinfirm-runner-host` in two places: its last task starts a service
that does not run ("Start the runner host"), and a handler at its end reloads one that does
("Reload the runner host"). Which of the two acts depends on the service when the play comes to it:

| The service | What the play does |
| --- | --- |
| Runs, and the play changed its binary, its unit or its login (on a control host also the node driver's file or the client key) | Reloads it at its end: `systemctl reload`, which drains. The active runs finish, `run` exits, and systemd starts it 5 seconds later with what is installed now |
| Runs, and the play changed none of them | Nothing |
| Does not run: a first install, a host that was stopped, or one that failed ([A runner host that the server rejects](#a-runner-host-that-the-server-rejects)) | Starts it, with what is installed now, and does not reload it: its process is seconds old, and a drain would only take the host offline for those 5 seconds |

A host that runs without being enabled counts as one that runs: the play enables it, and reloads
it when one of those changed.

The handler only reloads, and only the start task starts a host. The handler reads the service's
state first and leaves alone a service that is not active then: one that is stopped or failed, and
one between two starts (`Restart=always`, 5 seconds), which systemd cannot reload and whose next
start runs what is installed now. This counts in a play that fails before the start task and runs
its handlers all the same (`--force-handlers`): it reloads a host that runs, and it starts none.
A control host that the play has stopped because its user reaches Docker
([What `control-host.yml` does](#what-control-hostyml-does), step 7) stays stopped.

### A runner host that the server rejects

systemd starts the service again 5 seconds after `run` ends, whatever ended it: a drain (exit
status 0), a crash, or a failure that a new start may cure (status 1), such as Docker that is not
up yet. Two ends are different: the server said something that only a change on this VM cures,
and a start before that change is told the same or does harm. `run` exits with a status of its own
for each, the unit names both in `RestartPreventExitStatus=75 77`, and the service is then
**failed** until you start it. Before 1.0.0-rc.4 the unit started such a host every 5 seconds for
good, and the service never failed.

| `run` exits with | What happened | What to do |
| --- | --- | --- |
| `77` | The server rejected the host's token (close code 4401): the host was removed on the **Runner hosts** page, which revokes its token at once, or the token is not this host's | Register the host again, put the new token in `tinfirm_runner_host_token` (Ansible Vault) and run the play with `-e tinfirm_runner_host_relogin=true`: it logs in and starts the service, once, with no reload after the start ([What the play does to the service](#what-the-play-does-to-the-service)) |
| `75` | Another process connected with this host's token and serves the host now (close code 4409) | Find it: a second unit, a `run` with a copy of the config directory, a clone of this VM. Stop it or register a host of its own for it, then `sudo systemctl start tinfirm-runner-host`. Starting this one first would stop the other's runs |

What you see on the VM:

```console
$ systemctl status tinfirm-runner-host
× tinfirm-runner-host.service - Tinfirm runner host
     Active: failed (Result: exit-code) since …
   Main PID: 1316 (code=exited, status=77)
$ journalctl -u tinfirm-runner-host -n 4 -o cat
error: the server rejected the runner host token (close 4401: Invalid or revoked runner host token); register the host again and run `login`
exiting with status 77: the next start would send the same token and be rejected again, so a service manager should not start `run` again by itself (systemd: RestartPreventExitStatus=75 77). Start it once this host is logged in again.
tinfirm-runner-host.service: Main process exited, code=exited, status=77/NOPERM
tinfirm-runner-host.service: Failed with result 'exit-code'.
```

- **Watch for it** as for any failed unit: `systemctl is-failed tinfirm-runner-host`,
  `systemctl --failed`, or the unit's state in your monitoring. After status 75 the journal reads
  `status=75/TEMPFAIL`.
- **Start it, do not reload it.** `systemctl reload` does nothing for a service that is not
  running. The play starts a failed service each time it runs ("Start the runner host"), and so
  does `sudo systemctl start tinfirm-runner-host`; the play does not reload a service that it
  started. By hand, without the play: log in as the
  host's user (`sudo -u tinfirm env TINFIRM_RUNNER_CONFIG_DIR=/var/lib/tinfirm/config
  TINFIRM_RUNNER_DATA_DIR=/var/lib/tinfirm/data tinfirm-runner-host login --server <URL>`, which
  asks for the token), then start the service.
- **A start with nothing changed fails again** within a second, and neither `systemctl start` nor
  the play's task sees it: both return once the process has started. Check
  `systemctl is-active tinfirm-runner-host` afterwards.
- **A token changed while the host ran** is not this case: when the server rejects the token
  `run` started with and the VM holds another one by then (a `login`, the play with
  `tinfirm_runner_host_relogin`), `run` exits with status 1 and systemd starts it with the new
  token.
- **A host that the server refuses for another reason still starts again** every 5 seconds, with
  status 1, as before: a licence that does not hold a feature of the host (`EDITION_REQUIRED`), a
  runner protocol the server does not speak, a host the server tells to upgrade
  (`UPGRADE_REQUIRED`). A licence key entered on the server or an upgrade of the server cures
  these with nothing done on this VM, and the host must then come back by itself. The journal
  says which it is.
- **The runs** of a host that the server rejected are stopped without a push, as before: the
  server no longer takes anything from this process.

The unit of a control host (`control-host.yml`) is the same one and behaves the same. A runner host
before 1.0.0-rc.4 exits with status 1 in all these cases: with it, the unit still starts it every
5 seconds, as before.

### Checks after the first install

Docker with Kata is not a combination the Kata project tests (ADR-0025), so check it on
each new kind of VM, in this order:

```sh
docker run --rm --runtime kata alpine uname -r                       # a guest kernel
docker run --rm --runtime kata --cap-add ALL --security-opt seccomp=unconfined \
  --security-opt apparmor=unconfined --security-opt systempaths=unconfined \
  --cgroupns private --device-cgroup-rule 'b 7:* rwm' --device-cgroup-rule 'c 10:237 rwm' \
  -u 0:0 -e TINFIRM_SANDBOX_DOCKER=1 -e TINFIRM_SANDBOX_AGENT_USER=1000:1000 \
  -e TINFIRM_SANDBOX_REGISTRY_MIRRORS=https://nexus.internal:8443 \
  tinfirm-runner-claude:local docker run --rm hello-world               # Docker in the VM
sudo -u tinfirm env TINFIRM_RUNNER_CONFIG_DIR=/var/lib/tinfirm/config \
  TINFIRM_RUNNER_DATA_DIR=/var/lib/tinfirm/data tinfirm-runner-host doctor \
  --sandbox-runtime kata --sandbox-docker --sandbox-bridge --sandbox-bridge-ports 29400-29463
journalctl -u tinfirm-runner-host | grep 'runner host starting'     # sandbox_runtime kata, sandbox_family kata
sudo nft list table inet tinfirm_runner_host                        # the sandbox firewall
```

`doctor`, with the unit's options, probes the sandboxes' network from a container on it: it fails
where a sandbox reaches a metadata service, gets out past the egress proxy, resolves an external
name, or reaches a service of the VM that is not the runner host's (SSH must not answer), and it
warns where the internal network's bridge is not `tinfirm-sbx0`.

The second command creates the container the way the runner host does with
`--sandbox-docker`: the entrypoint starts dockerd and runs `docker run hello-world` as the
agent. Then run a real conversation with Testcontainers, check that the agent reaches the git proxy
and the platform tools, and compare the build time with a runc sandbox (virtio-fs costs time
on large workspaces).

## Sandbox nodes and their control host

> **Not ready for production.** The two plays ran on machines once, on 2026-11-20, on one
> distribution: [Test on two machines](#test-on-two-machines) says what ran and what it found. A
> node's hardening ran on one node, on 2026-11-22, with a real conversation through it
> ([The hardening on a node](#the-hardening-on-a-node)), and the VM image is yours to build
> ([The VM image](#the-vm-image)). Use them to prepare and to test.

[ADR-0112](../../docs/adr/0112-no-credential-on-a-sandbox-machine.md) splits a runner host with
VMs in two. The **control host** keeps every credential (the host's token, the runs' git and
model tokens, the node driver's client key) and runs no agent code. The **sandbox nodes** run
the VMs, each Firecracker VM under its own jailed VMM, through the node agent
(`tinfirm-node-agent`), and hold no credential. The control host dials each node's agent over TLS,
with pinned certificates both ways, and then each VM's bridge on a port the node publishes.
The node agent's own specification is
[runner/crates/tinfirm-node-agent/README.md](../../runner/crates/tinfirm-node-agent/README.md);
the control host's side is [runner/README.md](../../runner/README.md#sandbox-nodes).

### Who administers a node

A node is a **tier-1 asset**: a lower tier than the control host (tier 0), with the same
administrators (the owner, 2026-11-20). It holds no credential, so whoever takes it over reaches
the runs on it, their files, prompts and tunnels, and what they hand back, but no account.

- Only the people who administer the control host administer its nodes. The role cannot enforce
  that: give SSH keys and sudo on a node to those people alone.
- The node's firewall admits SSH from one management address alone
  (`tinfirm_sandbox_node_management_address`), to the node's address
  (`tinfirm_sandbox_node_address`) and one port (`tinfirm_sandbox_node_ssh_port`), and the role
  stops when its own SSH connection comes from another address, or goes to another address of
  the node or to another port. Reach a node with two interfaces on the address the control host
  dials, or set `tinfirm_sandbox_node_address` to the one you reach it on.
- Re-image the nodes on a schedule. The role installs everything from its variables and keeps
  nothing on the node that a new image would lose, but the node's TLS identity, which it makes
  again on a new image ([Replace a node](#replace-a-node)).

### What `control-host.yml` does

The role `tinfirm_runner_host` with `tinfirm_runner_host_executor: vm`, which the play sets:

1. checks the target and the nodes' variables. A control host needs no KVM. It refuses a
   machine with Docker, containerd or Kata (installed, not only running), or whose runner host
   user is in the `docker` group, before it changes anything ([A machine with Docker](#a-machine-with-docker));
2. installs `git`, `openssl`, `acl`, `ca-certificates` and `tar`. **No Docker, no Kata and no
   runner image**: with `--executor vm` the host uses no Docker, and the VM image holds the runner
   images (runner/README.md, "A VM per run": "No images on this host", "`--sandbox-runtime` is
   refused");
3. creates the user `tinfirm` (uid 1990, in no group of Docker's), installs `tinfirm-runner-host`
   from the release (checked against the signed `SHA256SUMS`, as above), and logs in;
4. makes the client certificate on the host with `tinfirm-runner-host node identity`:
   `/etc/tinfirm/node-driver/client.crt` (root's, 0644) and `client.key` (the user's, 0600, which
   the driver requires), and shows its fingerprint, which each node pins;
5. writes `/etc/tinfirm/node-driver.json` with the nodes that have a `nodeSha256` now, and names
   the others as waiting. A change of the file reloads a host that runs, which drains it. With no
   node pinned at all, it stops a host that runs, removes the file, and starts none: the host is
   installed and logged in, and does not run ([Take a node out](#take-a-node-out));
6. asks every node of that file through the driver, as the runner host's user: `tinfirm-runner-host vm-driver
   node` with a `verify` of `tinfirm_runner_host_vm_template`, which is what `run` asks at its
   start. A node that names a problem fails the play;
7. checks, as the runner host's user, that it is in no `docker` group and that no Docker or
   containerd socket answers it, the rootless one included, which the first checks do not see.
   Either fails the play before the host is started, and stops a host that already runs, which
   then stays stopped ([What the play does to the service](#what-the-play-does-to-the-service));
8. installs the unit with `run --executor vm --vm-driver node --vm-template … --vm-port …`, the
   `--vm-probe`, `--egress-allow` and `--sandbox-env` settings and `--sandbox-docker`, sandboxed as
   above, and starts it when it does not run
   ([What the play does to the service](#what-the-play-does-to-the-service)). The bridge and the
   egress proxy are always on with `--executor vm`.

The control host still runs the reader of what a sandbox sends back in a confined process, which
needs Linux 5.19 or later with Landlock enabled at boot (runner/README.md, "The reader"); `run`
refuses to start without it. The play asks the installed binary (`doctor`) right after it
installed it, and stops with the reason on a machine that cannot;
`tinfirm_runner_host_allow_unconfined_reader` starts the host there anyway and gives that
confinement up.

### What `sandbox-node.yml` does

The role `tinfirm_sandbox_node`:

1. checks the target: Ubuntu, Debian or the RHEL family with systemd, `/dev/kvm`, the addresses
   and ports, the templates, that the play's SSH connection comes from the management address
   to the node's address and SSH port,
   and that neither Docker, firewalld, `nftables.service` nor ufw runs (each would drop or flush
   what the VMs need);
2. installs the tools the helper runs (`ip`, `nft`, `losetup`, `dmsetup` and the rest of "What a
   node needs"), only while one is missing, and masks the distribution's `nftables.service`, which
   flushes the whole ruleset with the VMs' tables;
3. creates the listener's user `tinfirm-node-listener` and the agent's directories
   (`/etc/tmpfiles.d/tinfirm-node-agent.conf`);
4. installs `tinfirm-node-agent` from the release archive
   `tinfirm-node-agent-<version>-<target>.tar.gz`, checked against the release's signed
   `SHA256SUMS`, as the runner host's;
5. installs Firecracker and its jailer 1.14.2 from their release, checked against the pinned SHA-256
   of the archive and of each binary;
6. installs the guest kernel, Kata Containers 4.3.1's `vmlinux-6.18.56-208`, taken out of Kata's
   static release (about 1 GB, removed afterwards) and checked against the archive's and the
   kernel's SHA-256 that the node agent's README records;
7. installs the VM image from a file or a URL that you give with its SHA-256 (below);
8. installs the agent's units (copies of `runner/crates/tinfirm-node-agent/units/`, which CI
   compares), the listener's drop-in with `IPAddressAllow=` the control host, the sysctl file
   (`net.ipv4.ip_forward = 1`, `user.max_user_namespaces = 0`), and the node's firewall table with
   this node's values in its `define` lines, checked with `nft -c` before it is written;
9. hardens the node by its switches ([The hardening](#the-hardening)): the hardening's sysctl
   file, AppArmor and the VMMs' profile, `hardening.json` for the unit that sets kexec, lockdown
   and module loading at each boot, and the setuid and setgid bits;
10. makes the node's TLS identity on the node with `tinfirm-node-agent identity`: the key is the
    listener's (0600), the certificate root's (0644). It never leaves the node;
11. writes `helper.json` (root's, 0644, which the helper requires) and `listener.json`
    (`root:tinfirm-node-listener`, 0640) from the variables. `helper.json` says
    `"nodeFirewall": "required"`: the helper makes no VM while the node's firewall table is
    missing. With the VMMs' profile in enforce mode it says `"vmmProfile": "required"`, and its `hardening`
    names the agent's port, the SSH port and the most days since the boot;
12. starts the modules' unit, the firewall's, the hardening's, the helper and the listener, in
    that order;
13. proves the node: every unit active, both sysctl settings read back, the firewall table
    loaded, and the helper's own `check` of every template, asked on its socket as the listener's
    user, exactly as the listener asks it. A problem fails the play. Then it shows the node's
    fingerprint and the node's entry for the control host's inventory, prints each line of the
    hardening mark, and fails when a line whose switch is on does not hold.

The image, the kernel, Firecracker and the agent are downloaded only while what is installed is
not what the variables name. A second run downloads nothing: once the firewall is loaded, the
node opens no connection to anything, a package mirror included.

### Requirements

| Where | What |
|---|---|
| Control node | ansible-core 2.15 or newer (`ansible.builtin` only). SSH to each node from its management address |
| Control host | Ubuntu, Debian or the RHEL family, systemd, Linux 5.19 or later with Landlock. It reaches the server, the code hosts and the model gateway, as a runner host does, and each node's agent port and published ports. It needs no KVM, no Docker and no inbound port |
| Sandbox node | `/dev/kvm` (on a VM: nested virtualisation, as above), Linux 5.14 or later (`cgroup.kill`), cgroup v2, systemd, an IPv4 address that the control host reaches, memory for `maxVms` VMs of each template and disk room for their snapshots. During its first run only: the release, GitHub (Firecracker, Kata) or your mirrors of them. Only Ubuntu 24.04 on x86-64 has run a node |
| VM image | Built by `runner/images/vm/local-disk.sh` with the control host's own runner host binary, on a machine with Docker that is not a node. Tinfirm publishes none |

### The VM image

Tinfirm publishes no VM image for a local disk. Built with every runtime, as it is by default, the
image holds Claude Code in two runner images, and Tinfirm does not redistribute Claude Code
([ADR-0112](../../docs/adr/0112-no-credential-on-a-sandbox-machine.md), decision 4). Build it,
compress it, and give the role the file and its SHA-256:

```sh
sudo runner/images/vm/local-disk.sh /path/to/tinfirm-runner-host ./out   # the control host's binary
zstd -T0 ./out/tinfirm-vm.img -o tinfirm-vm.img.zst                      # 1 to 4 GB of 32 GiB, by the runtimes
sha256sum tinfirm-vm.img.zst
```

A name that ends in `.zst` is unpacked on the node with its holes kept. A file that is not
compressed is copied or downloaded whole, 32 GiB by default. Build the image again after every
upgrade of the control host's binary: the control host warns of a VM of another build
(`--vm-image-version`).

### The inventory

```yaml
tinfirm_control_hosts:
  hosts:
    control-1.internal:
  vars:
    tinfirm_runner_host_server_url: https://tinfirm.internal
    tinfirm_runner_host_token: "{{ vault_tinfirm_runner_token }}"
    tinfirm_runner_host_binary_url: https://nexus.internal/repository/tinfirm/tinfirm-runner-host-<version>-x86_64-unknown-linux-musl.tar.gz
    tinfirm_runner_host_max_concurrent_runs: 4          # at most the nodes' free VMs
    tinfirm_runner_host_vm_template: sandbox-2c4g
    tinfirm_runner_host_sandbox_npm_registry: https://nexus.internal/repository/npm/
    tinfirm_runner_host_nodes:
      - name: node-1
        address: 10.0.0.20:7700
        nodeSha256: ""                                  # the node's play shows it
        templates: [sandbox-2c4g]
        publishedPorts: {first: 20000, last: 20001}

tinfirm_sandbox_nodes:
  hosts:
    node-1.internal:
      tinfirm_sandbox_node_address: 10.0.0.20
  vars:
    tinfirm_sandbox_node_control_host: 10.0.0.5          # as the nodes see its connections
    tinfirm_sandbox_node_management_address: 10.0.0.9    # where this play's SSH comes from
    tinfirm_sandbox_node_client_sha256: ""               # the control host's play shows it
    tinfirm_sandbox_node_binary_url: https://nexus.internal/repository/tinfirm/tinfirm-node-agent-<version>-x86_64-unknown-linux-musl.tar.gz
    tinfirm_sandbox_node_image_src: files/tinfirm-vm.img.zst
    tinfirm_sandbox_node_image_checksum: "sha256:…"
    tinfirm_sandbox_node_max_vms: 2
    tinfirm_sandbox_node_templates:
      sandbox-2c4g: {vcpus: 2, memoryMib: 4096, snapshotMib: 8192}
```

Take the control host's and the nodes' binaries from one release: the driver and the agent
compare their releases when they connect (`peerBuild`, a warning by default).

### A first set-up

The two machines need each other's fingerprint. In this order:

1. **The control host, first time:** `ansible-playbook -i inventory.yml
   deploy/ansible/control-host.yml --ask-vault-pass`. It installs the host, logs it in, makes the
   client certificate and shows **"The control host's client fingerprint"**. With no node pinned
   yet it stops there: the host does not run.
2. **The nodes:** set that fingerprint as `tinfirm_sandbox_node_client_sha256`, and run
   `ansible-playbook -i inventory.yml deploy/ansible/sandbox-node.yml`. Each node ends with the
   helper's check of its templates and shows **"The node's fingerprint, which the control host
   pins"**, with the node's entry for `tinfirm_runner_host_nodes`.
3. **The control host again:** set each node's fingerprint as its `nodeSha256` and run
   `control-host.yml` again. It writes the driver's configuration, asks every node through the
   driver, and starts the host. Its page in Tinfirm shows it **Online**, and its start's log line
   names the isolation level `machine`.
4. **Both again:** a second run of each play reports `changed=0`.

| Value | Made by | Goes into |
|---|---|---|
| The control host's client fingerprint | `control-host.yml` (`tinfirm-runner-host node identity`) | Each node's `tinfirm_sandbox_node_client_sha256`, so `listener.json`'s `tls.clientSha256` |
| A node's fingerprint | `sandbox-node.yml` (`tinfirm-node-agent identity`) | That node's `nodeSha256` in `tinfirm_runner_host_nodes`, so `node-driver.json` |
| The control host's address, as the nodes see it | You | `tinfirm_sandbox_node_control_host`: `helper.json`'s `network.controlHost`, `listener.json`'s `tls.controlHost`, the listener's `IPAddressAllow=`, the firewall's `control_host` |
| A node's address and agent port | You (default: the address of the default route, port 7700) | The node's `address` in `tinfirm_runner_host_nodes`, `HOST:PORT` |
| The templates | The node's `tinfirm_sandbox_node_templates` | The node's `templates` and `tinfirm_runner_host_vm_template` |
| A template's `bridgePort` (default 7443) | The node's template | `tinfirm_runner_host_vm_port` |
| The published ports | `tinfirm_sandbox_node_first_port` and `_max_vms` | The control host's firewall, and the node's `publishedPorts`, which the play lists for it |

`run` refuses to start while the nodes, every one of them answering, have fewer free VMs than
`--max-concurrent-runs`: keep `tinfirm_runner_host_max_concurrent_runs` at most the sum of the nodes'
`tinfirm_sandbox_node_max_vms`. While a node does not answer, `run` starts on the others with a
warning that names it, and takes only as many runs at once as they have room for until the node
answers again: a run beyond that waits in Tinfirm's queue
([runner/README.md](../../runner/README.md#a-vm-per-run), "Checked at start"). With no node that
answers it does not start. The play warns when the ceiling is above what the nodes have free.

### Take a node out

The driver's configuration names exactly the nodes that have a `nodeSha256` at the last run of
`control-host.yml`. Emptying a node's `nodeSha256`, or taking the node out of
`tinfirm_runner_host_nodes`, takes it out at the next run: the play rewrites the file without it
and reloads the host, which drains. The runs in progress finish, the node's own runs included,
and the host starts again without the node. A node without a pin is named in the play's output as
waiting, and a new node without one waits the same way while the host serves the others. With no
node pinned at all, the play stops the host (SIGTERM, which cancels its runs and pushes their work
in progress) and removes the file.

When the node may have been taken over, do not let its runs finish: after the play, run
`systemctl restart tinfirm-runner-host` on the control host, which cancels them at once.

### Replace a node

A node is re-imaged on a schedule, and replaced at once when it may have been taken over:

1. Empty the node's `nodeSha256` and run `control-host.yml`: the host drains, so that the runs on
   that node finish, and starts again without it ([Take a node out](#take-a-node-out)).
2. Replace the node's image, and run `sandbox-node.yml` on it with the same variables. It makes a
   new TLS identity and shows its new fingerprint: the old key went with the old image.
3. Set the node's **new** fingerprint as its `nodeSha256`, and run `control-host.yml`, which puts
   it back. Had you kept the old pin, the driver would refuse the node, whose certificate is not
   the pinned one: such a node is not counted, and the host runs on the others.

A node that was taken over has handed back work that outlasts it (ADR-0112, Consequences): review
the branches and artifacts of the runs it served, and discard their sessions.

### Replace the control host's certificate

Remove `/etc/tinfirm/node-driver/client.crt` and `client.key` on the control host and run
`control-host.yml`. It makes a new pair and shows the new fingerprint; it fails at its `verify`,
since no node accepts it yet. Set the fingerprint as every node's
`tinfirm_sandbox_node_client_sha256`, run `sandbox-node.yml`, which restarts each listener, then
`control-host.yml`. A listener accepts one client certificate, so no run starts on a node in
between. Do it at once if the key may have leaked.

### A machine with Docker

A control host runs no Docker socket and no hypervisor (ADR-0112 decision 3): its user would
otherwise be root on the machine that holds every run's credentials. `control-host.yml` therefore
refuses, in its first checks and before it changes anything, a machine where Docker, containerd
or Kata is installed, Docker's socket exists, or the runner host's user is in the `docker` group.
It does not remove them itself: a Kata host is not converted into a control host in place.
ADR-0112 decision 7 makes such a machine a sandbox node, with a new image, and puts the control
host on another machine. Use a fresh machine, or remove Docker, containerd and Kata and take the
user out of the `docker` group first.

A runner host of the Docker form on such a machine is left as it is, with its runs: the play
fails before it touches the binary, the unit or the service, and says so when it finds that
host's unit. Drain it (`systemctl reload tinfirm-runner-host`, until it runs again with no run),
stop it, and then re-image the machine.

### Firewalls

- **On the node:** the role's table, `inet tinfirm_node` in
  `/etc/tinfirm/node-agent/firewall.nft`, loaded by `tinfirm-node-agent-firewall.service`. It admits
  the control host to the agent's port and to the published ports, SSH from the management address,
  the DHCP lease (`tinfirm_sandbox_node_dhcp: false` removes it), and drops everything else, every
  connection the node opens included. Root on the node can delete it. The helper then makes no new
  VM, and its `check` names the table as a problem, so the control host places no VM on the node
  until the table is loaded again (`systemctl reload tinfirm-node-agent-firewall.service`). The
  VMs that run go on running.
  The table also cuts off what the node's own programs reach beyond the control host: cloud-init
  ([Variables of a sandbox node](#variables-of-a-sandbox-node), `tinfirm_sandbox_node_cloud_init`),
  and a cloud's own guest agent on the machine, which stays active and cannot reach its platform.
  What the platform does through that agent, such as running a command on the machine or its
  extensions, is then expected to stop working. That was inferred on a node, not tried.
- **On the control host:** this role sets no firewall; it is yours. It lets the control host reach
  each node's agent port and published ports, and admits nothing from the nodes' network
  (ADR-0112 decision 3).
- **Outside the node:** the network that keeps a node from reaching the server, the model gateway,
  the code hosts, the control host's ports, the other nodes and the metadata services is yours too.
  It is the guard against root on a node, which the node's own table is not.

### The hardening

[ADR-0113](../../docs/adr/0113-levels-of-isolation-and-placement.md) decision 5: a mark beside the
level, `yes` when every line holds on the node. The node agent's helper checks each line in its
`check`, and writes none (the agent's README, "The hardening mark"); the role sets them up, each
by a switch, all on by default, and `tinfirm_sandbox_node_harden: false` turns every one off. A
switch that is off leaves the machine's setting as it is: the line may then fail, the mark says
`no`, and the node runs on. The control host reports the mark to the server in its hello: `yes`
only while every node that offers the template reports `yes`
([runner/README.md](../../runner/README.md#isolation-level)).

**With the defaults, a node reports `hardened: yes` when every line holds.** The VMMs' AppArmor
profile's default mode is `enforce` since 2026-11-22 (the owner's decision): loaded in enforce
mode, with `"vmmProfile": "required"`, so that a make fails for a VMM that the profile does not
confine. Before, the default was `complain`, and a node set up with the defaults reported `no` for
the line `vmm-mac` alone. The evidence, and its limit: on one node, from an Ubuntu 24.04 cloud
image, the profile logged no `ALLOWED` line in complain mode over the VMs' whole life, and no
`DENIED` line in enforce mode over a real conversation, a run of the tests' stand-in agent and a
make that failed after its VMM started ([The hardening on a node](#the-hardening-on-a-node)). That
is one distribution and one kernel. The role sets the profile up on the Debian family (Ubuntu and
Debian) with AppArmor on, and has run on Ubuntu 24.04 alone.

**If VMs stop starting after the change**, look for `apparmor="DENIED"` lines of `tinfirm-vmm` in
the node's kernel log (`journalctl -k --grep 'apparmor="DENIED"'`, or the audit log where auditd
runs). Set `tinfirm_sandbox_node_harden_mac: complain` and run the play again: the node's mark is
then `no`, for `vmm-mac`. Report the lines. `complain` stays a value, for a first run on a
distribution or kernel the profile has not run on: loaded, refusing nothing, and logging what it
would refuse as `apparmor="ALLOWED"` lines. It does not count as confinement. Set `enforce` again
once that log is clean. A Red Hat family node is as before: the role refuses `complain` and
`enforce` there, so set `off`, and `vmm-mac` does not hold (SELinux for the VMMs is not built).

| Switch (`tinfirm_sandbox_node_harden_…`) | What the role does | What it costs |
|---|---|---|
| (none) | `user.max_user_namespaces = 0`, always (`60-tinfirm-node-agent.conf`): the jail relies on it | No user namespaces on the node |
| `bpf` | `kernel.unprivileged_bpf_disabled = 1` in `/etc/sysctl.d/61-tinfirm-node-hardening.conf` | One-way until a reboot |
| `io_uring` | `kernel.io_uring_disabled = 2`, same file. Refused on a kernel without the setting (older than 6.6: Debian 12's 6.1) | No io_uring on the node |
| `panic_on_oops` | `kernel.panic_on_oops = 1` and `kernel.panic = tinfirm_sandbox_node_kernel_panic` (0: the node stays down) | An oops ends every run on the node. With the role's default the node then stays down until someone restarts it, also on an image that rebooted by itself after a panic: the cloud's image of [The hardening on a node](#the-hardening-on-a-node) had `kernel.panic = -1` |
| `distribution` | `kernel.kptr_restrict`, `kernel.dmesg_restrict`, `kernel.perf_event_paranoid`, `kernel.randomize_va_space`, `fs.protected_symlinks`, `fs.protected_hardlinks` at the mark's values; a value the node has stricter already (Ubuntu's `perf_event_paranoid = 4`) is left out, never lowered | Users cannot read the kernel's log or addresses |
| `mac`: `off` (or `false`), `complain` or `enforce` (**the default**) | `complain`: installs AppArmor, writes the VMMs' profile `/etc/apparmor.d/tinfirm-vmm` with `complain` in its flags (checked with `apparmor_parser -Q -K` first), and loads it; `helper.json` says `"vmmProfile": "not-required"`. The kernel logs what the profile would refuse as lines with `apparmor="ALLOWED"` (`journalctl -k`, or the audit log), and the proof says so. `enforce`: the same profile without `complain`, loaded in enforce mode, and `"vmmProfile": "required"`: a make fails for a VMM the profile does not confine. A change between the two loads the profile again in the new mode; the mode is in the file, so it holds across a reboot. `off`: a profile that an earlier run loaded is unloaded (`apparmor_parser -R`) and its file removed, and `"vmmProfile": "not-required"`; **a VMM that runs keeps the confinement it started with until it ends**. Complain and enforce are refused on a node without AppArmor, which a Red Hat family node is | **The profile has run on one node** (2026-11-22, Ubuntu 24.04): in complain mode it logged no `ALLOWED` line over the VMs' whole life, and in enforce mode no `DENIED` line, through a real conversation and a make that failed after its VMM started; hence `enforce` by default. On a distribution or kernel it has not run on, a rule it lacks stops every VM from starting: use `complain` there first (above). In complain mode `vmm-mac` does not hold and the mark is `no`. In enforce mode, VMMs that ran before the profile was loaded stay unconfined, and the mark `no`, until they are deleted. The profile names `/srv/tinfirm-jails` and `/var/lib/tinfirm-node-agent/work`, which the role does not let a site change |
| `modules`, `kexec`, `lockdown` | `/etc/tinfirm/node-agent/hardening.json`, which `tinfirm-node-agent-hardening.service` applies at each boot once the network is up, after the modules' and firewall's units and after kdump: kexec off, lockdown at `integrity`, then module loading off once every module the agent needs is loaded. Lockdown is refused on a kernel without the lockdown LSM | **All three last until a reboot, and only a reboot undoes them.** No module loads after it: a firewall rule or a tool that needs a new one fails. A change of the modules' list while module loading is off stops the play with "reboot the node": the new unit is installed and loads at the next boot |
| `setuid` | Finds the setuid and setgid programs under `/usr`, `/opt`, `/bin` and `/sbin` that others may run, as the helper's scan does, and strips both bits; keeps `sudo` as `4750 root:sudo` (`root:wheel` on the Red Hat family), also where `/usr/bin/sudo` is a link to the program (update-alternatives): the file it leads to is the one kept. On Debian and Ubuntu each change is recorded with `dpkg-statoverride`, so that a package upgrade keeps it; on the Red Hat family an upgrade puts the bits back, and the next run of the role removes them again. Refused for a play whose user is neither root nor in that group | Users lose `su`, `passwd`, `chsh`, `chfn`, `newgrp`, `gpasswd`, `mount`, `umount`, `fusermount3`, `pkexec`, `ssh-keysign`, `crontab`, `wall`, snaps (`snap-confine`), `unix_chkpwd` (a program that is not root can then not check a password; not tried), and every other such program; `sudo` stays for the admin group alone |

The lines of no switch of their own follow the master switch: `no-docker` (no Docker, containerd or
podman socket), `listening-sockets` (no TCP listener beyond loopback but the agent's port and
`tinfirm_sandbox_node_ssh_port`) and `max-uptime` (at most `tinfirm_sandbox_node_max_uptime_days`
since the boot: re-image or reboot the node before then). A line whose switch is off is printed as
off by the proof, not failed.

**A reboot** keeps the hardening: the sysctl files and the profile are loaded at boot, and the
hardening's unit sets kexec, lockdown and module loading again before the helper starts. Its
failure does not stop the helper: the mark says `no`, and the unit's journal says why.

### Not done by these roles

- **SELinux on a Red Hat family node** (ADR-0113 decision 5): such a node reports `no` for the line
  `vmm-mac`, and the role refuses the AppArmor switch there: set
  `tinfirm_sandbox_node_harden_mac: "off"` on such a node.
- **The single machine** (ADR-0112 decision 5): the runner host and the node agent on one machine.
  It is set aside and not built. The helper refuses a control host on the node's own machine, and so
  does the role.
- **The node's egress to anything but its control host, tried from the node.** The agent's
  `verify` tries one thing itself: a datagram from its listener towards the control host, which the
  node's own table must refuse; a node where it passes takes no VM. The server, the model gateway,
  the code hosts, a metadata service and the internet are not tried by the agent: check them from
  the node yourself (below). The agent's try ran on one real node, with its table loaded, deleted,
  and replaced by one that lets the datagram pass ([Test on two machines](#test-on-two-machines)).
- **An upgrade in place** of a node under running VMs: how the agent and the image of several nodes
  are upgraded is not specified yet. Replace the node's image instead. Change the VM image's
  variables only on a node without VMs: the role replaces the file and restarts the helper, and
  does not check for VMs first.
- **Kata's removal** from the runner hosts of `runner-host.yml`.
- **Another distribution or aarch64**: the role knows the RHEL family's and Debian's package names and
  Firecracker's arm64 checksums, but only Ubuntu 24.04 on x86-64 has run a node, and no arm64 guest
  kernel is pinned. The hardening has run on one kernel (7.0).

### Variables of a sandbox node

[`defaults/main.yml`](roles/tinfirm_sandbox_node/defaults/main.yml) documents each one.

| Variable | Default | Meaning |
|---|---|---|
| `tinfirm_sandbox_node_binary_src` / `_binary_url` | none | The node agent: a file on the control node, or the release archive `tinfirm-node-agent-<version>-<target>.tar.gz`. Set exactly one |
| `tinfirm_sandbox_node_release_url`, `_public_key`, `_binary_checksum`, `_allow_unsigned`, `_binary_url_headers` | the archive's directory, `cosign.pub`, none, `false`, `{}` | As the runner host's `tinfirm_runner_host_*` of the same names |
| `tinfirm_sandbox_node_firecracker_version` | `1.14.2` | Firecracker and its jailer. The role knows the checksums of 1.14.2 on x86_64 and aarch64 |
| `tinfirm_sandbox_node_firecracker_download_url` | GitHub's releases | Or a mirror with the same layout |
| `tinfirm_sandbox_node_firecracker_checksums` | `{}` | `{archive, firecracker, jailer}`, each `sha256:<hex>`, for a version the role does not know |
| `tinfirm_sandbox_node_kernel_kata_version` | `4.3.1` | The Kata release the guest kernel comes from |
| `tinfirm_sandbox_node_kernel_download_url`, `_kernel_archive` | GitHub's releases, `kata-static-<version>-<arch>.tar.zst` | Where it is |
| `tinfirm_sandbox_node_kernel_checksums` | `{}` | `{archive, member, kernel}` for another version or architecture |
| `tinfirm_sandbox_node_image_src` / `_image_url` | none | The VM image: a file on the control node, or a URL. Set exactly one; `.zst` is unpacked |
| `tinfirm_sandbox_node_image_checksum` | none | `sha256:<hex>` of the file as given. Required |
| `tinfirm_sandbox_node_address` | the default route's address | The node's IPv4 address as the control host dials it |
| `tinfirm_sandbox_node_control_host` | none | The control host's IPv4 address, as the node sees it. Required |
| `tinfirm_sandbox_node_management_address` | none | The one address admitted to SSH. Required |
| `tinfirm_sandbox_node_ssh_port` | `22` | The node's SSH port, which the firewall admits from the management address (its `ssh_port`). The role does not change sshd's port |
| `tinfirm_sandbox_node_check_ssh_source` | `true` | Stop when the play's SSH comes from another address, or goes to another port than `tinfirm_sandbox_node_ssh_port` |
| `tinfirm_sandbox_node_cloud_init` | `refuse` | `refuse` stops the play on a node whose cloud-init would run at the next start; `disable` writes `/etc/cloud/cloud-init.disabled`. With cloud-init active, a node does not finish its start once the firewall is loaded, since cloud-init waits for the metadata service that the firewall drops. A cloud's own guest agent is cut off the same way ([Firewalls](#firewalls)) |
| `tinfirm_sandbox_node_agent_port` | `7700` | The listener's TLS port |
| `tinfirm_sandbox_node_first_port` | `20000` | The first VM's published port; the last is `first_port + max_vms - 1` |
| `tinfirm_sandbox_node_vm_range` | `10.231.0.0/16` | The VMs' own addresses, which never leave the node |
| `tinfirm_sandbox_node_dhcp` | `true` | Admit the DHCP lease's renewal; `false` for a static address |
| `tinfirm_sandbox_node_client_sha256` | none | The control host's client fingerprint. Required |
| `tinfirm_sandbox_node_peer_build` | `warn` | A driver of another release: `warn` or `refuse` |
| `tinfirm_sandbox_node_max_vms` | `2` | VMs at once, 1 to 1024 |
| `tinfirm_sandbox_node_templates` | `sandbox-2c4g`: 2 vCPUs, 4096 MiB, a snapshot of 8192 MiB | Each with `vcpus`, `memoryMib`, `snapshotMib`, and optionally `bridgePort` and `pidsMax`; the role adds the image and the kernel |
| `tinfirm_sandbox_node_vm_uid_base` | `1100000` | The VMs' users are this plus the slot |
| `tinfirm_sandbox_node_listener_uid` | the system's choice | The listener's uid |
| `tinfirm_sandbox_node_guest_console` | `false` | The guest's serial console in a file on the node; leave it off where runs are real |
| `tinfirm_sandbox_node_cgroup_parent`, `_watch_ms` | `tinfirm-vms`, `1000` | `firecracker.cgroupParent`, the listener's `watchMs` |
| `tinfirm_sandbox_node_name` | the inventory name | The node's name in the entry the play shows |
| `tinfirm_sandbox_node_harden` | `true` | The master switch of the hardening: `false` turns every line off |
| `tinfirm_sandbox_node_harden_bpf`, `_io_uring`, `_panic_on_oops`, `_modules`, `_kexec`, `_lockdown`, `_setuid`, `_distribution` | `true` each | One line of the hardening each ([The hardening](#the-hardening)) |
| `tinfirm_sandbox_node_harden_mac` | `enforce` | The VMMs' AppArmor profile: `off` (or `false`), `complain` or `enforce`. `enforce` by default since 2026-11-22; `complain` is for a first run on a distribution or kernel the profile has not run on, and the node's mark is then `no` for `vmm-mac`. `off` on a Red Hat family node |
| `tinfirm_sandbox_node_kernel_panic` | `0` | `kernel.panic`: seconds before a node that panicked reboots; 0, it stays down until someone restarts it, also where the image rebooted by itself before |
| `tinfirm_sandbox_node_max_uptime_days` | `30` | The most days since the boot before the mark is `no` (`hardening.maxUptimeDays`) |

### Variables of a control host

With `tinfirm_runner_host_executor: vm`, which `control-host.yml` sets, the Docker, Kata and image
variables above have no effect. The binary, login, user, `run` and sandbox settings keep theirs.

| Variable | Default | Meaning |
|---|---|---|
| `tinfirm_runner_host_executor` | `docker` | `vm`: a control host |
| `tinfirm_runner_host_nodes` | `[]` | Each node: `name`, `address` (`HOST:PORT` of its agent), `nodeSha256` (empty until its play shows it; emptied, the node is taken out at the next run), `templates`, and optionally `publishedPorts` `{first, last}`, which the play lists for your firewall. The driver's file names only the nodes with a pin |
| `tinfirm_runner_host_vm_template` | none | `--vm-template`; at least one node with a pin must offer it |
| `tinfirm_runner_host_vm_port` | `7443` | `--vm-port`: the templates' `bridgePort` |
| `tinfirm_runner_host_vm_probe` | `[]` | `--vm-probe`, one per entry |
| `tinfirm_runner_host_node_peer_build` | `warn` | The driver's `peerBuild` |

### Checks

What runs for these plays without a machine (no KVM and no systemd):
`ansible-playbook --syntax-check` of the three playbooks, `ansible-lint --profile production`,
and the templates rendered with example values and checked against the node agent's and the
runner host's READMEs:

```sh
ansible-playbook -i localhost, deploy/ansible/tests/render.yml -e render_dir=/tmp/rendered
python3 -I deploy/ansible/tests/check-rendered.py /tmp/rendered
```

`check-rendered.py` checks `helper.json` and `listener.json` field by field against the agent's
README, `node-driver.json` against the runner host's, the rendered firewall against the units' own
file with the same values, the control host's command line, the opt-out of the reader's
confinement in both units and what the play takes of `doctor`'s answer (also of none), when
systemd starts the runner host again in every rendering of its unit (after a drain, a crash and a
failure, 5 seconds later and without a start limit; not after the two exit statuses of `run` for a
rejected token and for a host that another process took, whose numbers it reads from the runner
host's `src/exit.rs`), when the play's handler reloads the runner host (a host that runs, and not
after the start task started it, for each result that task can have, each state of the service,
and a play that failed before the task), the units' order and copies, the
runner host's egress options (the proxy by default, `--open-network`, `--egress-allow-public`, and what
the play refuses) and its sandbox firewall (the bridges, the ports with and without the sandbox
bridge, and an internal network of an earlier release), both firewalls with `nft -c -f` where `nft` may
check a ruleset, and the hardening's files: all switches
on, with the VMMs' profile in enforce mode, each off in turn (its lines alone gone), the master
switch off (none), the profile in complain mode (every line but `vmm-mac`), and a node below every
setting. CI's deploy job also parses the VMMs' profile with `apparmor_parser -Q -K`.

The agent tries one of these itself, at every `verify`: one empty UDP datagram from its listener
to the control host's port 9, which the node's table must refuse on the node. Where it passes, the
node's `verify` names a problem and the control host places no VM on it
(`runner/crates/tinfirm-node-agent/README.md`, "The node's own egress"). It tries nothing else, and
only as the listener's user, so the check below stays yours.

On a node, after the play, check its egress yourself, as root: each of these must time out.
The node's table drops what the node sends and answers nothing, so a time-out is the one result
that passes. A connection that is refused did not pass: the refusal is the other machine's
answer, so the node's packet left the node.

```sh
for target in <control host>/22 1.1.1.1/443 8.8.8.8/53 169.254.169.254/80; do
  timeout 3 bash -c "</dev/tcp/$target" 2>/dev/null
  case $? in
    124) echo "timed out: $target" ;;
    0) echo "REACHED $target" ;;
    *) echo "NOT A TIME-OUT (refused, or no route): $target" ;;
  esac
done
```

### Test on two machines

Ran once, on 2026-11-20, at commit `bfa9bfd`, on Ubuntu 24.04 machines: a control host
(2 vCPUs), a node (4 vCPUs, KVM) and a third machine as the management address, in one subnet.
The first runs were those of the runner host tests' stand-in agent, in an image added to the VM
image, with no model. Ten conversations with real runtimes (Claude Code and PI) and a model
followed on the same machines, among them two at once, a cancel, a control host killed during a
run and a grant withdrawn during a run. Three defects of the plays were found and are fixed here:

- After the node's firewall was loaded, the next task failed with "Timeout (12s) waiting for
  privilege escalation prompt". The firewall drops the node's DNS queries, the cloud image's own
  name was in no file, and sudo waited 10 seconds for it at every call. The role now writes the
  name into `/etc/hosts` before the firewall is enabled.
- A run that failed after the sysctl file was written left the settings unapplied for good: the
  handler that applies them runs only when the file changes. The role now applies them whenever
  the node does not have them.
- `control-host.yml` got no answer to its `verify`: Ansible turned the request, a string that
  starts with a brace, into a dictionary, and the driver got text that is not JSON. The task then
  failed in its own message instead of naming the cause. Both are fixed.

The steps, each as it ran:

1. Build the VM image on a machine with Docker that is neither of them, with the control host's
   `tinfirm-runner-host`, and compress it (above). 407 seconds on 4 vCPUs with two runtimes; the
   compressed file was 3.8 GB, not 1 GB.
2. Register a company runner host in Tinfirm and keep its token in Vault.
3. Run `control-host.yml`: it ends with the client fingerprint and "not started". 36 seconds.
4. Set the fingerprint on the node, run `sandbox-node.yml`: every template "no problem", the node's
   fingerprint. On the node: `systemctl is-active tinfirm-node-agent-{modules,firewall,helper,listener}`,
   `nft list table inet tinfirm_node`, `sysctl user.max_user_namespaces` (0). 172 seconds on a
   fresh node, most of it the image.
5. Set the node's fingerprint, run `control-host.yml`: the driver's `verify` with no problem and the
   node's free VMs, then the host **Online** in Tinfirm, its log line with `machine`.
6. Run a conversation on the host, and see a VM made and deleted on the node. Ran with the
   stand-in agent: 9 seconds from the assignment to the push.
7. Run both plays again: `changed=0` on both.
8. Replace the node's image and follow [Replace a node](#replace-a-node). Ran with a new VM in
   the node's place. With the old pin kept, the play fails at its `verify`: "the node's
   certificate does not match its pin".
9. Empty the node's `nodeSha256` and run `control-host.yml`: the play names the node as waiting,
   and with the only node out the host is stopped and `/etc/tinfirm/node-driver.json` is gone.
   Pin it again: the host starts. With one node only, "the host drains and runs again" did not run.
10. Run `control-host.yml` against a machine with Docker installed: it fails in its checks, and
    changes nothing there.

Also ran: the node rebooted (it takes SSH again after 14 seconds, with its four units and its
table), `tinfirm_sandbox_node_cloud_init: refuse` on a cloud image (the play stops before it
changes anything), the node's egress (the four targets time out), and the firewall table deleted
(the helper makes no VM, and `doctor` on the control host names the table).

Not run: the play's SSH from another address than the management address, a wrong image
checksum, a second node, an upgrade of a node, another distribution, and aarch64.

One thing to know that the plays do not change: where an earlier run left a node with its firewall
loaded and its own name in no file, give Ansible more time once:
`ANSIBLE_TIMEOUT=40 ansible-playbook … sandbox-node.yml`.

In this round the first `control-host.yml` with a pinned node started the host and reloaded it in
the same run (the unit was new, and the driver's file had changed): the host drained with no run
and started again within 5 seconds. The role no longer reloads a host that the same run started
([What the play does to the service](#what-the-play-does-to-the-service)); that change has not run
on these machines.

On 2026-11-22, at `cdf8209`, both plays ran again on a server, a control host and one node with
its hardening off (the outputs are not in this repository), and the driver's `verify` was clean.
The agent's own egress try ran there on a real node: with the node's table loaded, each `verify`
said the datagram "was refused on the node, as its firewall table drops it", and the table's
counter of what the node sends grew by one per `verify`. With the table deleted, `verify` named the
missing table and the datagram that passed. With a table of the right name whose output chain
accepts, the helper's check of the name passed and the egress try alone named the problem: a new
run waited with `RUNNER_HOST_UNHEALTHY` and that cause, and went on by itself 12 seconds after the
real table was loaded again; while the table let it pass, the control host received one empty
datagram on UDP port 9 per `verify`. With `"nodeFirewall": "not-required"`, `checked` had a line
that starts with `NOT HELD:`, and VMs were still made.

### The hardening on a node

Ran once, on 2026-11-22, at commit `7fed9a4`, on one fresh node (Ubuntu 24.04, kernel 7.0, a
cloud's image, Secure Boot off, KVM through nested virtualisation) with a control host of its own
and no Tinfirm server: the node was driven through the `node` driver's `verify` and `doctor`, and
VMs were made, reached, listed and deleted through the driver's protocol. The outputs are not in
this repository.

- **The play with its defaults**, and `tinfirm_sandbox_node_cloud_init: disable`, ran through on
  its first run; a second run, and one after a reboot, changed nothing. The node took SSH with
  sudo afterwards, with all five units active. On that image the play changed
  `user.max_user_namespaces` (58109 to 0), `kernel.unprivileged_bpf_disabled` (2 to 1),
  `kernel.io_uring_disabled` (0 to 2), `kernel.panic_on_oops` (0 to 1), `kernel.panic` (-1 to 0),
  `kernel.modules_disabled` and `kernel.kexec_load_disabled` (0 to 1), and lockdown (`none` to
  `integrity`). 19 programs lost their setuid or setgid bit, each recorded with
  `dpkg-statoverride`; `sudo` stayed as `4750 root:sudo`, and `dbus-daemon-launch-helper` as
  `4754 root:messagebus`, which others cannot run.
- **The mark.** With the defaults of that commit, `hardened: no` for `vmm-mac` alone, the profile
  being in complain mode, its default then; the other 12 lines held on the first run. With `tinfirm_sandbox_node_harden_mac: enforce`,
  `hardened: yes` with all 13 lines, with no VMM and with two running, and `doctor` said so.
- **VMs under the profile.** In both modes VMs were made, reached on their published port, listed
  and deleted, two side by side, with nothing left on the node. The profile logged nothing: no
  `ALLOWED` line in complain mode over the VMs' whole life (a command run under it by hand showed
  that the logging works), and no `DENIED` line in enforce mode, also with the guest's console on.
- **A line that stops holding.** With `kernel.io_uring_disabled` set back to 0 by hand, `verify`
  answered `hardened: no` and named the line, with no problem and the free VMs unchanged, and the
  node still made, served and deleted a VM. Set to 2 again, the next `verify` said `yes`.
- **A reboot.** `verify` answered `hardened: yes` 13 seconds after the reboot was asked. The units
  started in order (firewall, modules, hardening, helper, listener, within about 6 seconds of the
  boot), the hardening unit set kexec, lockdown and module loading again, the profile was in
  enforce mode again, and no unit failed. As root on the node, connections to the control host, to
  a public address and to two metadata or platform addresses each timed out.
- **The most days since the boot.** `tinfirm_sandbox_node_max_uptime_days: 0` is refused by the play
  before it changes anything, and by the helper, which does not start. With 1 the line held. A
  failing `max-uptime` line was not seen: the smallest value is one day.

Not shown in that round: a real conversation through a hardened VM (there was no server), a make
that fails after its VMM started, the control host reporting `hardened` to a server, a new VM
going to a hardened node first (there was one node), the host's log naming a failing line, a
second distribution or kernel, and SELinux on the Red Hat family, which is not built. The second
round, below, showed the first three.

**Under real runs.** Later on 2026-11-22, at `cdf8209`, the nodes' play ran on one node with
`tinfirm_sandbox_node_harden: true` and `tinfirm_sandbox_node_harden_mac: enforce`, with a server
and a control host (`run --executor vm --vm-driver node`). The outputs are not in this repository.

- **The play** ran through (97 tasks ok, 10 changed, none failed) and printed "The hardening mark:
  yes."; all 13 lines held, and SSH and sudo kept working. `doctor` on the control host said "node
  hardening: yes" and the isolation level "machine, hardened yes", and the server stored the
  host's level `MACHINE` with `hardened: YES`.
- **Runs through a hardened VM.** One conversation of a real agent runtime (Claude Code) with a real
  model, on a test repository at a code host, from its start to its push: it succeeded, with six
  model requests and one commit pushed. One run of the tests' stand-in agent, from its start to its
  push. Each VMM ran under the profile in enforce mode (`tinfirm-vmm (enforce)`).
- **A make that fails after its VMM started.** With the VMs' published ports dropped on the node by
  hand, a run's VM was made and its VMM started under the profile; the guest's bridge was not
  reachable, the make timed out, and the VM was deleted after about five and a half minutes.
- **No denial.** The kernel logged no `apparmor="DENIED"` line for `tinfirm-vmm` from the play
  through all these runs: the conversation's clone, file writes, commit, push and model calls, the
  stand-in run, and the failing make.
- **A line set back while the host runs.** With `kernel.io_uring_disabled` set to 0 by hand, a run
  right after succeeded and pushed, and `doctor` said "node hardening: no" and named the line. The
  control host noticed by itself: it logged that the machines that run its VMs are no longer
  hardened and that it reconnects so that the server gets a hello with the mark, and connected
  again at once. The server's stored `hardened` went from `YES` to `NO`, and the level stayed
  `MACHINE`. With the setting restored, a new hello went out and the server showed `YES` again.

So the VMMs' profile is in enforce mode by default now ([The hardening](#the-hardening)). Not shown:
a new VM going to a hardened node before an unhardened one (there was one node), the failing line in
the host's warning (the warning carries it in its field `not_hardened`, but the round's notes have
the message without its fields; `doctor` named the line), a second distribution or kernel, and
SELinux on the Red Hat family, which is not built.
