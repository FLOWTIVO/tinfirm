//! The entries of `--allow` and `--deny`: what a network holds.
//!
//! An `--allow` entry is an address range ([`Cidr`]), a host name, or a suffix (`*.` and a
//! name), each with an optional port. A `--deny` entry is a range alone. Names are compared
//! ignoring ASCII case and one trailing dot. An entry that does not parse stops the start: a
//! gateway with an entry it misread would let through what the operator did not mean.

use std::fmt;
use std::net::{IpAddr, Ipv6Addr};

/// An IPv4 or IPv6 address range: `10.20.0.0/16`, `fd7a:115c:a1e0::/48`, or one address
/// (`/32`, `/128`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cidr {
    network: IpAddr,
    prefix: u8,
}

impl Cidr {
    /// Parses `ADDRESS/PREFIX` or a single `ADDRESS`. The bits after the prefix must be zero
    /// (`10.20.1.0/16` is refused: it is a typo of `10.20.0.0/16` or of `10.20.1.0/24`). An
    /// IPv4-mapped IPv6 range is refused: it is written as IPv4.
    pub fn parse(text: &str) -> Result<Cidr, String> {
        let (address, prefix) = match text.split_once('/') {
            Some((address, prefix)) => (address, Some(prefix)),
            None => (text, None),
        };
        let network: IpAddr = address
            .parse()
            .map_err(|_| format!("`{address}` is not an IP address"))?;
        if let IpAddr::V6(v6) = network
            && v6.to_ipv4_mapped().is_some()
        {
            return Err(format!(
                "`{text}` is an IPv4-mapped IPv6 address; write it as IPv4"
            ));
        }
        let max = match network {
            IpAddr::V4(_) => 32,
            IpAddr::V6(_) => 128,
        };
        let prefix = match prefix {
            None => max,
            Some(text) => match text.parse::<u8>() {
                Ok(prefix) if prefix <= max && text.bytes().all(|b| b.is_ascii_digit()) => prefix,
                _ => return Err(format!("`/{text}` is not a prefix length (0 to {max})")),
            },
        };
        let cidr = Cidr { network, prefix };
        if cidr.masked(network) != network {
            return Err(format!(
                "`{text}` has bits set after the prefix: the range starts at {}/{prefix}",
                cidr.masked(network)
            ));
        }
        Ok(cidr)
    }

    /// Whether the range holds `ip`. An IPv4-mapped IPv6 address counts as its IPv4 address;
    /// an IPv4 range holds no other IPv6 address, and an IPv6 range no IPv4 address.
    pub fn contains(&self, ip: IpAddr) -> bool {
        let ip = ip.to_canonical();
        match (self.network, ip) {
            (IpAddr::V4(_), IpAddr::V4(_)) | (IpAddr::V6(_), IpAddr::V6(_)) => {
                self.masked(ip) == self.network
            }
            _ => false,
        }
    }

    /// `ip` with the bits after this range's prefix cleared.
    fn masked(&self, ip: IpAddr) -> IpAddr {
        match ip {
            IpAddr::V4(v4) => {
                let bits = u32::from(v4);
                let mask = u32::MAX
                    .checked_shl(32 - u32::from(self.prefix))
                    .unwrap_or(0);
                IpAddr::V4((bits & mask).into())
            }
            IpAddr::V6(v6) => {
                let bits = u128::from(v6);
                let mask = u128::MAX
                    .checked_shl(128 - u32::from(self.prefix))
                    .unwrap_or(0);
                IpAddr::V6(Ipv6Addr::from(bits & mask))
            }
        }
    }

    fn is_single_address(&self) -> bool {
        match self.network {
            IpAddr::V4(_) => self.prefix == 32,
            IpAddr::V6(_) => self.prefix == 128,
        }
    }
}

impl fmt::Display for Cidr {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.is_single_address() {
            write!(f, "{}", self.network)
        } else {
            write!(f, "{}/{}", self.network, self.prefix)
        }
    }
}

/// What an `--allow` entry names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pattern {
    /// An address range, or one address.
    Range(Cidr),
    /// `crm.corp.example`: this name only. Lowercase, without a trailing dot.
    Name(String),
    /// `*.corp.example`: every name that ends in `.corp.example`, with one or more labels
    /// before it; not `corp.example` itself. Holds `corp.example`.
    Suffix(String),
}

/// One `--allow` entry: `PATTERN[:PORT]`. Without a port it allows every port, 1 to 65535.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pattern: Pattern,
    port: Option<u16>,
}

impl Entry {
    /// Parses an entry: a range or an address (`10.20.0.0/16`, `fd7a:115c:a1e0::/48`,
    /// `10.20.30.40`), a name (`crm.corp.example`) or a suffix (`*.corp.example`), each
    /// optionally followed by `:PORT`. An IPv6 range or address with a port is written in
    /// brackets: `[fd00::/8]:443`.
    pub fn parse(text: &str) -> Result<Entry, String> {
        let text = text.trim();
        if text.is_empty() {
            return Err("an entry is empty".into());
        }
        if text.contains("://")
            || text.contains(['@', '?', '#'])
            || text.contains(char::is_whitespace)
        {
            return Err(
                "an entry is a range, a name or `*.` and a name, with an optional `:PORT`; no scheme, user or path"
                    .into(),
            );
        }
        let (host, port) = split_port(text)?;
        let port = match port {
            None => None,
            Some(port) => match port.parse::<u16>() {
                Ok(port) if port != 0 => Some(port),
                _ => return Err(format!("`{port}` is not a port (1 to 65535)")),
            },
        };
        let pattern = if host.contains(['/', ':']) || host.parse::<IpAddr>().is_ok() {
            Pattern::Range(Cidr::parse(host).map_err(|e| {
                // A bare IPv6 range followed by a port reads as a range with a bad prefix.
                if host.contains(':')
                    && host.contains('/')
                    && host.rsplit('/').next().is_some_and(|p| p.contains(':'))
                {
                    format!(
                        "{e}; an IPv6 range with a port is written in brackets, as `[fd00::/8]:443`"
                    )
                } else {
                    e
                }
            })?)
        } else {
            let name = normalize_name(host);
            if name == "*" {
                return Err(
                    "`*` alone would allow every name; name a domain, as `*.corp.example`".into(),
                );
            }
            if let Some(domain) = name.strip_prefix("*.") {
                if domain.contains('*') {
                    return Err(format!("`{host}`: only one leading `*.` is a wildcard"));
                }
                check_name(domain)?;
                Pattern::Suffix(domain.to_string())
            } else {
                if name.contains('*') {
                    return Err(format!("`{host}`: the only wildcard is a leading `*.`"));
                }
                check_name(&name)?;
                Pattern::Name(name)
            }
        };
        Ok(Entry { pattern, port })
    }

    /// What the entry names.
    pub fn pattern(&self) -> &Pattern {
        &self.pattern
    }

    /// The entry's port; `None` allows every port.
    pub fn port(&self) -> Option<u16> {
        self.port
    }

    /// The entry's range, when it is one.
    pub fn range(&self) -> Option<&Cidr> {
        match &self.pattern {
            Pattern::Range(cidr) => Some(cidr),
            _ => None,
        }
    }

    /// Whether the entry allows `port`.
    pub fn allows_port(&self, port: u16) -> bool {
        self.port.is_none_or(|own| own == port)
    }

    /// Whether this is a name or suffix entry that matches `name` (normalized: lowercase,
    /// no trailing dot). The port is not looked at.
    pub fn matches_name(&self, name: &str) -> bool {
        match &self.pattern {
            Pattern::Range(_) => false,
            Pattern::Name(own) => own == name,
            Pattern::Suffix(domain) => name
                .strip_suffix(domain.as_str())
                .and_then(|rest| rest.strip_suffix('.'))
                .is_some_and(|labels| !labels.is_empty()),
        }
    }
}

impl fmt::Display for Entry {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match (&self.pattern, self.port) {
            (Pattern::Range(cidr), Some(port)) if matches!(cidr.network, IpAddr::V6(_)) => {
                write!(f, "[{cidr}]:{port}")
            }
            (Pattern::Range(cidr), port) => {
                write!(f, "{cidr}")?;
                port.map_or(Ok(()), |port| write!(f, ":{port}"))
            }
            (Pattern::Name(name), port) => {
                write!(f, "{name}")?;
                port.map_or(Ok(()), |port| write!(f, ":{port}"))
            }
            (Pattern::Suffix(domain), port) => {
                write!(f, "*.{domain}")?;
                port.map_or(Ok(()), |port| write!(f, ":{port}"))
            }
        }
    }
}

/// `HOST` and the port of `HOST[:PORT]`, without the brackets of `[IPv6]:PORT`. Text with more
/// than one colon and no brackets is an IPv6 range or address, without a port.
fn split_port(text: &str) -> Result<(&str, Option<&str>), String> {
    if let Some(rest) = text.strip_prefix('[') {
        let (host, after) = rest
            .split_once(']')
            .ok_or_else(|| format!("`{text}`: a `[` without its `]`"))?;
        if !host.contains(':') {
            return Err(format!(
                "`{text}`: brackets are for an IPv6 range or address"
            ));
        }
        return match after {
            "" => Ok((host, None)),
            _ => after
                .strip_prefix(':')
                .map(|port| (host, Some(port)))
                .ok_or_else(|| format!("`{text}`: only `:PORT` may follow `]`")),
        };
    }
    match text.split_once(':') {
        None => Ok((text, None)),
        Some((host, port)) if !port.contains(':') => Ok((host, Some(port))),
        Some(_) => Ok((text, None)),
    }
}

/// A name as it is compared: lowercase ASCII, without one trailing dot.
pub(crate) fn normalize_name(name: &str) -> String {
    name.strip_suffix('.').unwrap_or(name).to_ascii_lowercase()
}

/// Whether `name` (normalized) is a DNS name: labels of letters, digits, `-` and `_`, of 1 to
/// 63 characters, not starting or ending with `-`, 253 characters at most. A name whose last
/// label is a number is refused: resolvers read `10.1` or `0x7f.1` as IPv4 addresses.
pub(crate) fn check_name(name: &str) -> Result<(), String> {
    let labels_ok = !name.is_empty()
        && name.len() <= 253
        && name.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        });
    if !labels_ok {
        return Err(format!("`{name}` is not a host name"));
    }
    let last = name.rsplit('.').next().unwrap_or(name);
    let numeric = last.bytes().all(|b| b.is_ascii_digit())
        || (last.starts_with("0x") && last[2..].bytes().all(|b| b.is_ascii_hexdigit()));
    if numeric {
        return Err(format!(
            "`{name}` ends in a number: it is neither an IP address nor a host name"
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(text: &str) -> Entry {
        Entry::parse(text).unwrap_or_else(|e| panic!("{text}: {e}"))
    }

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    #[test]
    fn ranges_parse_and_hold_their_addresses() {
        let r = Cidr::parse("10.20.0.0/16").unwrap();
        assert!(r.contains(ip("10.20.0.1")) && r.contains(ip("10.20.255.255")));
        assert!(!r.contains(ip("10.21.0.0")) && !r.contains(ip("10.19.255.255")));
        // An IPv4-mapped address counts as its IPv4 address; other IPv6 addresses do not.
        assert!(r.contains(ip("::ffff:10.20.3.4")));
        assert!(!r.contains(ip("fd00::1")));
        let cgnat = Cidr::parse("100.64.0.0/10").unwrap();
        assert!(cgnat.contains(ip("100.127.255.255")) && !cgnat.contains(ip("100.128.0.0")));
        let ts = Cidr::parse("fd7a:115c:a1e0::/48").unwrap();
        assert!(ts.contains(ip("fd7a:115c:a1e0:ab12::1")) && !ts.contains(ip("fd7a:115c:a1e1::1")));
        assert!(!ts.contains(ip("10.0.0.1")));
        let one = Cidr::parse("10.1.2.3").unwrap();
        assert!(one.contains(ip("10.1.2.3")) && !one.contains(ip("10.1.2.4")));
        assert_eq!(one.to_string(), "10.1.2.3");
        let every = Cidr::parse("0.0.0.0/0").unwrap();
        assert!(every.contains(ip("8.8.8.8")) && !every.contains(ip("::1")));
        assert!(Cidr::parse("::/0").unwrap().contains(ip("2001:db8::1")));
    }

    #[test]
    fn bad_ranges_are_refused_with_the_reason() {
        for (bad, says) in [
            ("10.20.1.0/16", "bits set after the prefix"),
            ("10.0.0.0/33", "not a prefix length"),
            ("10.0.0.0/", "not a prefix length"),
            ("10.0.0.0/-1", "not a prefix length"),
            ("fd00::/129", "not a prefix length"),
            ("10.0.0/8", "not an IP address"),
            ("::ffff:10.0.0.0/104", "IPv4-mapped"),
        ] {
            let err = Cidr::parse(bad).unwrap_err();
            assert!(err.contains(says), "{bad}: {err}");
        }
    }

    #[test]
    fn entries_parse_with_and_without_ports() {
        assert_eq!(entry("10.20.0.0/16").port(), None);
        assert_eq!(entry("10.20.0.0/16:443").port(), Some(443));
        assert_eq!(entry("crm.corp.example:8443").port(), Some(8443));
        assert_eq!(entry("*.corp.example:443").port(), Some(443));
        assert_eq!(entry("[fd00::/8]:443").port(), Some(443));
        assert_eq!(entry("[fd00::1]").port(), None);
        assert_eq!(entry("fd7a:115c:a1e0::/48").port(), None);
        assert_eq!(
            entry("fd00::1").range(),
            Some(&Cidr::parse("fd00::1/128").unwrap())
        );
        assert_eq!(
            entry("10.1.2.3").range(),
            Some(&Cidr::parse("10.1.2.3/32").unwrap())
        );
        assert_eq!(
            entry(" crm.corp.example ").pattern(),
            &Pattern::Name("crm.corp.example".into())
        );
        // They print as they parse, normalized.
        for (text, printed) in [
            ("10.20.0.0/16:443", "10.20.0.0/16:443"),
            ("[FD00::/8]:443", "[fd00::/8]:443"),
            ("fd00::/8", "fd00::/8"),
            ("CRM.Corp.Example.", "crm.corp.example"),
            ("*.Corp.Example:8443", "*.corp.example:8443"),
            ("10.1.2.3/32", "10.1.2.3"),
        ] {
            assert_eq!(entry(text).to_string(), printed, "{text}");
        }
    }

    #[test]
    fn ports_match_the_entrys_or_any() {
        let any = entry("crm.corp.example");
        assert!(any.allows_port(1) && any.allows_port(443) && any.allows_port(65535));
        let one = entry("crm.corp.example:8443");
        assert!(one.allows_port(8443) && !one.allows_port(443));
    }

    #[test]
    fn names_match_ignoring_case_and_a_trailing_dot() {
        let e = entry("CRM.corp.example.");
        assert!(e.matches_name(&normalize_name("crm.CORP.example.")));
        assert!(e.matches_name("crm.corp.example"));
        assert!(!e.matches_name("crm.corp.example.evil"));
        assert!(!e.matches_name("xcrm.corp.example"));
        assert!(!e.matches_name("a.crm.corp.example"));
        assert!(!entry("10.0.0.0/8").matches_name("crm.corp.example"));
    }

    #[test]
    fn a_suffix_matches_names_below_it_and_not_itself() {
        let e = entry("*.corp.example");
        assert!(e.matches_name("crm.corp.example"));
        assert!(e.matches_name("a.b.corp.example"));
        assert!(!e.matches_name("corp.example"));
        assert!(!e.matches_name("evilcorp.example"));
        assert!(!e.matches_name(".corp.example"));
        assert!(!e.matches_name("corp.example.evil"));
        assert!(entry("*.CORP.example.").matches_name("crm.corp.example"));
    }

    #[test]
    fn bad_entries_are_refused_with_the_reason() {
        for (bad, says) in [
            ("", "empty"),
            ("*", "every name"),
            ("*.", "every name"),
            ("**.corp.example", "the only wildcard"),
            ("*.*.corp.example", "only one leading"),
            ("crm.*.example", "the only wildcard"),
            ("crm*.corp.example", "the only wildcard"),
            ("https://crm.corp.example", "no scheme"),
            ("user@crm.corp.example", "no scheme"),
            ("crm.corp.example/path", "not an IP address"),
            ("crm corp", "no scheme"),
            ("crm.corp.example:0", "not a port"),
            ("crm.corp.example:65536", "not a port"),
            ("crm.corp.example:https", "not a port"),
            ("crm.corp.example:", "not a port"),
            ("10.20.1.0/16", "bits set"),
            ("fd00::/8:443", "in brackets"),
            ("[fd00::/8", "without its `]`"),
            ("[fd00::/8]443", "only `:PORT`"),
            ("[10.0.0.0/8]:443", "brackets are for"),
            ("[crm.corp.example]:443", "brackets are for"),
            ("-crm.corp.example", "not a host name"),
            ("crm..corp.example", "not a host name"),
            ("10.1", "ends in a number"),
            ("0x7f.1", "ends in a number"),
            ("2130706433", "ends in a number"),
            ("010.0.0.1", "ends in a number"),
        ] {
            let err = Entry::parse(bad).expect_err(bad);
            assert!(err.contains(says), "{bad:?}: {err}");
        }
    }
}
