#!/usr/bin/env python3
"""Checks what render.yml rendered against the rules of the node agent's README and the
runner host's README, and the runner host's sandbox firewall, without a target machine
(deploy/ansible/README.md, "Checks").

    python3 -I deploy/ansible/tests/check-rendered.py RENDER_DIR

It checks helper.json and listener.json field by field against the tables of
runner/crates/tinfirm-node-agent/README.md ("Configuration"), node-driver.json against
runner/README.md ("Sandbox nodes"), the rendered firewall against the units' own file with the
same values, the units' command lines and order, when systemd starts the runner host again
(its unit's restart settings against the exit statuses of `run`), when the play's handler reloads
it (a host that runs, and not after the play's own start of it), and the hardening's files for
each switch (README.md of the node agent, "The hardening mark" and "Hardening at each boot").
Where nft can check a ruleset here (as root, or in a user and network namespace of its own), it
checks both firewall files with `nft -c -f`.
"""

import ipaddress
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
UNITS = HERE.parent.parent.parent / "runner" / "crates" / "tinfirm-node-agent" / "units"
EXIT_RS = HERE.parent.parent.parent / "runner" / "crates" / "tinfirm-runner-host" / "src" / "exit.rs"
PLAIN_PATH = re.compile(r"^/[A-Za-z0-9/_.-]*$")
TEMPLATE_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
PIN = re.compile(r"^[0-9a-f]{64}$")
failures = []


def check(condition, what):
    print(("ok    " if condition else "FAIL  ") + what)
    if not condition:
        failures.append(what)


def plain(path):
    return isinstance(path, str) and bool(PLAIN_PATH.match(path)) and not any(
        part in (".", "..") for part in path.split("/")
    )


def is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def keys(obj, required, optional=()):
    return set(required) <= set(obj) <= set(required) | set(optional)


def helper(h):
    check(keys(h, ["listenerUid", "socket", "spool", "state", "maxVms", "vmUidBase", "nodeFirewall",
                   "vmmProfile", "network", "firecracker", "hardening", "templates"]),
          "helper.json: exactly the README's fields")
    check(h["vmmProfile"] in ("required", "not-required"), "helper.json: vmmProfile required or not-required")
    hd = h["hardening"]
    check(keys(hd, ["agentPort", "sshPort", "maxUptimeDays"]), "helper.json: hardening's three fields")
    check(all(is_int(hd[k]) for k in hd) and 1 <= hd["agentPort"] <= 65535 and 1 <= hd["sshPort"] <= 65535
          and 1 <= hd["maxUptimeDays"] <= 3650, "helper.json: hardening's ports 1 to 65535, maxUptimeDays 1 to 3650")
    # The role loads the node's own firewall table, so the helper requires it.
    check(h["nodeFirewall"] == "required", "helper.json: nodeFirewall required")
    check(is_int(h["listenerUid"]) and h["listenerUid"] != 0, "helper.json: listenerUid a number, not 0")
    check(is_int(h["maxVms"]) and 1 <= h["maxVms"] <= 1024, "helper.json: maxVms 1 to 1024")
    base, count = h["vmUidBase"], h["maxVms"]
    check(is_int(base) and base >= 100000 and base + count < 2**31,
          "helper.json: vmUidBase at least 100000, vmUidBase + maxVms below 2^31")
    check(not base <= h["listenerUid"] < base + count, "helper.json: listenerUid not one of the VMs' users")
    n = h["network"]
    check(keys(n, ["vmRange", "nodeAddress", "controlHost", "firstPort"]), "helper.json: network's fields")
    net = ipaddress.ip_network(n["vmRange"], strict=True)
    check(net.version == 4 and 8 <= net.prefixlen <= 29, "helper.json: vmRange A.B.C.D/P, P 8 to 29, no host bits")
    check(net.num_addresses >= 8 * count, "helper.json: vmRange holds maxVms slots of 8 addresses")
    node, control = ipaddress.IPv4Address(n["nodeAddress"]), ipaddress.IPv4Address(n["controlHost"])
    check(node != control and not node.is_loopback and not control.is_loopback
          and not node.is_unspecified and not control.is_unspecified,
          "helper.json: controlHost and nodeAddress two addresses, neither loopback nor 0.0.0.0")
    check(node not in net and control not in net, "helper.json: vmRange holds neither nodeAddress nor controlHost")
    check(is_int(n["firstPort"]) and n["firstPort"] >= 1024 and n["firstPort"] + count - 1 <= 65535,
          "helper.json: firstPort at least 1024, firstPort + maxVms - 1 at most 65535")
    f = h["firecracker"]
    check(keys(f, ["jailer", "firecracker", "chrootBase", "cgroupParent", "work"], ["guestConsole"]),
          "helper.json: firecracker's fields")
    check(Path(f["firecracker"]).name == "firecracker", "helper.json: firecracker.firecracker a file named firecracker")
    check(bool(re.match(r"^[A-Za-z0-9_-]{1,64}$", f["cgroupParent"])), "helper.json: cgroupParent one name")
    check(isinstance(f.get("guestConsole", False), bool), "helper.json: guestConsole a boolean")
    paths = [h["socket"], h["spool"], h["state"], f["jailer"], f["firecracker"], f["chrootBase"], f["work"]]
    check(h["templates"] != {}, "helper.json: at least one template")
    for name, t in h["templates"].items():
        check(bool(TEMPLATE_NAME.match(name)), f"helper.json: template name {name}")
        check(keys(t, ["vcpus", "memoryMib", "snapshotMib", "image", "kernel"], ["bridgePort", "pidsMax"]),
              f"helper.json: template {name}'s fields")
        check(all(is_int(t[k]) for k in ("vcpus", "memoryMib", "snapshotMib", "bridgePort", "pidsMax")),
              f"helper.json: template {name}'s numbers are numbers")
        check(1 <= t["vcpus"] <= 32 and 128 <= t["memoryMib"] <= 262144 and 64 <= t["snapshotMib"] <= 1048576
              and 1 <= t["pidsMax"] <= 4096 and t["bridgePort"] != 0, f"helper.json: template {name}'s ranges")
        paths += [t["image"], t["kernel"]]
    check(all(plain(p) for p in paths), "helper.json: every path absolute and plain")
    # The VMMs' AppArmor profile names the chroot base and the work directory: the helper refuses
    # vmmProfile required with others (PROFILE_CHROOT_BASE, PROFILE_WORK).
    if h["vmmProfile"] == "required":
        check(h["firecracker"]["chrootBase"] == "/srv/tinfirm-jails"
              and h["firecracker"]["work"] == "/var/lib/tinfirm-node-agent/work",
              "helper.json: vmmProfile required with the profile's chroot base and work directory")
    # The units name these paths.
    check(h["socket"] == "/run/tinfirm-node-agent-helper/helper.sock" and h["state"] == "/var/lib/tinfirm-node-agent/helper"
          and f["work"] == "/var/lib/tinfirm-node-agent/work" and f["chrootBase"] == "/srv/tinfirm-jails",
          "helper.json: the paths the helper's unit makes writable and tmpfiles.d makes")


def listener(l, h):
    check(keys(l, ["helperSocket", "spool", "state", "address"], ["tls", "socket", "peerBuild", "watchMs"]),
          "listener.json: the README's fields")
    check("tls" in l and "socket" not in l, "listener.json: tls alone (socket is the single machine's)")
    t = l["tls"]
    check(keys(t, ["listen", "controlHost", "certificate", "key", "clientSha256"]), "listener.json: tls's fields")
    check(bool(PIN.match(t["clientSha256"])), "listener.json: clientSha256 64 lower-case hex digits")
    check(t["controlHost"] == h["network"]["controlHost"], "listener.json: tls.controlHost the helper's network.controlHost")
    host, port = t["listen"].rsplit(":", 1)
    check(host == l["address"] == h["network"]["nodeAddress"], "listener.json: listen and address the node's address")
    first, last = h["network"]["firstPort"], h["network"]["firstPort"] + h["maxVms"] - 1
    check(not first <= int(port) <= last, "listener.json: the listener's port not one of the published ports")
    check(l["helperSocket"] == h["socket"] and l["spool"] == h["spool"], "listener.json: the helper's socket and spool")
    check(l["state"] == "/var/lib/tinfirm-node-agent/listener", "listener.json: the state its unit makes writable")
    check(l.get("peerBuild", "warn") in ("warn", "refuse"), "listener.json: peerBuild warn or refuse")
    check(is_int(l.get("watchMs", 1000)) and 100 <= l.get("watchMs", 1000) <= 60000, "listener.json: watchMs 100 to 60000")


def driver(d):
    check(keys(d, ["nodes"], ["peerBuild"]), "node-driver.json: nodes and peerBuild")
    check(1 <= len(d["nodes"]) <= 64, "node-driver.json: 1 to 64 nodes")
    names = [node["name"] for node in d["nodes"]]
    check(len(names) == len(set(names)), "node-driver.json: each name once")
    check(names == ["node-1", "node-2"], "node-driver.json: the pinned nodes alone, node-3 (no pin) left out")
    for node in d["nodes"]:
        check(keys(node, ["name", "address", "nodeSha256", "certificate", "key", "templates"]),
              f"node-driver.json: {node['name']}: a TLS node's fields")
        check(bool(re.match(r"^[a-z0-9-]{1,32}$", node["name"])), f"node-driver.json: {node['name']}: name")
        check(bool(PIN.match(node["nodeSha256"])), f"node-driver.json: {node['name']}: nodeSha256")
        check(bool(re.match(r"^[^:]+:[1-9][0-9]{0,4}$", node["address"])), f"node-driver.json: {node['name']}: HOST:PORT")
        check(node["templates"] and all(TEMPLATE_NAME.match(t) for t in node["templates"]),
              f"node-driver.json: {node['name']}: templates")
        check(plain(node["certificate"]) and plain(node["key"]), f"node-driver.json: {node['name']}: absolute paths")


def firewall(rendered):
    units = (UNITS / "tinfirm-node-agent.nft").read_text()
    # The template adds one line, the second, for ansible_managed.
    lines = rendered.splitlines(keepends=True)
    check(lines[1].startswith("# Ansible managed"), "firewall.nft: the ansible_managed line")
    check("".join(lines[:1] + lines[2:]) == units, "firewall.nft: the units' file, with the README's example values")


def unit_lines(text):
    return re.sub(r" *\\\n\s*", " ", text)


def units(docker, vm):
    d, v = unit_lines(docker), unit_lines(vm)
    check("--sandbox-runtime \"kata\"" in d and "docker.service" in d, "docker unit: Kata and Docker")
    exec_vm = next(line for line in v.splitlines() if line.startswith("ExecStart="))
    check("--executor vm --vm-driver node --vm-template \"sandbox-4c8g\" --vm-port 7443" in exec_vm,
          "control host unit: --executor vm --vm-driver node --vm-template --vm-port")
    for refused in ("--sandbox-runtime", "--sandbox-bridge", "--egress-proxy"):
        check(refused not in exec_vm, f"control host unit: no {refused} (refused or always on)")
    check("docker.service" not in v, "control host unit: no Docker")
    check("--vm-probe \"tcp:db.internal:5432\"" in exec_vm and "--egress-allow \"registry.npmjs.org\"" in exec_vm
          and "--sandbox-env \"TINFIRM_SANDBOX_NPM_REGISTRY=" in exec_vm and "--sandbox-docker" in exec_vm,
          "control host unit: probes, egress allowlist, sandbox settings, the agent's Docker")
    check("\n\n\n" not in v and "{" not in v.replace("${", ""), "control host unit: no Jinja left, no double blank line")


SWITCHES = ["bpf", "io_uring", "mac", "panic_on_oops", "modules", "kexec", "lockdown", "setuid", "distribution"]
# What each switch puts into the hardening's files: its sysctl settings, its field of
# hardening.json, and its line of the mark.
SETTINGS = {
    "bpf": ["kernel.unprivileged_bpf_disabled"],
    "io_uring": ["kernel.io_uring_disabled"],
    "panic_on_oops": ["kernel.panic_on_oops", "kernel.panic"],
    "distribution": ["kernel.kptr_restrict", "kernel.dmesg_restrict", "kernel.perf_event_paranoid",
                     "kernel.randomize_va_space", "fs.protected_symlinks", "fs.protected_hardlinks"],
}
HARDEN_JSON = {"modules": "modulesDisabled", "kexec": "kexecDisabled", "lockdown": "lockdown"}
MARK_LINE = {"bpf": "unprivileged-bpf", "io_uring": "io-uring", "mac": "vmm-mac", "panic_on_oops": "panic-on-oops",
             "modules": "modules-disabled", "kexec": "kexec-disabled", "lockdown": "lockdown",
             "setuid": "no-setuid", "distribution": "distribution-hardening"}
# The lines of no switch of their own: the master switch's, but user-namespaces, always set.
MASTER_LINES = ["no-docker", "listening-sockets", "max-uptime"]
# Every setting all on writes, on a node that reads as example-vars.yml says (Ubuntu's
# kernel.perf_event_paranoid = 4, which the file leaves out).
ALL_ON = {
    "kernel.unprivileged_bpf_disabled": 1, "kernel.io_uring_disabled": 2, "kernel.panic_on_oops": 1,
    "kernel.panic": 0, "kernel.kptr_restrict": 1, "kernel.dmesg_restrict": 1, "kernel.randomize_va_space": 2,
    "fs.protected_symlinks": 1, "fs.protected_hardlinks": 1,
}


def hardening_case(out, case):
    d = out / "hardening" / case
    lines = [line for line in (d / "61-tinfirm-node-hardening.conf").read_text().splitlines()
             if line and not line.startswith("#")]
    settings = {}
    for line in lines:
        key, _, value = line.partition(" = ")
        check(bool(re.match(r"^(kernel|fs)\.[a-z_]+$", key)) and value.isdigit(), f"hardening {case}: `{line}` a setting")
        settings[key] = int(value)
    harden = json.loads((d / "hardening.json").read_text())
    check(keys(harden, ["modulesDisabled", "kexecDisabled", "lockdown"])
          and isinstance(harden["modulesDisabled"], bool) and isinstance(harden["kexecDisabled"], bool)
          and harden["lockdown"] in ("integrity", "none"),
          f"hardening {case}: hardening.json exactly its three fields, as `harden` reads them")
    h = json.loads((d / "helper.json").read_text())
    helper(h)
    return settings, harden, h, json.loads((d / "derived.json").read_text())


def profile(out, case, mode):
    """The profile as the role installs it: the units' file, with complain added to its flags in
    complain mode, and the line AppArmor lists for it in that mode."""
    text = (out / "hardening" / case / "tinfirm-vmm").read_text()
    units = (UNITS / "tinfirm-vmm.apparmor").read_text()
    derived = json.loads((out / "hardening" / case / "derived.json").read_text())
    if mode == "complain":
        check(text == units.replace("flags=(attach_disconnected)", "flags=(attach_disconnected, complain)")
              and text != units, f"hardening {case}: the profile in complain mode, its flags alone changed")
    else:
        check(text == units, f"hardening {case}: the profile as the units' file, in enforce mode")
    check(derived["profile_loaded"] == f"tinfirm-vmm ({mode})", f"hardening {case}: loaded as tinfirm-vmm ({mode})")
    parser = shutil.which("apparmor_parser")
    if not parser:
        print(f"skip  apparmor_parser -Q -K ({case}): apparmor_parser is not installed")
        return
    done = subprocess.run([parser, "-Q", "-K", str(out / "hardening" / case / "tinfirm-vmm")],
                          capture_output=True, text=True, timeout=60)
    check(done.returncode == 0, f"apparmor_parser -Q -K {case}/tinfirm-vmm {done.stderr.strip()}")


def hardening(out):
    settings, harden, h, derived = hardening_case(out, "all-on")
    check(settings == ALL_ON, "hardening all on: every setting, perf_event_paranoid left at the node's stricter 4")
    check(harden == {"modulesDisabled": True, "kexecDisabled": True, "lockdown": "integrity"},
          "hardening all on: harden sets module loading, kexec and lockdown")
    # The default mode of the VMMs' profile is enforce (since 2026-11-22): installed, loaded in
    # enforce mode, required by makes, and vmm-mac required by the proof.
    check(derived["mac"] == "enforce" and h["vmmProfile"] == "required",
          "hardening all on: the VMMs' profile in enforce mode by default, vmmProfile required")
    check(h["hardening"] == {"agentPort": 7700, "sshPort": 22, "maxUptimeDays": 30},
          "hardening all on: the agent's port, SSH's and the most days since the boot")
    check(derived["pending"] == [], "hardening all on: a node that has every setting gets none applied again")
    check("apparmor" in derived["packages"], "hardening all on: AppArmor's package")
    check(all(derived["mark_lines"].values()) and len(derived["mark_lines"]) == 13,
          "hardening all on: the proof requires every line of the mark, vmm-mac too")
    profile(out, "all-on", "enforce")

    settings, harden, h, derived = hardening_case(out, "master-off")
    check(settings == {}, "hardening master off: no setting")
    check(harden == {"modulesDisabled": False, "kexecDisabled": False, "lockdown": "none"},
          "hardening master off: harden sets nothing")
    check(h["vmmProfile"] == "not-required" and "apparmor" not in derived["packages"],
          "hardening master off: vmmProfile not-required, no AppArmor package")
    check([k for k, v in derived["mark_lines"].items() if v] == ["user-namespaces"],
          "hardening master off: the proof requires user-namespaces alone")

    for switch in SWITCHES:
        settings, harden, h, derived = hardening_case(out, f"{switch}-off")
        gone = set(SETTINGS.get(switch, []))
        check(settings == {k: v for k, v in ALL_ON.items() if k not in gone},
              f"hardening {switch} off: its settings alone are gone")
        wanted = {"modulesDisabled": True, "kexecDisabled": True, "lockdown": "integrity"}
        if switch in HARDEN_JSON:
            wanted[HARDEN_JSON[switch]] = "none" if switch == "lockdown" else False
        check(harden == wanted, f"hardening {switch} off: hardening.json changes only its own field")
        mac = switch != "mac"
        check(h["vmmProfile"] == ("required" if mac else "not-required") and ("apparmor" in derived["packages"]) == mac
              and derived["mac"] == ("enforce" if mac else "off"),
              f"hardening {switch} off: AppArmor's package and vmmProfile follow the AppArmor switch alone")
        off = [k for k, v in derived["mark_lines"].items() if not v]
        check(off == [MARK_LINE[switch]],
              f"hardening {switch} off: the proof leaves out {MARK_LINE[switch]} alone")
        check((out / "hardening" / f"{switch}-off" / "tinfirm-vmm").exists() == mac,
              f"hardening {switch} off: the profile installed while AppArmor's switch is on")

    settings, harden, h, derived = hardening_case(out, "mac-off-string")
    check(derived["mac"] == "off" and h["vmmProfile"] == "not-required" and "apparmor" not in derived["packages"]
          and not (out / "hardening" / "mac-off-string" / "tinfirm-vmm").exists(),
          "hardening: \"off\" as a string is off, as false is")
    settings, harden, h, derived = hardening_case(out, "mac-complain")
    check(derived["mac"] == "complain" and h["vmmProfile"] == "not-required" and "apparmor" in derived["packages"],
          "hardening in complain mode: vmmProfile not-required, AppArmor's package")
    check([k for k, v in derived["mark_lines"].items() if not v] == ["vmm-mac"],
          "hardening in complain mode: the proof requires every line of the mark but vmm-mac")
    profile(out, "mac-complain", "complain")
    _, _, h, _ = hardening_case(out, "master-off")
    check(h["vmmProfile"] == "not-required", "hardening master off: the profile off whatever its own switch says")

    settings, harden, h, derived = hardening_case(out, "below")
    check(settings == {**ALL_ON, "kernel.panic": 10, "kernel.perf_event_paranoid": 2},
          "hardening on a node below every setting: each written, perf_event_paranoid 2, kernel.panic 10")
    check(sorted(derived["pending"]) == sorted(settings), "hardening on a node below every setting: each one applied")
    check(h["hardening"] == {"agentPort": 7700, "sshPort": 2222, "maxUptimeDays": 7},
          "hardening: helper.json's sshPort and maxUptimeDays from the role's variables")
    check(set(MASTER_LINES) <= set(derived["mark_lines"]), "hardening: the lines of the master switch are named")


def bridge_ports(out):
    """`run --sandbox-bridge-ports` in the Docker host's unit, and what checks.yml takes of the
    role's variable (runner/crates/tinfirm-runner-host/src/bridge.rs, `parse_port_range`)."""
    default = unit_lines((out / "tinfirm-runner-host.docker.service").read_text())
    ports = unit_lines((out / "tinfirm-runner-host.docker-ports.service").read_text())
    nobridge = unit_lines((out / "tinfirm-runner-host.docker-nobridge.service").read_text())
    exec_ports = next(line for line in ports.splitlines() if line.startswith("ExecStart="))
    check("--sandbox-bridge --sandbox-bridge-ports \"29400-29463\"" in default,
          "docker unit: --sandbox-bridge-ports with the role's default range, below the local ports' range")
    blank = unit_lines((out / "tinfirm-runner-host.docker-blank-ports.service").read_text())
    check("--sandbox-bridge-ports" not in blank, "docker unit: no --sandbox-bridge-ports for a range of blanks alone")
    check("--sandbox-bridge --sandbox-bridge-ports \"41000-41063\"" in exec_ports,
          "docker unit: --sandbox-bridge-ports with the range, after --sandbox-bridge")
    check("--sandbox-bridge" not in nobridge, "docker unit without the bridge: neither --sandbox-bridge nor its ports")
    judged = json.loads((out / "bridge-ports.json").read_text())
    # Without the bridge, and on a control host, the range is not used, so not checked: the role's
    # default range stays harmless there.
    wanted = {"empty": True, "range": True, "exactly-8": True, "too-small": False, "one-port": False,
              "reversed": False, "zero": False, "too-high": False, "malformed": False, "no-bridge": True, "vm": True}
    for case, ok in wanted.items():
        check(judged.get(case) is ok, f"bridge ports {case}: {'taken' if ok else 'refused'} by checks.yml")


def egress(out):
    """The egress options in the units (ADR-0119): the egress proxy is `run`'s default, and the unit
    still names --egress-proxy for a runner host of an earlier release, whose default was an open
    network; an open network is --open-network and has no allowed host; and what checks.yml takes of
    the options, as `run` refuses them."""
    start = lambda name: next(line for line in unit_lines((out / f"tinfirm-runner-host.{name}.service").read_text())
                              .splitlines() if line.startswith("ExecStart="))
    docker = start("docker")
    check("--egress-proxy --egress-allow \"registry.npmjs.org\"" in docker and "--open-network" not in docker
          and "--egress-allow-public" not in docker,
          "docker unit: the egress proxy, named for an earlier release too, with its allowed hosts")
    open_ = start("docker-open")
    check("--open-network" in open_ and "--egress-allow" not in open_ and "--egress-proxy" not in open_,
          "docker unit with an open network: --open-network, and no allowed host")
    check("--egress-allow-public" in start("docker-public") and "--egress-allow-public" in start("vm-public"),
          "docker and control host units: --egress-allow-public")
    check("--open-network" not in start("vm"), "control host unit: no --open-network")
    judged = json.loads((out / "egress.json").read_text())
    wanted = {"proxy": True, "proxy-public": True, "proxy-own-proxy": False, "open": True, "open-own-proxy": True,
              "open-allow": False, "open-public": False, "vm": True}
    for case, ok in wanted.items():
        check(judged.get(case) is ok, f"egress options {case}: {'taken' if ok else 'refused'} by checks.yml")


def sandbox_firewall(out):
    """The sandbox firewall (ADR-0119): the bridges it filters, the ports it admits, its one table, and
    the file its unit loads."""
    firewall = (out / "sandbox-firewall.nft").read_text()
    lines = firewall.splitlines()
    check(lines[0] == "#!/usr/sbin/nft -f" and lines[1].startswith("# Ansible managed"),
          "sandbox firewall: nft's file, with the ansible_managed line")
    check('define sandbox_bridges = { "tinfirm-sbx0", "docker0" }\n' in firewall,
          "sandbox firewall: the internal network's bridge and docker0")
    check("define runner_ports = { 29400-29463 }\n" in firewall,
          "sandbox firewall: the sandbox bridge's range, the role's default")
    check("table inet tinfirm_runner_host\ndelete table inet tinfirm_runner_host\n" in firewall,
          "sandbox firewall: one table of its own, replaced alone")
    rules = [line.strip() for line in firewall[firewall.index("chain input {"):].splitlines()[1:]
             if line.strip() and not line.strip().startswith("#")]
    check(rules[:5] == ["type filter hook input priority filter; policy accept;",
                        "iifname != $sandbox_bridges accept",
                        "ct state established,related accept",
                        "icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert } accept",
                        "tcp dport $runner_ports ct state new accept"]
          and rules[5].startswith("counter drop"),
          "sandbox firewall: from the bridges, answers and the runner host's ports alone, the rest dropped")
    nobridge = (out / "sandbox-firewall-nobridge.nft").read_text()
    check("define runner_ports = { 32768-60999 }\n" in nobridge,
          "sandbox firewall without the bridge: the system's range for local ports")
    older = (out / "sandbox-firewall-older-network.nft").read_text()
    check('define sandbox_bridges = { "tinfirm-sbx0", "docker0", "br-0123456789ab" }\n' in older,
          "sandbox firewall: an internal network made before ADR-0119 is named by its bridge too")
    derived = json.loads((out / "sandbox-firewall.json").read_text())
    check(derived == {"file": "/etc/tinfirm/runner-host-firewall.nft", "network": "tinfirm-sandbox-egress",
                      "bridge": "tinfirm-sbx0", "named": ""},
          "sandbox firewall: the network and the bridge of docker.rs, and no other bridge where the role made it")
    unit = (HERE.parent / "roles" / "tinfirm_runner_host" / "files" / "tinfirm-runner-host-firewall.service").read_text()
    check(f"ExecStart=/usr/sbin/nft -f {derived['file']}\n" in unit and f"ExecReload=/usr/sbin/nft -f {derived['file']}\n" in unit
          and "Before=network-pre.target shutdown.target docker.service tinfirm-runner-host.service\n" in unit,
          "sandbox firewall's unit: loads the file before the network, Docker and the runner host")


def nft_check(path):
    nft = shutil.which("nft")
    if not nft:
        print(f"skip  nft -c -f {path.name}: nft is not installed")
        return
    for argv in ([nft, "-c", "-f", str(path)], ["unshare", "-rn", nft, "-c", "-f", str(path)]):
        try:
            done = subprocess.run(argv, capture_output=True, text=True, timeout=30)
        except (OSError, subprocess.TimeoutExpired) as e:
            print(f"skip  {' '.join(argv)}: {e}")
            continue
        if done.returncode == 0:
            check(True, f"{' '.join(argv[:-1])} {path.name}")
            return
        if "Operation not permitted" in done.stderr or "unshare" in done.stderr:
            print(f"skip  {' '.join(argv)}: {done.stderr.strip()}")
            continue
        check(False, f"{' '.join(argv)}: {done.stderr.strip()}")
        return


def confinement(out):
    """The opt-out of the reader's and the fronts' confinement in the units (`run
    --allow-unconfined-reader`), what confinement.yml takes of `doctor`'s answer, and the stop's
    signal going to `run` alone (KillMode=mixed)."""
    unit = lambda name: unit_lines((out / f"tinfirm-runner-host.{name}.service").read_text())
    start = lambda name: next(line for line in unit(name).splitlines() if line.startswith("ExecStart="))
    for name in ("docker", "vm"):
        check("--allow-unconfined-reader" not in unit(name), f"{name} unit: no --allow-unconfined-reader by default")
    check("--sandbox-bridge --sandbox-bridge-ports \"29400-29463\" --allow-unconfined-reader" in start("docker-unconfined"),
          "docker unit with the opt-out: --allow-unconfined-reader, after --sandbox-bridge and its ports")
    check("--allow-unconfined-reader" not in unit("docker-nobridge-unconfined"),
          "docker unit without the bridge: no --allow-unconfined-reader (no reader, no front)")
    check("--allow-unconfined-reader" in start("vm-unconfined"), "control host unit with the opt-out: --allow-unconfined-reader")
    for name in ("docker", "vm", "docker-unconfined", "vm-unconfined"):
        check("\nKillMode=mixed\n" in unit(name), f"{name} unit: the stop's SIGTERM goes to `run` alone (KillMode=mixed)")
        check("\n\n\n" not in unit(name), f"{name} unit: no double blank line")
    judged = json.loads((out / "confinement.json").read_text())
    # Per answer of `doctor`: the lines that stop the play, whether it answered about the reader
    # and the fronts at all, and whether it is a runner host from before both. The play goes on
    # only when it answered, or is such an older one, and no line stops it.
    wanted = {"confined": (0, True, False), "reader": (1, True, False), "both": (2, True, False),
              "front-wire": (1, False, False), "allowed": (0, True, False), "other-failures": (0, False, False),
              "reader-only": (0, False, False), "no-answer": (0, False, False), "older": (0, False, True),
              "not-run": (0, False, False)}
    goes_on = {"confined", "allowed", "older"}
    for case, (refused, answered, older) in wanted.items():
        got = judged.get(case, {})
        check((got.get("refused"), got.get("answered"), got.get("older")) == (refused, answered, older),
              f"doctor's answer {case}: {refused} line(s) that stop the play, answered {answered}, older {older}")
        check(((got.get("answered") or got.get("older")) and got.get("refused") == 0) == (case in goes_on),
              f"doctor's answer {case}: the play {'goes on' if case in goes_on else 'stops'}")


def restart(out):
    """When systemd starts the runner host again, in every rendering of its unit: after a drain
    (SIGHUP, `run` exits 0), a crash and any other failure (1), 5 seconds later and without an
    end; and not after the two statuses `run` exits with when only a change on the machine cures
    what the server said, a rejected token and a host that another process took
    (runner/crates/tinfirm-runner-host/src/exit.rs), which leave the unit `failed`. The unit's
    numbers are the binary's."""
    statuses = {name: int(value) for name, value
                in re.findall(r"^pub const ([A-Z]+): u8 = (\d+);$", EXIT_RS.read_text(), re.M)}
    check(set(statuses) == {"FAILURE", "REPLACED", "REJECTED"} and statuses.get("FAILURE") == 1
          and len(set(statuses.values())) == 3 and 0 not in statuses.values(),
          "exit.rs: three statuses of `run`, FAILURE (1), REPLACED and REJECTED, none of them 0")
    stops = sorted(statuses.get(name, -1) for name in ("REPLACED", "REJECTED"))
    rendered = sorted(out.glob("tinfirm-runner-host.*.service"))
    check({"tinfirm-runner-host.docker.service", "tinfirm-runner-host.vm.service"} <= {path.name for path in rendered},
          "the runner host's unit is rendered for a Docker host and for a control host")
    for path in rendered:
        name = path.name[len("tinfirm-runner-host."):-len(".service")]
        settings = [line.split("=", 1) for line in unit_lines(path.read_text()).splitlines()
                    if "=" in line and not line.startswith("#")]
        value = lambda key: [v for k, v in settings if k == key]
        check(value("ExecReload") == ["/bin/kill -HUP $MAINPID"] and value("Restart") == ["always"]
              and value("RestartSec") == ["5"]
              and not any(k.startswith("StartLimit") or k in ("RestartSteps", "RestartMaxDelaySec") for k, _ in settings),
              f"{name} unit: a drain (SIGHUP, exit 0), a crash and a failure start it again after 5 s, without a limit")
        prevented = [sorted(int(s) if s.isdigit() else -1 for s in v.split()) for v in value("RestartPreventExitStatus")]
        check(prevented == [stops] and not value("SuccessExitStatus") and not value("RestartForceExitStatus"),
              f"{name} unit: not started again after `run`'s statuses {stops[0]} and {stops[1]} "
              "(RestartPreventExitStatus, the numbers of exit.rs), and failed then")


def task(path, name):
    """The lines of the task or handler of that name in a file of tasks, without its comments:
    one of the file's own items, not a task inside a block."""
    items = [item for item in re.split(r"^- ", path.read_text(), flags=re.M) if item.startswith(f"name: {name}\n")]
    return [line.strip() for line in items[0].splitlines() if not line.lstrip().startswith("#")] if len(items) == 1 else []


def reload(out):
    """When the play's handler reloads the runner host (SIGHUP, a drain): a host that runs when the
    handlers run, and that service.yml's start task did not start in this play. A service that
    the task started runs what is installed now; one that does not run is left as it is, since
    `reloaded` would start it, which is the start task's business alone; one between two starts
    cannot be reloaded. What the handler takes of the task's result and of the state it reads
    (vars/main.yml, `_tinfirm_runner_host_started_now` and `_tinfirm_runner_host_reload`), for
    results as systemd_service gives them, and the names that tie the tasks, the values and the
    handlers together: a name that no longer matches is an undefined value, which reads as "not
    started" or "not running" and changes what the play does without a failure."""
    judged = json.loads((out / "reload.json").read_text())
    # Per case: whether the start task started the service, and whether the handler reloads it.
    wanted = {"stopped": (True, False), "failed": (True, False), "stopping": (True, False),
              "started-and-ended": (True, False), "running": (False, True), "running-not-enabled": (False, True),
              "running-and-ended": (False, False), "between-starts": (False, False),
              "between-starts-not-enabled": (False, False), "start-failed": (False, False),
              "not-run-running": (False, True), "not-run-stopped": (False, False), "not-run-failed": (False, False),
              "not-run-between-starts": (False, False), "not-run-no-unit": (False, False),
              "not-run-no-state": (False, False)}
    check(set(judged) == set(wanted), "reload: every case of the start task's result and the service's state is judged")
    for case, (started, reloads) in wanted.items():
        got = judged.get(case, {})
        check((got.get("started"), got.get("reload")) == (started, reloads),
              f"reload {case}: the start task {'started the service' if started else 'did not start the service'}, "
              f"the handler {'reloads it' if reloads else 'leaves it alone'}")
    role = HERE.parent / "roles" / "tinfirm_runner_host"
    check("register: _tinfirm_runner_host_start" in task(role / "tasks" / "service.yml", "Start the runner host"),
          "service.yml: the start task's result is kept under the name the handler's value reads")
    handlers = (role / "handlers" / "main.yml").read_text()
    state = task(role / "handlers" / "main.yml", "Read the runner host's state")
    handler = task(role / "handlers" / "main.yml", "Reload the runner host")
    check("listen: Reload the runner host" in state and "register: _tinfirm_runner_host_service" in state
          and not any(line.startswith(("state:", "enabled:", "when:")) for line in state),
          "handlers: the service's state is read whenever the reload is notified, and only read")
    check(0 <= handlers.find("\n- name: Read the runner host's state\n") < handlers.find("\n- name: Reload the runner host\n"),
          "handlers: the state is read before the reload, in the file's order")
    check("state: reloaded" in handler and "when: _tinfirm_runner_host_reload | bool" in handler,
          "handlers: the reload only where the value says so")


def node_checks(out):
    """What the sandbox node's checks.yml takes of the play's SSH connection, against the one
    connection its firewall admits, and which setuid programs hardening.yml strips: every one
    the scan found but sudo, under its name and under the name of the file it is."""
    judged = json.loads((out / "node-checks.json").read_text())
    for case, admitted in {"admitted": True, "admitted-with-a-newline": True, "another-client": False,
                           "another-address-of-the-node": False, "another-port": False, "malformed": False}.items():
        check(judged.get("ssh " + case) is admitted,
              f"SSH connection {case}: {'admitted' if admitted else 'the play stops before the firewall loads'}")
    strips = {"a-file": ("/usr/bin/sudo", ["/usr/bin/su", "/usr/bin/passwd"]),
              "a-link": ("/usr/lib/cargo/bin/sudo", ["/usr/bin/su", "/usr/bin/sudo.ws"]),
              "absent": ("/usr/bin/sudo", ["/usr/bin/su"])}
    for case, (sudo, strip) in strips.items():
        got = judged.get("strip " + case, {})
        check(got.get("sudo") == sudo and got.get("strip") == strip,
              f"setuid strip with sudo {case}: sudo is {sudo}, and it keeps its bit")


def main():
    out = Path(sys.argv[1])
    h = json.loads((out / "helper.json").read_text())
    helper(h)
    listener(json.loads((out / "listener.json").read_text()), h)
    driver(json.loads((out / "node-driver.json").read_text()))
    derived = json.loads((out / "derived.json").read_text())
    check(derived["nodes_unpinned"] == ["node-3"] and derived["nodes_pinned"] == ["node-1", "node-2"],
          "the play names node-3 as waiting, and pins node-1 and node-2")
    check(derived["units"] == ["tinfirm-node-agent-modules.service", "tinfirm-node-agent-firewall.service",
                               "tinfirm-node-agent-hardening.service", "tinfirm-node-agent-helper.service",
                               "tinfirm-node-agent-listener.service"],
          "the units in their order: modules, firewall, hardening, helper, listener")
    for unit in derived["units"]:
        check((HERE.parent / "roles" / "tinfirm_sandbox_node" / "files" / unit).read_text()
              == (UNITS / unit).read_text(), f"files/{unit}: a copy of the agent's unit")
    hardening(out)
    firewall((out / "firewall.nft").read_text())
    one = (out / "firewall-one-vm-static.nft").read_text()
    check("define published_ports = 20000\n" in one and "udp sport 67" not in one,
          "firewall for one VM and a static address: one port, no DHCP rules")
    check("define ssh_port = 2222\n" in one and "define ssh_port = 22\n" in (out / "firewall.nft").read_text(),
          "firewall: ssh_port from tinfirm_sandbox_node_ssh_port, 22 by default")
    dropin = (out / "listener-control-host.conf").read_text()
    check("\n[Service]\nIPAddressAllow=10.0.0.5\n" in dropin, "listener's drop-in: IPAddressAllow the control host")
    units((out / "tinfirm-runner-host.docker.service").read_text(), (out / "tinfirm-runner-host.vm.service").read_text())
    bridge_ports(out)
    egress(out)
    sandbox_firewall(out)
    confinement(out)
    restart(out)
    reload(out)
    node_checks(out)
    for name in ("firewall.nft", "firewall-one-vm-static.nft", "sandbox-firewall.nft",
                 "sandbox-firewall-nobridge.nft", "sandbox-firewall-older-network.nft"):
        nft_check(out / name)
    print(f"\n{len(failures)} failed" if failures else "\nall passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
