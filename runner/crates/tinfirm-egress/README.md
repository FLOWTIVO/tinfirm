# tinfirm-egress

The egress gateway of a network of MCP servers. The Tinfirm server calls a company's MCP servers over HTTP(S). An operator declares networks (an OpenVPN, a NetBird or a Tailscale network), and an admin chooses per MCP server whether the server reaches it directly or through one of them. A network is a gateway: a container or a pod that runs the VPN client and, in the same network namespace, this proxy. The server's HTTP client reaches the network through the gateway as an HTTP proxy: `CONNECT` for https, requests in absolute form for http.

The server does not resolve the names of such MCP servers: a VPN's names (Tailscale's MagicDNS, a company's internal zone) often resolve only inside the VPN. The gateway is where the destination is checked. It refuses everything that is not one of the network's allowed destinations, so it cannot be used to reach the cluster, the cloud's metadata service, loopback, itself or the internet.

It is a binary of its own, under the MIT licence like the rest of `runner/` outside `ee/`. It links no other crate of the workspace. Its image is the stage `egress` of [`deploy/release/runner-musl.Dockerfile`](../../../deploy/release/runner-musl.Dockerfile): the static binary alone, on `scratch`, published as `ghcr.io/flowtivo/tinfirm-egress` (`sha-<sha>` and `main` from main, `v<version>` with each release, signed like the server's) and the default image of the Helm chart's gateways. A release carries no archive of the binary: use the image, or build it ([Build](#build)). Why it exists, and how the server uses it: [ADR-0122](../../../docs/adr/0122-networks-of-mcp-servers.md).

## Trust model

- **The proxy has no authentication.** Whoever reaches its port can use the network's allowlist. Only the Tinfirm server may reach it: a Kubernetes NetworkPolicy that admits the server's pods alone to port 3128, or a Compose network that only the server and the gateway are on. Never publish the port on a host.
- **The gateway's identity in the VPN reaches only the MCP servers.** Limit it with the VPN's own access control: OpenVPN's server-side firewall or client-specific configuration, NetBird's access control policies, a Tailscale tag with its ACL or grants. The gateway's allowlist is a second limit, not the only one.
- **What the gateway refuses, whatever the allowlist says** ([The guard](#the-guard)): loopback, link-local (with the cloud metadata address 169.254.169.254), unspecified and multicast addresses, the broadcast address, the cloud host endpoints, every `--deny` range and the gateway's own addresses.
- **Put the cluster's ranges in `--deny`.** A VPN routes private ranges, and the cluster's pod and service ranges are private too: a name entry admits any private address, and a wide range entry may overlap them. `--deny` takes the pod and service ranges, the node network and the server's own network.
- **Nothing is decrypted or inspected.** A tunnel is bytes. The allowlist limits where data goes, not what it is.
- **Every answer the gateway makes itself carries the header `Tinfirm-Egress`**, and a forwarded answer loses any such header that its server sent ([Answers](#answers)). A client tells the gateway's `403` from the MCP server's own by it.

## Commands

| Command | What it does |
|---|---|
| `tinfirm-egress serve [OPTIONS]` | Runs the proxy. The default when no subcommand is given: `tinfirm-egress --allow 10.0.0.0/8` serves too. |
| `tinfirm-egress check [--url URL]` | Asks a running gateway's `/healthz` with a timeout of 3 s, and exits 0 when it answers `200`, 1 otherwise, with the reason on stderr. Without `--url` (or `TINFIRM_EGRESS_CHECK_URL`) it asks the gateway that `--listen` (`TINFIRM_EGRESS_LISTEN`) describes, on loopback when that is every address: `http://127.0.0.1:3128/healthz` by default. The image's `HEALTHCHECK` runs it, and so can a Kubernetes exec probe; no curl is needed. |

## Options of `serve`

Each option also comes from its environment variable. A list is comma-separated in the variable; on the command line the option repeats, or takes a comma-separated list. Empty items are ignored.

| Option | Variable | Default | Meaning |
|---|---|---|---|
| `--listen ADDRESS:PORT` | `TINFIRM_EGRESS_LISTEN` | `0.0.0.0:3128` | Where the proxy listens. |
| `--allow ENTRY` | `TINFIRM_EGRESS_ALLOW` | none; at least one | What the network holds ([Entries](#entries)). |
| `--deny CIDR` | `TINFIRM_EGRESS_DENY` | none | Ranges that are refused whatever `--allow` says: the cluster's pod and service ranges, the server's own network. A range as in `--allow`, without a port. |
| `--upstream-socks5 HOST:PORT` | `TINFIRM_EGRESS_UPSTREAM_SOCKS5` | none | A SOCKS5 proxy, without authentication, that every connection goes through: the VPN client's in userspace mode ([SOCKS5](#a-vpn-client-in-userspace-mode-socks5)). IPv6 in brackets. |
| `--connect-timeout SECONDS` | `TINFIRM_EGRESS_CONNECT_TIMEOUT` | `10` | The time to resolve a name, and to open a connection to one address (through the SOCKS5 proxy: the whole exchange with it). 1 to 3600. |
| `--idle-timeout SECONDS` | `TINFIRM_EGRESS_IDLE_TIMEOUT` | `300` | A tunnel, or a forwarded exchange, that passes no bytes in either direction for this long is closed. A forwarded request whose answer does not start in this time gets `504`. 1 to 86400. |
| `--max-connections N` | `TINFIRM_EGRESS_MAX_CONNECTIONS` | `256` | Client connections served at a time, tunnels included. Further clients are not refused: they wait in the listen queue until a connection ends, and the log warns that every slot is in use. 1 to 65536. |
| `--log-format json\|text` | `TINFIRM_EGRESS_LOG_FORMAT` | `json` | The log's format, on stderr. `RUST_LOG` filters it (default `info`). |

An entry that does not parse stops the start, and the message names it. A client connection may stay idle between two requests for 30 s, and has 30 s to send a request's head.

### Entries

| Entry | Matches |
|---|---|
| `10.20.0.0/16`, `100.64.0.0/10`, `fd7a:115c:a1e0::/48` | An IPv4 or IPv6 range. The bits after the prefix must be zero. |
| `10.20.30.40`, `fd00::7` | One address (`/32`, `/128`). |
| `crm.corp.example` | This name only, ignoring ASCII case and a trailing dot. |
| `*.corp.example` | Every name that ends in `.corp.example`, with one or more labels before it; not `corp.example` itself. |
| any of them with `:PORT` | The same, on that port only: `10.20.0.0/16:443`, `crm.corp.example:8443`, `*.corp.example:443`, `[fd00::/8]:443` (IPv6 in brackets when a port follows). Without a port, an entry allows every port, 1 to 65535. |

There is no other wildcard than a leading `*.`, and no `*` alone. A name whose last label is a number (`10.1`, `0x7f.1`) is refused: resolvers read such names as IPv4 addresses. An IPv4-mapped IPv6 range is written as IPv4.

## Decisions

For a destination `host:port`, from a `CONNECT` or from the URL of a plain http request:

1. Port 0 is refused. A host that is an IP literal (IPv4, or IPv6 in brackets) is its address; an IPv4-mapped IPv6 address is its IPv4 address. Any other host must be a DNS name (`400` otherwise).
2. **An IP literal** must pass [the guard](#the-guard), and a range entry whose port matches (or that has none) must hold it. A name entry never allows an address.
3. **A name** is allowed when a name or suffix entry with a matching port matches it, or when every address it resolves to is held by a range entry with a matching port. A name that no entry of either kind could allow is refused before any lookup.
4. The gateway resolves the name itself, in its own network namespace: the resolver of its container (`/etc/resolv.conf`, `/etc/hosts`), which a VPN client in kernel mode points at the VPN's DNS. A name that does not resolve gets `502` with `cannot be resolved`. Every address must pass the guard. A name that only a name or suffix entry allows must resolve to private addresses (RFC 1918, 100.64.0.0/10, fc00::/7) or to addresses that a range entry holds, whatever that entry's port: a VPN name that resolves to a public address is refused, as its traffic would leave the VPN.
5. The gateway connects to the checked addresses, in the resolver's order, and never resolves the name again: a second DNS answer cannot lead elsewhere. It tries at most the first four, each for the connect timeout, so that a DNS answer with many addresses that do not answer cannot hold a connection for long.

Each decision is logged once, at `info`: the client, the method, the destination, the outcome (`allowed`, `refused` or `failed`), and either the address connected to and whether it went `direct` or through `socks5`, or the status and the reason. No header, no body and no path of a request is logged.

### The guard

The guard applies to every IP literal and to every address a name resolves to.

| Refused | Ranges |
|---|---|
| Always | Loopback (127.0.0.0/8, ::1); link-local (169.254.0.0/16, with the cloud metadata address 169.254.169.254, and fe80::/10); unspecified (0.0.0.0/8, ::); multicast (224.0.0.0/4, ff00::/8); the broadcast address 255.255.255.255; the cloud host endpoints outside those ranges: Azure's wire server 168.63.129.16, Alibaba Cloud's metadata 100.100.100.200 and AWS's IPv6 metadata fd00:ec2::254; every `--deny` range; the gateway's listen address when it is a specific one; any other address of the gateway's network namespace (an address a socket can be bound to). |
| Unless a range entry holds the address | The special-use ranges, which no internet host is in and a private network may route: 192.0.0.0/24, 192.0.2.0/24, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 240.0.0.0/4, 2001:db8::/32, 100::/64, 64:ff9b:1::/48, and the deprecated IPv4-compatible addresses (::/96). An operator whose VPN routes such a range names it in `--allow`. |

An address that embeds an IPv4 address for a translator or a relay to reach is checked as that IPv4 address too: NAT64's 64:ff9b::/96, 6to4's 2002::/16 and Teredo's 2001::/32. The list is the server's `AddressGuard` without the private ranges, which are what a VPN routes.

With `ip_nonlocal_bind` on in the gateway's network namespace, every address can be bound, and the gateway cannot tell its own addresses: it sees that at its start (a documentation address binds), logs a warning, and for that address family refuses only its listen address and `--deny`.

### A VPN client in userspace mode (SOCKS5)

With `--upstream-socks5`, every connection goes through that SOCKS5 proxy (RFC 1928, no authentication).

- An IP literal goes to the proxy as its address, after the checks.
- The gateway first resolves a name itself. When it resolves, the same checks apply, and the gateway asks the proxy for the checked addresses, in order, at most the first four.
- When a name does not resolve here and a name or suffix entry allows it, the gateway passes the **name** to the proxy, which resolves it: a userspace VPN client resolves the VPN's own names (Tailscale's MagicDNS). The gateway then checks no address: range entries cannot apply to such a name, and the VPN's access control is what limits it.
- A name that does not resolve here and that only a range entry could allow gets `502`.

## Answers

| Status | When | `Tinfirm-Egress` |
|---|---|---|
| `200 Connection established` | A `CONNECT` was allowed and connected; the bytes follow. | none |
| The destination's | A plain http request was forwarded. The answer comes back as the server sent it, without its hop-by-hop headers and without any `Tinfirm-Egress` header. | removed |
| `200` | `GET` or `HEAD` `/healthz` in origin form. Text `ok`. | `ok` |
| `400` | A request that is no proxy request (origin form, other than `/healthz`), a `CONNECT` without a port, a destination with a user name, a host that is not a host name, an `https://` URL in absolute form (https goes through `CONNECT`). | the reason |
| `403` | The rules or the guard refuse the destination. | the reason |
| `405` | `/healthz` with another method than `GET` or `HEAD`. | `method not allowed` |
| `502` | The name cannot be resolved; the destination refused the connection or cannot be reached; the SOCKS5 proxy failed or refused; the forwarded exchange failed. | the reason |
| `504` | The connection (or the SOCKS5 exchange) timed out; a forwarded request got no answer within the idle timeout. | the reason |

The gateway's own answers are `text/plain`. A `403` reads `tinfirm-egress: <host>:<port> is not allowed on this network (<reason>)`, and the header holds the reason alone, for example `no entry allows it`, `port 0 is never allowed`, `169.254.169.254 is a link-local address` or `it resolves to 93.184.216.34, a public address outside this network's ranges`. Another answer reads `tinfirm-egress: <host>:<port>: <reason>`, for example `cannot be resolved`, `connection refused` or `connection timed out`. The gateway never answers `503`: a client beyond `--max-connections` waits.

A forwarded request goes in origin form, with the `Host` of the URL (not the client's own `Host` header), and without `Connection` and the headers it names, `Keep-Alive`, `Proxy-Connection`, `Proxy-Authorization`, `Proxy-Authenticate`, `TE`, `Trailer` and `Upgrade`; hyper frames the body again (`Transfer-Encoding`). The answer loses the same headers.

## Examples beside a VPN client

The gateway shares the VPN client's network namespace. In Compose, that is `network_mode: service:<the client>`: the gateway then also shares the client's `/etc/resolv.conf`, and the server reaches it at the client's service name, `http://vpn:3128`. In Kubernetes, the two are containers of one pod, and a NetworkPolicy admits only the server's pods to port 3128. In each example, `172.30.0.0/16` stands for the Compose network of the server, and the `--deny` of a cluster lists its pod and service ranges.

### OpenVPN (kernel mode)

The client needs `NET_ADMIN` and `/dev/net/tun`. Names resolve through the DNS that the OpenVPN server pushes, once the client's `up` script writes it into `/etc/resolv.conf`.

```yaml
services:
  vpn:
    image: example/openvpn-client          # any image with the OpenVPN client
    command: ["openvpn", "--config", "/etc/openvpn/client.ovpn"]
    cap_add: [NET_ADMIN]
    devices: ["/dev/net/tun"]
    volumes: ["./client.ovpn:/etc/openvpn/client.ovpn:ro"]
    networks: [tinfirm]
  egress:
    image: tinfirm-egress:local
    network_mode: service:vpn
    environment:
      TINFIRM_EGRESS_ALLOW: "10.20.0.0/16:443,*.corp.example:443"
      TINFIRM_EGRESS_DENY: "172.30.0.0/16"
```

### NetBird

In kernel mode (`NET_ADMIN`, `/dev/net/tun`), NetBird configures its DNS in the container, and the gateway resolves the network's names itself, as with OpenVPN. In netstack mode NetBird needs no privileges, but it reaches the network only through its SOCKS5 proxy on `127.0.0.1:1080`, and it has no DNS there: allow IP addresses and ranges only.

```yaml
services:
  vpn:
    image: netbirdio/netbird
    environment:
      NB_SETUP_KEY: ${NB_SETUP_KEY}
      NB_MANAGEMENT_URL: https://netbird.example.com
      NB_USE_NETSTACK_MODE: "true"
    networks: [tinfirm]
  egress:
    image: tinfirm-egress:local
    network_mode: service:vpn
    environment:
      TINFIRM_EGRESS_ALLOW: "100.64.0.0/10:443"
      TINFIRM_EGRESS_DENY: "172.30.0.0/16"
      TINFIRM_EGRESS_UPSTREAM_SOCKS5: "127.0.0.1:1080"
```

### Tailscale (userspace networking)

`tailscaled` in userspace mode needs no privileges and offers a SOCKS5 proxy (`--socks5-server=localhost:1055`). The gateway passes the MagicDNS names that do not resolve locally to it, and `tailscaled` resolves them.

```yaml
services:
  vpn:
    image: tailscale/tailscale
    environment:
      TS_AUTHKEY: ${TS_AUTHKEY}              # a key of a tag that the tailnet's ACL limits
      TS_USERSPACE: "true"
      TS_SOCKS5_SERVER: localhost:1055
      TS_STATE_DIR: /var/lib/tailscale
    volumes: ["tailscale:/var/lib/tailscale"]
    networks: [tinfirm]
  egress:
    image: tinfirm-egress:local
    network_mode: service:vpn
    environment:
      TINFIRM_EGRESS_ALLOW: "*.tail1234.ts.net:443,100.64.0.0/10:443,fd7a:115c:a1e0::/48"
      TINFIRM_EGRESS_DENY: "172.30.0.0/16"
      TINFIRM_EGRESS_UPSTREAM_SOCKS5: "127.0.0.1:1055"
```

## Build

The image, from the repository root:

```sh
docker build -f deploy/release/runner-musl.Dockerfile --target egress -t tinfirm-egress:local .
docker run --rm tinfirm-egress:local --help
```

It runs as the user 10001, exposes 3128, and its `HEALTHCHECK` is `tinfirm-egress check`. `/licenses/` holds `LICENSE` and `THIRD-PARTY-runner.txt`, the licences of the workspace's crates, of which the gateway uses a part.

The binary, and the tests, from `runner/`:

```sh
cargo build --release -p tinfirm-egress
cargo test -p tinfirm-egress
```

The tests start the gateway in-process with a guard that lets it reach loopback, where their stub servers listen (an HTTP server, an echo server and a SOCKS5 proxy). No option of the command line leads to that guard. The gateway listens on 127.0.0.2 in the tests, so they need Linux's loopback aliases.
