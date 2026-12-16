//! The decision for a destination: whether the gateway connects to it, and to which addresses.
//!
//! The rules, in order:
//!
//! 1. Port 0 is refused. A host that is an IP literal (IPv4, or IPv6 in brackets) is its
//!    address; any other host must be a DNS name.
//! 2. An IP literal passes the guard ([`crate::guard`]) and must be held by an `--allow` range
//!    whose port matches (or that has none).
//! 3. A name is allowed when a name or suffix entry with a matching port matches it, or when
//!    every address it resolves to is held by an `--allow` range with a matching port. A name
//!    that neither kind of entry could allow is refused before it is looked up.
//! 4. The gateway resolves the name itself, in its own network namespace (whose DNS is the
//!    VPN's). Every address must pass the guard. A name that only a name or suffix entry
//!    allows must resolve to private addresses (RFC 1918, 100.64.0.0/10, fc00::/7) or to
//!    addresses an `--allow` range holds: a VPN name that resolves to a public address is
//!    refused, as its traffic would leave the VPN.
//! 5. The gateway connects to the checked addresses, in order, and never resolves the name
//!    again, so a second DNS answer cannot lead elsewhere.
//!
//! With an upstream SOCKS5 proxy, a name that does not resolve here and that a name or suffix
//! entry allows goes to the proxy as a name ([`Route::Name`]): a VPN client in userspace mode
//! resolves the VPN's own names itself. Ranges cannot be checked for it.

use std::future::Future;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use hyper::StatusCode;

use crate::entry::{Cidr, Entry, check_name, normalize_name};
use crate::guard::{self, Guard, OwnAddresses};

/// Why the gateway does not connect a client: the status, a short reason (the
/// `Tinfirm-Egress` header) and the destination, when it is known.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Refusal {
    pub status: StatusCode,
    pub reason: String,
    pub destination: Option<String>,
}

impl Refusal {
    pub(crate) fn new(status: StatusCode, reason: impl Into<String>) -> Refusal {
        Refusal {
            status,
            reason: reason.into(),
            destination: None,
        }
    }

    /// The refusal for `target`.
    pub(crate) fn at(mut self, target: &Target) -> Refusal {
        self.destination = Some(target.label());
        self
    }

    /// The text of the answer.
    pub(crate) fn body(&self) -> String {
        match (&self.destination, self.status) {
            (Some(destination), StatusCode::FORBIDDEN) => format!(
                "tinfirm-egress: {destination} is not allowed on this network ({})\n",
                self.reason
            ),
            (Some(destination), _) => format!("tinfirm-egress: {destination}: {}\n", self.reason),
            (None, _) => format!("tinfirm-egress: {}\n", self.reason),
        }
    }

    /// The outcome in the log: a destination the rules refuse, or one that could not be
    /// reached.
    pub(crate) fn outcome(&self) -> &'static str {
        if self.status.is_client_error() {
            "refused"
        } else {
            "failed"
        }
    }
}

/// A destination's host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Host {
    /// An IP literal, IPv4-mapped addresses as IPv4.
    Ip(IpAddr),
    /// A DNS name: lowercase, without a trailing dot.
    Name(String),
}

/// Where a client asks to go.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Target {
    pub host: Host,
    pub port: u16,
}

impl Target {
    /// Reads the host of a request's authority (`[` `]` around IPv6). A host that is neither
    /// an IP literal nor a DNS name is a `400`.
    pub(crate) fn parse(host: &str, port: u16) -> Result<Target, Refusal> {
        let ip = match host.strip_prefix('[') {
            Some(inner) => Some(
                inner
                    .strip_suffix(']')
                    .and_then(|inner| inner.parse::<Ipv6Addr>().ok())
                    .map(IpAddr::V6)
                    .ok_or_else(|| Refusal::new(StatusCode::BAD_REQUEST, "not a host name"))?,
            ),
            None => host
                .parse::<Ipv4Addr>()
                .map(IpAddr::V4)
                .or_else(|_| host.parse::<Ipv6Addr>().map(IpAddr::V6))
                .ok(),
        };
        let host = match ip {
            Some(ip) => Host::Ip(ip.to_canonical()),
            None => {
                let name = normalize_name(host);
                check_name(&name)
                    .map_err(|_| Refusal::new(StatusCode::BAD_REQUEST, "not a host name"))?;
                Host::Name(name)
            }
        };
        Ok(Target { host, port })
    }

    /// `host:port`, with IPv6 in brackets.
    pub(crate) fn label(&self) -> String {
        match &self.host {
            Host::Ip(IpAddr::V6(ip)) => format!("[{ip}]:{}", self.port),
            Host::Ip(IpAddr::V4(ip)) => format!("{ip}:{}", self.port),
            Host::Name(name) => format!("{name}:{}", self.port),
        }
    }
}

/// What the gateway connects to for an allowed destination.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Route {
    /// These checked addresses, tried in order.
    Addresses(Vec<SocketAddr>),
    /// This name, which the upstream SOCKS5 proxy resolves: it did not resolve here, and a
    /// name or suffix entry allows it.
    Name(String, u16),
}

/// A gateway's rules: its entries, its guard and its own addresses.
#[derive(Debug, Clone)]
pub(crate) struct Rules {
    allow: Vec<Entry>,
    /// Every `--allow` range, whatever its port: what opens a special-use address, and the
    /// addresses beside the private ones that a name of a name entry may resolve to.
    ranges: Vec<Cidr>,
    deny: Vec<Cidr>,
    guard: Guard,
    /// The listen address, when it is a specific one.
    listen: Option<IpAddr>,
    own: OwnAddresses,
}

impl Rules {
    pub(crate) fn new(
        allow: Vec<Entry>,
        deny: Vec<Cidr>,
        guard: Guard,
        listen: Option<IpAddr>,
    ) -> Rules {
        let ranges = allow.iter().filter_map(Entry::range).copied().collect();
        Rules {
            allow,
            ranges,
            deny,
            guard,
            listen: listen.map(|ip| ip.to_canonical()),
            own: OwnAddresses::probe(),
        }
    }

    /// The families for which the gateway cannot tell its own addresses (IPv4, IPv6).
    pub(crate) fn own_addresses_unknown(&self) -> (bool, bool) {
        self.own.unreliable()
    }

    /// Why the guard refuses `ip`, as "is …" follows it, or `None`.
    pub(crate) fn guarded(&self, ip: IpAddr) -> Option<&'static str> {
        let ip = ip.to_canonical();
        if let Some(why) = guard::never(ip, self.guard.permits_local()) {
            return Some(why);
        }
        let embedded = match ip {
            IpAddr::V6(v6) => guard::embedded_ipv4(v6).map(IpAddr::V4),
            IpAddr::V4(_) => None,
        };
        let forms = || std::iter::once(ip).chain(embedded);
        if forms().any(|form| guard::in_any(form, &self.deny)) {
            return Some("an address of --deny");
        }
        if forms().any(|form| Some(form) == self.listen) {
            return Some("the gateway's own address");
        }
        if !self.guard.permits_local() && forms().any(|form| self.own.holds(form)) {
            return Some("an address of the gateway itself");
        }
        if guard::special_use(ip) && !forms().any(|form| guard::in_any(form, &self.ranges)) {
            return Some("a special-use address that no --allow range holds");
        }
        None
    }

    /// The decision for `target`. `upstream` says whether a SOCKS5 proxy opens the
    /// connections; `lookup` resolves a name (the system's resolver, or a test's).
    pub(crate) async fn decide<L, F>(
        &self,
        target: &Target,
        upstream: bool,
        lookup: L,
    ) -> Result<Route, Refusal>
    where
        L: FnOnce(String, u16) -> F,
        F: Future<Output = Result<Vec<IpAddr>, String>>,
    {
        let port = target.port;
        let refuse = |reason: String| Refusal::new(StatusCode::FORBIDDEN, reason).at(target);
        if port == 0 {
            return Err(refuse("port 0 is never allowed".into()));
        }
        let name = match &target.host {
            Host::Ip(ip) => {
                if let Some(why) = self.guarded(*ip) {
                    return Err(refuse(format!("{ip} is {why}")));
                }
                let held = self
                    .allow
                    .iter()
                    .any(|e| e.allows_port(port) && e.range().is_some_and(|r| r.contains(*ip)));
                if !held {
                    return Err(refuse("no entry allows it".into()));
                }
                return Ok(Route::Addresses(vec![SocketAddr::new(*ip, port)]));
            }
            Host::Name(name) => name,
        };
        let by_name = self
            .allow
            .iter()
            .any(|e| e.allows_port(port) && e.matches_name(name));
        let port_ranges: Vec<&Cidr> = self
            .allow
            .iter()
            .filter(|e| e.allows_port(port))
            .filter_map(Entry::range)
            .collect();
        if !by_name && port_ranges.is_empty() {
            return Err(refuse("no entry allows it".into()));
        }
        let resolved = lookup(name.clone(), port).await;
        let mut addresses: Vec<IpAddr> = Vec::new();
        for ip in resolved.iter().flatten() {
            let ip = ip.to_canonical();
            if !addresses.contains(&ip) {
                addresses.push(ip);
            }
        }
        if addresses.is_empty() {
            if upstream && by_name {
                return Ok(Route::Name(name.clone(), port));
            }
            return Err(Refusal::new(StatusCode::BAD_GATEWAY, "cannot be resolved").at(target));
        }
        for ip in &addresses {
            if let Some(why) = self.guarded(*ip) {
                return Err(refuse(format!("it resolves to {ip}, {why}")));
            }
        }
        let in_port_ranges = |ip: IpAddr| port_ranges.iter().any(|r| r.contains(ip));
        if !addresses.iter().all(|ip| in_port_ranges(*ip)) {
            if !by_name {
                let outside = addresses.iter().find(|ip| !in_port_ranges(**ip));
                return Err(refuse(format!(
                    "it resolves to {}, which no entry allows",
                    outside.map_or_else(String::new, ToString::to_string)
                )));
            }
            if let Some(public) = addresses
                .iter()
                .find(|ip| !guard::is_private(**ip) && !guard::in_any(**ip, &self.ranges))
            {
                return Err(refuse(format!(
                    "it resolves to {public}, a public address outside this network's ranges"
                )));
            }
        }
        Ok(Route::Addresses(
            addresses
                .into_iter()
                .map(|ip| SocketAddr::new(ip, port))
                .collect(),
        ))
    }
}

/// Resolves `name` with the system's resolver (`/etc/resolv.conf` and `/etc/hosts` of the
/// gateway's container), within `timeout`. The decision's log says only that a name cannot be
/// resolved; the resolver's own error is logged at debug.
pub(crate) async fn system_lookup(
    name: String,
    port: u16,
    timeout: Duration,
) -> Result<Vec<IpAddr>, String> {
    let error =
        match tokio::time::timeout(timeout, tokio::net::lookup_host((name.as_str(), port))).await {
            Ok(Ok(addresses)) => return Ok(addresses.map(|a| a.ip()).collect()),
            Ok(Err(e)) => e.to_string(),
            Err(_) => "the lookup timed out".to_string(),
        };
    tracing::debug!(%name, %error, "a name did not resolve");
    Err(error)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(allow: &[&str], deny: &[&str]) -> Rules {
        Rules::new(
            allow.iter().map(|e| Entry::parse(e).unwrap()).collect(),
            deny.iter().map(|d| Cidr::parse(d).unwrap()).collect(),
            Guard::strict(),
            None,
        )
    }

    fn target(host: &str, port: u16) -> Target {
        Target::parse(host, port).unwrap()
    }

    /// Decides with a resolver that answers `answer` for every name.
    async fn decide_with(
        rules: &Rules,
        host: &str,
        port: u16,
        upstream: bool,
        answer: &[&str],
    ) -> Result<Route, Refusal> {
        let answer: Vec<IpAddr> = answer.iter().map(|a| a.parse().unwrap()).collect();
        rules
            .decide(&target(host, port), upstream, |_, _| async move {
                if answer.is_empty() {
                    Err("no such name".to_string())
                } else {
                    Ok(answer)
                }
            })
            .await
    }

    async fn decide(
        rules: &Rules,
        host: &str,
        port: u16,
        answer: &[&str],
    ) -> Result<Route, Refusal> {
        decide_with(rules, host, port, false, answer).await
    }

    fn addresses(list: &[&str]) -> Route {
        Route::Addresses(list.iter().map(|a| a.parse().unwrap()).collect())
    }

    #[test]
    fn targets_parse_as_addresses_or_names() {
        assert_eq!(
            target("10.1.2.3", 443).host,
            Host::Ip("10.1.2.3".parse().unwrap())
        );
        assert_eq!(
            target("[fd00::1]", 443).host,
            Host::Ip("fd00::1".parse().unwrap())
        );
        assert_eq!(
            target("[::ffff:10.1.2.3]", 443).host,
            Host::Ip("10.1.2.3".parse().unwrap())
        );
        assert_eq!(
            target("CRM.Corp.Example.", 443).host,
            Host::Name("crm.corp.example".into())
        );
        assert_eq!(target("[fd00::1]", 8443).label(), "[fd00::1]:8443");
        assert_eq!(
            target("crm.corp.example", 80).label(),
            "crm.corp.example:80"
        );
        for bad in [
            "[fd00::1",
            "[crm.corp]",
            "exa mple.com",
            "10.1",
            "0x7f.1",
            "2130706433",
            "a..b",
            "",
        ] {
            let refusal = Target::parse(bad, 443).unwrap_err();
            assert_eq!(refusal.status, StatusCode::BAD_REQUEST, "{bad}");
        }
    }

    #[tokio::test]
    async fn port_0_is_refused() {
        let r = rules(&["10.0.0.0/8"], &[]);
        let refusal = decide(&r, "10.1.2.3", 0, &[]).await.unwrap_err();
        assert_eq!(refusal.status, StatusCode::FORBIDDEN);
        assert_eq!(refusal.reason, "port 0 is never allowed");
    }

    #[tokio::test]
    async fn an_ip_literal_needs_a_range_with_its_port() {
        let r = rules(&["10.20.0.0/16:443", "[fd00::/8]", "crm.corp.example"], &[]);
        assert_eq!(
            decide(&r, "10.20.3.4", 443, &[]).await,
            Ok(addresses(&["10.20.3.4:443"]))
        );
        assert_eq!(
            decide(&r, "[fd00::5]", 22, &[]).await,
            Ok(addresses(&["[fd00::5]:22"]))
        );
        let refusal = decide(&r, "10.20.3.4", 80, &[]).await.unwrap_err();
        assert_eq!(
            (refusal.status, refusal.reason.as_str()),
            (StatusCode::FORBIDDEN, "no entry allows it")
        );
        assert!(decide(&r, "10.21.0.1", 443, &[]).await.is_err());
        // A name entry never allows an address, even one its name resolves to.
        let refusal = decide(&r, "10.20.3.4", 8080, &["10.20.3.4"])
            .await
            .unwrap_err();
        assert_eq!(refusal.reason, "no entry allows it");
        assert_eq!(
            refusal.body(),
            "tinfirm-egress: 10.20.3.4:8080 is not allowed on this network (no entry allows it)\n"
        );
    }

    #[tokio::test]
    async fn the_guard_wins_over_an_explicit_range() {
        let r = rules(&["0.0.0.0/0", "::/0"], &["10.96.0.0/12"]);
        for (host, says) in [
            ("127.0.0.1", "is a loopback address"),
            ("169.254.169.254", "is a link-local address"),
            ("168.63.129.16", "is a cloud host endpoint"),
            ("10.96.0.1", "is an address of --deny"),
            ("[::ffff:10.96.0.1]", "is an address of --deny"),
            ("[64:ff9b::a60:1]", "is an address of --deny"),
            ("[64:ff9b::7f00:1]", "is a loopback address"),
        ] {
            let refusal = decide(&r, host, 443, &[]).await.unwrap_err();
            assert_eq!(refusal.status, StatusCode::FORBIDDEN, "{host}");
            assert!(refusal.reason.contains(says), "{host}: {}", refusal.reason);
        }
        assert!(decide(&r, "10.95.255.255", 443, &[]).await.is_ok());
    }

    #[tokio::test]
    async fn a_special_use_address_needs_a_range_that_holds_it() {
        let r = rules(&["10.0.0.0/8"], &[]);
        let refusal = decide(&r, "198.18.0.5", 443, &[]).await.unwrap_err();
        assert!(refusal.reason.contains("special-use"), "{}", refusal.reason);
        // An operator whose VPN routes the benchmarking range names it.
        let r = rules(&["198.18.0.0/15:443"], &[]);
        assert_eq!(
            decide(&r, "198.18.0.5", 443, &[]).await,
            Ok(addresses(&["198.18.0.5:443"]))
        );
        // The range opens the guard for every port; the rules still want a matching port.
        assert_eq!(
            decide(&r, "198.18.0.5", 80, &[]).await.unwrap_err().reason,
            "no entry allows it"
        );
        // The deny list and the fixed ranges are never opened.
        let r = rules(&["198.18.0.0/15", "127.0.0.0/8"], &["198.18.1.0/24"]);
        assert!(decide(&r, "198.18.1.1", 443, &[]).await.is_err());
        assert!(decide(&r, "127.0.0.1", 443, &[]).await.is_err());
    }

    #[test]
    fn any_range_that_holds_a_special_use_address_opens_it() {
        // `0.0.0.0/0` holds 198.18.0.5 as `198.18.0.0/15` does: an operator who allows every
        // address allows these too. A range that does not hold it opens nothing.
        let r = rules(&["0.0.0.0/0"], &[]);
        assert_eq!(r.guarded("198.18.0.5".parse().unwrap()), None);
        let r = rules(&["10.0.0.0/8"], &[]);
        assert!(r.guarded("198.18.0.5".parse().unwrap()).is_some());
    }

    #[tokio::test]
    async fn the_gateways_own_listen_address_is_refused() {
        let r = Rules::new(
            vec![Entry::parse("10.0.0.0/8").unwrap()],
            Vec::new(),
            Guard::strict(),
            Some("10.9.9.9".parse().unwrap()),
        );
        let refusal = decide(&r, "10.9.9.9", 3128, &[]).await.unwrap_err();
        assert_eq!(refusal.reason, "10.9.9.9 is the gateway's own address");
        let refusal = decide(&r, "own.corp", 443, &["10.9.9.9"])
            .await
            .unwrap_err();
        assert!(refusal.reason.contains("own address"), "{}", refusal.reason);
    }

    #[tokio::test]
    async fn a_name_entry_allows_a_name_that_resolves_privately() {
        let r = rules(&["crm.corp.example:443", "*.svc.corp.example"], &[]);
        assert_eq!(
            decide(&r, "CRM.corp.example.", 443, &["10.20.30.40", "fd00::7"]).await,
            Ok(addresses(&["10.20.30.40:443", "[fd00::7]:443"]))
        );
        assert_eq!(
            decide(&r, "a.svc.corp.example", 8080, &["100.80.1.2"]).await,
            Ok(addresses(&["100.80.1.2:8080"]))
        );
        // The port of the entry.
        assert_eq!(
            decide(&r, "crm.corp.example", 80, &["10.20.30.40"])
                .await
                .unwrap_err()
                .reason,
            "no entry allows it"
        );
        // The suffix does not hold its own domain.
        assert!(
            decide(&r, "svc.corp.example", 443, &["10.1.1.1"])
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn a_name_allowed_by_name_that_resolves_publicly_is_refused() {
        let r = rules(&["*.corp.example"], &[]);
        let refusal = decide(&r, "crm.corp.example", 443, &["10.1.1.1", "93.184.216.34"])
            .await
            .unwrap_err();
        assert_eq!(refusal.status, StatusCode::FORBIDDEN);
        assert_eq!(
            refusal.reason,
            "it resolves to 93.184.216.34, a public address outside this network's ranges"
        );
        // Unless a range of the network holds the address, whatever that range's port.
        let r = rules(&["*.corp.example", "93.184.216.0/24:8443"], &[]);
        assert!(
            decide(&r, "crm.corp.example", 443, &["10.1.1.1", "93.184.216.34"])
                .await
                .is_ok()
        );
    }

    #[tokio::test]
    async fn a_name_is_allowed_when_every_address_is_in_a_range_with_its_port() {
        let r = rules(&["10.20.0.0/16:443", "fd7a:115c:a1e0::/48"], &[]);
        assert_eq!(
            decide(
                &r,
                "crm.corp.example",
                443,
                &["10.20.1.1", "fd7a:115c:a1e0::9"]
            )
            .await,
            Ok(addresses(&["10.20.1.1:443", "[fd7a:115c:a1e0::9]:443"]))
        );
        // One address outside, and the name is refused.
        let refusal = decide(&r, "crm.corp.example", 443, &["10.20.1.1", "10.30.1.1"])
            .await
            .unwrap_err();
        assert_eq!(
            refusal.reason,
            "it resolves to 10.30.1.1, which no entry allows"
        );
        // The range's port counts: on 80, only the IPv6 range applies.
        assert!(
            decide(&r, "crm.corp.example", 80, &["10.20.1.1"])
                .await
                .is_err()
        );
        assert!(
            decide(&r, "crm.corp.example", 80, &["fd7a:115c:a1e0::9"])
                .await
                .is_ok()
        );
        // A public range is a range like any other.
        let r = rules(&["52.1.2.0/24"], &[]);
        assert!(
            decide(&r, "api.partner.example", 443, &["52.1.2.3"])
                .await
                .is_ok()
        );
    }

    #[tokio::test]
    async fn every_resolved_address_must_pass_the_guard() {
        let r = rules(&["*.corp.example", "0.0.0.0/0"], &["10.96.0.0/12"]);
        for (answer, says) in [
            (
                ["10.1.1.1", "127.0.0.1"],
                "it resolves to 127.0.0.1, a loopback address",
            ),
            (
                ["10.1.1.1", "169.254.169.254"],
                "it resolves to 169.254.169.254, a link-local address",
            ),
            (
                ["10.1.1.1", "10.96.0.10"],
                "it resolves to 10.96.0.10, an address of --deny",
            ),
        ] {
            let refusal = decide(&r, "crm.corp.example", 443, &answer)
                .await
                .unwrap_err();
            assert_eq!(refusal.reason, says);
        }
    }

    #[tokio::test]
    async fn a_name_no_entry_could_allow_is_not_looked_up() {
        async fn no_lookup(_: String, _: u16) -> Result<Vec<IpAddr>, String> {
            panic!("looked up a name that no entry could allow")
        }
        let r = rules(&["*.corp.example:443"], &[]);
        let refusal = r
            .decide(&target("evil.example", 443), false, no_lookup)
            .await
            .unwrap_err();
        assert_eq!(refusal.reason, "no entry allows it");
        // A range for another port does not make it worth a lookup either.
        let r = rules(&["10.0.0.0/8:22"], &[]);
        let refusal = r
            .decide(&target("evil.example", 443), false, no_lookup)
            .await
            .unwrap_err();
        assert_eq!(refusal.reason, "no entry allows it");
    }

    #[tokio::test]
    async fn a_name_that_does_not_resolve_is_a_bad_gateway() {
        let r = rules(&["*.corp.example", "10.0.0.0/8"], &[]);
        let refusal = decide(&r, "crm.corp.example", 443, &[]).await.unwrap_err();
        assert_eq!(refusal.status, StatusCode::BAD_GATEWAY);
        assert_eq!(refusal.reason, "cannot be resolved");
        assert_eq!(
            refusal.body(),
            "tinfirm-egress: crm.corp.example:443: cannot be resolved\n"
        );
        assert_eq!(refusal.outcome(), "failed");
    }

    #[tokio::test]
    async fn with_an_upstream_an_unresolved_name_of_a_name_entry_goes_as_a_name() {
        let r = rules(&["*.tail1234.ts.net:443", "10.0.0.0/8"], &[]);
        assert_eq!(
            decide_with(&r, "crm.tail1234.ts.net", 443, true, &[]).await,
            Ok(Route::Name("crm.tail1234.ts.net".into(), 443))
        );
        // Resolved here, it is checked here, and goes as its addresses.
        assert_eq!(
            decide_with(&r, "crm.tail1234.ts.net", 443, true, &["100.101.102.103"]).await,
            Ok(addresses(&["100.101.102.103:443"]))
        );
        assert!(
            decide_with(&r, "crm.tail1234.ts.net", 443, true, &["127.0.0.1"])
                .await
                .is_err()
        );
        // A name that only a range could allow cannot be checked unresolved.
        let refusal = decide_with(&r, "crm.corp.example", 443, true, &[])
            .await
            .unwrap_err();
        assert_eq!(refusal.status, StatusCode::BAD_GATEWAY);
        // Another port, which the name entry does not allow.
        assert!(
            decide_with(&r, "crm.tail1234.ts.net", 80, true, &[])
                .await
                .is_err()
        );
    }
}
