# Networks of MCP servers

A company's MCP servers often run inside a network that only a VPN reaches: an office behind OpenVPN, a lab on a NetBird network, a tailnet. The operator declares each such network, and whoever manages a company MCP server (OWNER, ADMIN) chooses, server by server, whether Tinfirm reaches it directly or through one of them. One MCP server can be behind OpenVPN, two behind NetBird, and the rest reached directly.

This page is for the operators who deploy Tinfirm. The decision behind it is [ADR-0122](https://github.com/flowtivo/tinfirm/blob/main/docs/adr/0122-networks-of-mcp-servers.md). How admins register MCP servers is in [Give agents the tools of an MCP server](../admin-guide/mcp-servers.md).

## What a network is

```
                         network namespace of the gateway
 Tinfirm server ──http──▶ ┌───────────────────────────────┐ ──VPN──▶ MCP server
 (the only caller of      │ tinfirm-egress :3128          │          10.20.3.7:443
  MCP servers)            │   + VPN client (OpenVPN, …)   │
                          └───────────────────────────────┘
```

A network is a **gateway**: a VPN client and, in the same network namespace, `tinfirm-egress`, an HTTP proxy ([its README](https://github.com/flowtivo/tinfirm/blob/main/runner/crates/tinfirm-egress/README.md)). For an MCP server that names the network, the server sends every request to the gateway: https as a `CONNECT` tunnel, so TLS stays end to end with the server's certificate checks, and http in absolute form. That covers the MCP calls, the test, the catalogue, and the Sign-in app's discovery, token and revocation requests. The server does not resolve the MCP server's name: the gateway resolves it inside the VPN, checks every address against the network's allowlist, and connects.

Each network has a namespace of its own. Two VPNs may route the same private ranges, the server's other requests (the model gateway, the trackers, other companies' systems) never take a VPN's routes, and the server needs no privilege.

## Declare a network

The server reads these variables, one group per network. `<KEY>` is the network's key in upper case.

| Variable | Meaning | Default |
|---|---|---|
| `TINFIRM_NETWORKS_<KEY>_NAME` | What admins choose the network by, at most 100 characters | required |
| `TINFIRM_NETWORKS_<KEY>_PROXY` | The gateway, `http://host:port`, without credentials, a path or a query | required |
| `TINFIRM_NETWORKS_<KEY>_COMPANIES` | The keys of the companies (`TINFIRM_COMPANIES_<KEY>_*`) that may use the network, comma-separated | empty: every company of the instance |
| `TINFIRM_NETWORKS_<KEY>_ALLOW_HTTP` | Accept `http://` MCP servers through the network. The VPN encrypts the traffic between the gateway and the network, but not between the server and the gateway, and not inside the network | `false` |

A key is 1 to 40 lower-case letters and digits, starting with a letter, like a company's key. An MCP server stores it, so **never change a key**. The server does not start with a key of another form, a declaration without a name or a proxy, or a proxy that is not `http://host:port`.

Removing a network's variables, or removing a company from its `_COMPANIES`, leaves its MCP servers in place. The server then sends them nothing ([Troubleshooting](#troubleshooting)), and **never falls back to reaching them directly**. An admin chooses another network for each one, or none.

A network declared for several companies lets every admin of those companies register any destination its allowlist holds. The companies of one instance share one operator, who vouches for their admins ([ADR-0102](https://github.com/flowtivo/tinfirm/blob/main/docs/adr/0102-companies-on-one-instance.md)); `_COMPANIES` limits a network to the companies that should use it.

## The gateway's allowlist

The gateway refuses every destination that its allowlist does not hold. Set it to the MCP servers' addresses, or their names, each with its port.

| `TINFIRM_EGRESS_*` | Helm (`networks[].gateway`) | Meaning |
|---|---|---|
| `_ALLOW` | `allow` | Ranges (`10.20.0.0/16`), addresses, names (`crm.corp.example`) and suffixes (`*.corp.example`), each with an optional `:port`. Required |
| `_DENY` | `deny` | Ranges refused whatever `allow` says. List the cluster's pod and service ranges, the nodes' network and the server's own network here. A VPN routes private ranges, and these are private too |
| `_UPSTREAM_SOCKS5` | `upstreamSocks5` | A VPN client in userspace mode: its SOCKS5 proxy, e.g. `127.0.0.1:1080` |

Whatever the lists say, the gateway always refuses:

- loopback;
- link-local addresses, which include the cloud metadata address 169.254.169.254;
- unspecified, multicast and broadcast addresses;
- the clouds' host endpoints;
- its own addresses.

A name that only a name entry allows must resolve to private addresses, so that a VPN's name cannot lead to the internet. The gateway connects to the addresses it checked, and never resolves the name again. Every entry, decision and answer is in the [README](https://github.com/flowtivo/tinfirm/blob/main/runner/crates/tinfirm-egress/README.md#entries).

**Limit the VPN identity too.** Give the gateway's VPN client an identity of its own, limited by the VPN's own access control to the MCP servers:

- OpenVPN: the server-side firewall, or the client-specific configuration;
- NetBird: an access control policy for the gateway's group;
- Tailscale: a tag with its ACL or grants.

The allowlist is a second limit, not the only one.

## Kubernetes (Helm)

`networks` in the chart's values declares the networks. For each network without its own `proxy`, the chart renders:

- a Deployment `<release>-egress-<key>` (`gateway.name` names it instead), with one replica and the `Recreate` strategy, whose pod runs your VPN client (`vpn`) and the gateway (`egress`, the image `egress.image`, by default `ghcr.io/flowtivo/tinfirm-egress` with the server's tag);
- a ClusterIP Service on port 3128;
- with `networkPolicy.enabled`, a NetworkPolicy that admits only the server's pods to port 3128, and an egress rule in the server's policy to the gateways.

Verify the gateway's image as you verify the server's ([Verify your images](verify-images.md)). The chart refuses to render:

- a network without a `name`;
- a gateway without `gateway.allow`, or without `vpn`;
- two gateways of one name (`gateway.name`), or a `gateway.name` other than the name that builds of the chart from `main` of 2026-12-11 to 2026-12-15 gave the gateway (the release's full name cut to 22 characters, then `-egress-<key>`), to keep for an upgrade: another could be the name of another object;
- `companies` that are not keys in `companies`.

`vpn` is a container spec without `name`, written as your VPN's documentation shows it. `volumes` are the pod's volumes. Keep the VPN's keys in Secrets you create: the chart never creates one.

For a gateway you run yourself, set `proxy: http://host:port`. The chart then renders no gateway, and the server's NetworkPolicy needs a rule for that gateway in `networkPolicy.egress.extra`. The chart's [`ci/networks-values.yaml`](https://github.com/flowtivo/tinfirm/blob/main/deploy/helm/tinfirm/ci/networks-values.yaml) has an example.

### OpenVPN (kernel mode)

The client needs `NET_ADMIN` and `/dev/net/tun`. Some clusters admit the device as a `hostPath` volume; others need a device plugin, or refuse it by policy. It points the namespace's resolver at the DNS the OpenVPN server pushes when its image's `up` script does so. The gateway then resolves the office's names itself.

```yaml
networks:
  - key: office
    name: Office (OpenVPN)
    gateway:
      allow: ["10.20.0.0/16:443", "*.corp.example:443"]
      deny: ["10.244.0.0/16", "10.96.0.0/12"]   # the cluster's pod and service ranges
    vpn:
      image: registry.example.com/openvpn-client:2.6@sha256:<digest>   # any image with openvpn
      args: ["--config", "/etc/openvpn/client.ovpn"]
      securityContext:
        capabilities:
          add: [NET_ADMIN]
      volumeMounts:
        - { name: openvpn, mountPath: /etc/openvpn, readOnly: true }
        - { name: tun, mountPath: /dev/net/tun }
    volumes:
      - name: openvpn
        secret:
          secretName: tinfirm-openvpn          # key client.ovpn: the profile with its key
      - name: tun
        hostPath: { path: /dev/net/tun, type: CharDevice }
```

### NetBird

NetBird's **netstack mode** (`NB_USE_NETSTACK_MODE=true`) needs no privilege. It reaches the network only through its SOCKS5 proxy on `127.0.0.1:1080` of the pod, and resolves no name for the gateway, so allow IP addresses and ranges only. In **kernel mode** (`NET_ADMIN`, `/dev/net/tun`, without `upstreamSocks5`), NetBird configures its DNS in the pod, and the gateway resolves the network's names, as with OpenVPN.

```yaml
networks:
  - key: lab
    name: Lab (NetBird)
    companies: [lab]
    gateway:
      allow: ["100.64.0.0/10:443"]
      deny: ["10.244.0.0/16", "10.96.0.0/12"]
      upstreamSocks5: 127.0.0.1:1080
    vpn:
      image: netbirdio/netbird:<version>@sha256:<digest>
      env:
        - { name: NB_USE_NETSTACK_MODE, value: "true" }
        - { name: NB_MANAGEMENT_URL, value: https://netbird.example.com }
        - name: NB_SETUP_KEY
          valueFrom: { secretKeyRef: { name: tinfirm-netbird, key: setup-key } }
```

Use a setup key of a group that an access control policy admits to the MCP servers alone. Without a volume for `/var/lib/netbird`, each restart is a new peer: use a reusable, ephemeral key, or mount a volume.

### Tailscale (userspace networking)

`tailscaled` in userspace mode needs no privilege and offers a SOCKS5 proxy. The gateway passes MagicDNS names, which only `tailscaled` resolves, to that proxy. An explicitly empty `TS_KUBE_SECRET` keeps the state in `TS_STATE_DIR`, so the pod needs no right to write a Secret.

```yaml
networks:
  - key: tailnet
    name: Tailnet
    gateway:
      allow: ["*.tail1234.ts.net:443", "100.64.0.0/10:443"]
      deny: ["10.244.0.0/16", "10.96.0.0/12"]
      upstreamSocks5: 127.0.0.1:1055
    vpn:
      image: tailscale/tailscale:<version>@sha256:<digest>
      env:
        - { name: TS_USERSPACE, value: "true" }
        - { name: TS_SOCKS5_SERVER, value: "localhost:1055" }
        - { name: TS_KUBE_SECRET, value: "" }
        - { name: TS_STATE_DIR, value: /var/lib/tailscale }
        - name: TS_AUTHKEY        # ephemeral, reusable, pre-authorized, with the gateway's tag
          valueFrom: { secretKeyRef: { name: tinfirm-tailscale, key: authkey } }
      volumeMounts:
        - { name: state, mountPath: /var/lib/tailscale }
    volumes:
      - { name: state, emptyDir: {} }
```

## Docker Compose

[`compose.networks.example.yaml`](https://github.com/flowtivo/tinfirm/blob/main/deploy/compose/compose.networks.example.yaml), in the Compose archive of each release, declares `office` (OpenVPN) and `lab` (NetBird). Its header lists the variables to set in `.env`.

```sh
docker compose -f deploy/compose/compose.yaml \
  -f deploy/compose/compose.networks.example.yaml up -d
```

Each gateway runs with `network_mode: service:<the VPN client>`, on a Compose network of its own (`egress-<key>`) shared with the server alone, and publishes no port. Never add another service to such a network. Each gateway's `TINFIRM_EGRESS_DENY` defaults to its own network's subnet; add the host's networks to it. Tailscale works the same way, with `TS_USERSPACE=true`, `TS_SOCKS5_SERVER=localhost:1055` and `TINFIRM_EGRESS_UPSTREAM_SOCKS5=127.0.0.1:1055`.

## Choose a network for an MCP server

On a company MCP server's form, **Network** lists *Directly, without a network* and the networks declared for the company (`GET /api/companies/{companyId}/networks`, OWNER and ADMIN; it names each network's key and name, never its gateway). The server's page shows *through <network>*.

- **A personal MCP server never goes through a network**, and the form offers none for it: a member could otherwise reach the company's VPN with a server of their choosing.
- **Another network is a new endpoint** ([Move a server to a new endpoint](../admin-guide/mcp-servers.md#move-a-server-to-a-new-endpoint)): the same address through another route may be another server. The change removes every account and credential on the server, and its Sign-in app. A server without accounts must first answer through the new route without a credential. The audit records `system.changed` with `network` and `previousNetwork`.
- **Signing in with OAuth** opens the server's authorization endpoint in the person's own browser, not through the gateway. An authorization server that only the VPN reaches needs the person on the VPN. A bearer token needs no browser.
- The server's page does not call a networked server *a third-party server*: it is on a network the operator declared for the company. Agents still send it what they pass to its tools.

## Troubleshooting

The test of an MCP server (its page, **Test**) shows what failed.

| What the test says | Why | What to do |
|---|---|---|
| *The gateway of the network … refused to open a connection to … (403)* | The allowlist does not hold the host and port, or the name resolves outside the allowed ranges, or into `deny` | Read the gateway's log: its line for the request names the reason. Change `allow`, or the server's base URL |
| *… refused to open a connection to … (502)* | The name does not resolve inside the VPN, or the MCP server refused the connection | Is the VPN client connected? Does the VPN's DNS reach the gateway? In netstack mode, use an IP address |
| *… refused to open a connection to … (504)* | The connection timed out | Does the VPN route the address? Does the VPN's access control admit the gateway? |
| *The gateway of the network … answered …* | An http request that the gateway refused or failed itself (`Tinfirm-Egress`) | As for the CONNECT refusals above |
| *… could not be reached through the network … : its gateway did not answer* | The server cannot reach the gateway | Is the gateway's pod running? Is the Service named in `_PROXY`? Does the server's NetworkPolicy reach it? |
| *the network … is not one the deployment declares for this server's company* | The network's variables are gone, or `_COMPANIES` no longer names the company | Declare it again, or choose another network or none on the server |
| `400 NETWORK_INVALID` | The form named a network the deployment does not declare for the company, or a network on a personal server | Choose a network that the list offers |

`kubectl -n <namespace> logs deploy/<release>-egress-<key> -c egress` shows the gateway's decisions, one line each: the client, the destination, `allowed`, `refused` or `failed`, and why. No header, body or path is logged. `-c vpn` shows the VPN client's log.
