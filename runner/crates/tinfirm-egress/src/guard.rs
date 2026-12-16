//! The addresses a gateway never connects to, whatever `--allow` says, and the ones it connects
//! to only when an `--allow` range names them.
//!
//! A gateway sits in a network namespace that reaches more than the VPN: the cluster, the
//! cloud's metadata service, its own listeners. The guard keeps it from being a way into any
//! of them, for an IP literal and for every address a name resolves to:
//!
//! - **Never:** loopback (127.0.0.0/8, ::1), link-local (169.254.0.0/16, with the cloud
//!   metadata address 169.254.169.254, and fe80::/10), unspecified (0.0.0.0/8, ::), multicast,
//!   the IPv4 broadcast address, the cloud host endpoints outside those ranges (Azure's wire
//!   server 168.63.129.16, Alibaba Cloud's metadata 100.100.100.200, AWS's IPv6 metadata
//!   fd00:ec2::254), every `--deny` range, the gateway's own listen address when it is a
//!   specific one, and any other address of the gateway's own network namespace.
//! - **Only when an `--allow` range holds it:** the special-use ranges, which no internet host
//!   is in and a private network may route (RFC 6890): 192.0.0.0/24, 192.0.2.0/24,
//!   198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 240.0.0.0/4, 2001:db8::/32, 100::/64,
//!   64:ff9b:1::/48 and the deprecated IPv4-compatible addresses (::/96).
//!
//! An IPv4-mapped address (::ffff:a.b.c.d) is its IPv4 address. An address that embeds an IPv4
//! address for a translator or a relay to reach is checked as that IPv4 address too: NAT64's
//! 64:ff9b::/96 (RFC 6052), 6to4's 2002::/16 (RFC 3056) and Teredo's 2001::/32 (RFC 4380, the
//! client's address inverted in the last four bytes). The list is the server's
//! (`AddressGuard`), less the private ranges, which are what a VPN routes.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, UdpSocket};

use crate::entry::Cidr;

/// The part of the guard that a test may relax. The default is strict: every rule of the
/// module applies.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Guard {
    permit_local: bool,
}

impl Guard {
    /// The guard of every gateway: loopback and the gateway's own addresses are refused.
    pub fn strict() -> Guard {
        Guard::default()
    }

    /// **For tests only; never in a gateway.** The strict guard, except that loopback and the
    /// other addresses of this machine may be reached, where a test's stub servers listen.
    /// The gateway's own listen address, `--deny` and every other rule still apply. No option
    /// of the command line leads here.
    pub fn permitting_loopback_for_tests() -> Guard {
        Guard { permit_local: true }
    }

    /// Whether loopback and this machine's addresses may be reached (a test's guard).
    pub(crate) fn permits_local(&self) -> bool {
        self.permit_local
    }
}

/// The cloud host endpoints that are outside the link-local range: they hold or hand out a
/// machine's credentials.
const HOST_ENDPOINTS: [IpAddr; 3] = [
    // Azure's wire server: DHCP, DNS, health probes and the VM agent's host endpoint.
    IpAddr::V4(Ipv4Addr::new(168, 63, 129, 16)),
    // Alibaba Cloud's metadata service, inside 100.64.0.0/10.
    IpAddr::V4(Ipv4Addr::new(100, 100, 100, 200)),
    // AWS's IPv6 instance metadata, inside fc00::/7.
    IpAddr::V6(Ipv6Addr::new(0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254)),
];

/// Why `ip` is never reached, whatever the rules say, or `None`: the fixed part of the list,
/// without `--deny` and the gateway's own addresses. `permit_loopback` is a test's guard.
/// An address that embeds an IPv4 address is checked as that address too.
pub(crate) fn never(ip: IpAddr, permit_loopback: bool) -> Option<&'static str> {
    let ip = ip.to_canonical();
    if let IpAddr::V6(v6) = ip
        && let Some(v4) = embedded_ipv4(v6)
        && let Some(why) = never(IpAddr::V4(v4), permit_loopback)
    {
        return Some(why);
    }
    if HOST_ENDPOINTS.contains(&ip) {
        return Some("a cloud host endpoint");
    }
    match ip {
        IpAddr::V4(v4) => {
            if v4.octets()[0] == 0 {
                Some("an unspecified address")
            } else if v4.is_loopback() {
                (!permit_loopback).then_some("a loopback address")
            } else if v4.is_link_local() {
                Some("a link-local address")
            } else if v4.is_broadcast() {
                Some("the broadcast address")
            } else if v4.is_multicast() {
                Some("a multicast address")
            } else {
                None
            }
        }
        IpAddr::V6(v6) => {
            if v6.is_unspecified() {
                Some("an unspecified address")
            } else if v6.is_loopback() {
                (!permit_loopback).then_some("a loopback address")
            } else if v6.segments()[0] & 0xffc0 == 0xfe80 {
                Some("a link-local address")
            } else if v6.is_multicast() {
                Some("a multicast address")
            } else {
                None
            }
        }
    }
}

/// Whether `ip` is in a special-use range (the module's list), which only an `--allow` range
/// opens. An address that embeds an IPv4 address is special-use when that address is.
pub(crate) fn special_use(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => {
            let [a, b, c, _] = v4.octets();
            (a == 192 && b == 0 && (c == 0 || c == 2))
                || (a == 198 && b & 0xfe == 18)
                || (a == 198 && b == 51 && c == 100)
                || (a == 203 && b == 0 && c == 113)
                || a >= 240
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            (s[0] == 0x64 && s[1] == 0xff9b && s[2] == 1)
                || (s[0] == 0x100 && s[1..4] == [0; 3])
                || (s[0] == 0x2001 && s[1] == 0xdb8)
                || s[..6] == [0; 6]
                || embedded_ipv4(v6).is_some_and(|v4| special_use(IpAddr::V4(v4)))
        }
    }
}

/// The IPv4 address that an IPv6 address embeds for a translator or a relay to reach: NAT64's
/// 64:ff9b::/96 (the last four bytes), 6to4's 2002::/16 (the four bytes after the prefix) and
/// Teredo's 2001::/32 (the last four bytes, inverted).
pub(crate) fn embedded_ipv4(v6: Ipv6Addr) -> Option<Ipv4Addr> {
    let b = v6.octets();
    if b[..12] == [0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0] {
        Some(Ipv4Addr::new(b[12], b[13], b[14], b[15]))
    } else if b[..2] == [0x20, 0x02] {
        Some(Ipv4Addr::new(b[2], b[3], b[4], b[5]))
    } else if b[..4] == [0x20, 0x01, 0, 0] {
        Some(Ipv4Addr::new(!b[12], !b[13], !b[14], !b[15]))
    } else {
        None
    }
}

/// Whether `ip` is private: RFC 1918, the shared address space 100.64.0.0/10, or an IPv6
/// unique local address (fc00::/7). A VPN's addresses are; a name that only a name or suffix
/// entry allows must resolve to such addresses (or to an `--allow` range).
pub(crate) fn is_private(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => {
            let [a, b, _, _] = v4.octets();
            v4.is_private() || (a == 100 && b & 0xc0 == 64)
        }
        IpAddr::V6(v6) => v6.segments()[0] & 0xfe00 == 0xfc00,
    }
}

/// Whether `ip` is in one of `ranges`.
pub(crate) fn in_any(ip: IpAddr, ranges: &[Cidr]) -> bool {
    ranges.iter().any(|range| range.contains(ip))
}

/// How the gateway tells its own addresses: an address that a socket can be bound to is one
/// of its network namespace. With `ip_nonlocal_bind` on, any address can be bound; the gateway
/// sees that at its start (a documentation address binds) and then relies on its listen
/// address and `--deny` alone for that family.
#[derive(Debug, Clone, Copy)]
pub(crate) struct OwnAddresses {
    v4: bool,
    v6: bool,
}

impl OwnAddresses {
    /// Probes whether binding tells this namespace's addresses, per family.
    pub(crate) fn probe() -> OwnAddresses {
        OwnAddresses {
            v4: !bindable(IpAddr::V4(Ipv4Addr::new(192, 0, 2, 1))),
            v6: !bindable(IpAddr::V6(Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1))),
        }
    }

    /// The families whose addresses the probe cannot tell, IPv4 and IPv6, for the start's
    /// warning.
    pub(crate) fn unreliable(&self) -> (bool, bool) {
        (!self.v4, !self.v6)
    }

    /// Whether `ip` is an address of this network namespace, as far as the probe can tell.
    pub(crate) fn holds(&self, ip: IpAddr) -> bool {
        let ip = ip.to_canonical();
        let reliable = match ip {
            IpAddr::V4(_) => self.v4,
            IpAddr::V6(_) => self.v6,
        };
        reliable && bindable(ip)
    }
}

fn bindable(ip: IpAddr) -> bool {
    UdpSocket::bind(SocketAddr::new(ip, 0)).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    #[test]
    fn each_range_that_is_never_reached_is_refused() {
        for (address, why) in [
            ("127.0.0.1", "a loopback address"),
            ("127.255.255.254", "a loopback address"),
            ("::1", "a loopback address"),
            ("169.254.169.254", "a link-local address"),
            ("169.254.0.1", "a link-local address"),
            ("fe80::1", "a link-local address"),
            ("febf::1", "a link-local address"),
            ("0.0.0.0", "an unspecified address"),
            ("0.1.2.3", "an unspecified address"),
            ("::", "an unspecified address"),
            ("224.0.0.1", "a multicast address"),
            ("239.255.255.250", "a multicast address"),
            ("ff02::1", "a multicast address"),
            ("255.255.255.255", "the broadcast address"),
            ("168.63.129.16", "a cloud host endpoint"),
            ("100.100.100.200", "a cloud host endpoint"),
            ("fd00:ec2::254", "a cloud host endpoint"),
        ] {
            assert_eq!(never(ip(address), false), Some(why), "{address}");
        }
        // The neighbours of those ranges and addresses are not.
        for fine in [
            "126.255.255.255",
            "128.0.0.1",
            "169.253.255.255",
            "169.255.0.1",
            "1.0.0.0",
            "223.255.255.255",
            "168.63.129.17",
            "100.100.100.201",
            "fd00:ec2::255",
            "fec0::1",
            "10.0.0.1",
            "100.64.0.1",
            "fd7a:115c:a1e0::1",
        ] {
            assert_eq!(never(ip(fine), false), None, "{fine}");
        }
    }

    #[test]
    fn mapped_and_embedded_addresses_are_their_ipv4_address() {
        for (address, why) in [
            ("::ffff:127.0.0.1", "a loopback address"),
            ("::ffff:169.254.169.254", "a link-local address"),
            ("::ffff:168.63.129.16", "a cloud host endpoint"),
            ("64:ff9b::7f00:1", "a loopback address"),
            ("64:ff9b::a9fe:a9fe", "a link-local address"),
            ("64:ff9b::a83f:8110", "a cloud host endpoint"),
            ("2002:7f00:1::", "a loopback address"),
            ("2002:a9fe:a9fe::1", "a link-local address"),
            // Teredo: 127.0.0.1 inverted is 128.255.255.254.
            ("2001:0:1:2:3:4:80ff:fffe", "a loopback address"),
        ] {
            assert_eq!(never(ip(address), false), Some(why), "{address}");
        }
        assert_eq!(never(ip("64:ff9b::a00:1"), false), None);
        assert_eq!(
            embedded_ipv4(Ipv6Addr::new(0x64, 0xff9b, 0, 0, 0, 0, 0x0a00, 1)),
            Some(Ipv4Addr::new(10, 0, 0, 1))
        );
        assert_eq!(embedded_ipv4("fd00::1".parse().unwrap()), None);
        assert!(special_use(ip("::ffff:192.0.2.1")));
        assert!(special_use(ip("64:ff9b::c000:201")));
        assert!(special_use(ip("2002:c000:201::")));
    }

    #[test]
    fn a_tests_guard_permits_loopback_and_nothing_else() {
        assert_eq!(never(ip("127.0.0.1"), true), None);
        assert_eq!(never(ip("::1"), true), None);
        assert_eq!(never(ip("::ffff:127.0.0.1"), true), None);
        for still in [
            "169.254.169.254",
            "0.0.0.0",
            "224.0.0.1",
            "168.63.129.16",
            "fe80::1",
        ] {
            assert!(never(ip(still), true).is_some(), "{still}");
        }
        assert!(!Guard::strict().permits_local());
        assert!(Guard::permitting_loopback_for_tests().permits_local());
        assert_eq!(Guard::default(), Guard::strict());
    }

    #[test]
    fn each_special_use_range_is_special_use() {
        for address in [
            "192.0.0.8",
            "192.0.2.1",
            "198.18.0.1",
            "198.19.255.255",
            "198.51.100.7",
            "203.0.113.9",
            "240.0.0.1",
            "254.1.1.1",
            "2001:db8::1",
            "100::1",
            "64:ff9b:1::a00:1",
            "::10.0.0.1",
        ] {
            assert!(special_use(ip(address)), "{address}");
        }
        for address in [
            "192.0.1.1",
            "192.0.3.1",
            "198.17.255.255",
            "198.20.0.1",
            "198.51.101.1",
            "203.0.114.1",
            "239.0.0.1",
            "2001:db9::1",
            "100:0:0:1::1",
            "64:ff9b:2::1",
            "10.0.0.1",
            "fd00::1",
        ] {
            assert!(!special_use(ip(address)), "{address}");
        }
    }

    #[test]
    fn private_is_rfc_1918_the_shared_space_and_unique_local() {
        for address in [
            "10.0.0.1",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "100.64.0.1",
            "100.127.255.255",
            "fc00::1",
            "fd7a:115c:a1e0::1",
            "::ffff:10.1.2.3",
        ] {
            assert!(is_private(ip(address)), "{address}");
        }
        for address in [
            "8.8.8.8",
            "172.32.0.1",
            "100.128.0.1",
            "2606:4700::1111",
            "fe80::1",
        ] {
            assert!(!is_private(ip(address)), "{address}");
        }
    }

    #[test]
    fn own_addresses_are_the_bindable_ones() {
        let own = OwnAddresses::probe();
        if own.unreliable().0 {
            eprintln!("ip_nonlocal_bind is on here; nothing to check");
            return;
        }
        assert!(own.holds(ip("127.0.0.1")));
        assert!(!own.holds(ip("192.0.2.77")));
    }
}
