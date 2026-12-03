//! The exit statuses of `run` that a service manager acts on.
//!
//! `run` exits with 0 after a drain or a shutdown, and with 1 after any failure that a new
//! start may cure: a service manager starts it again after both (`Restart=always` in the
//! systemd unit, where a drain's exit is how an upgrade starts the new binary). Two ends are
//! different: the server said, with a close code of its own, something that only a change on
//! this machine cures. Each has a status of its own, so that the unit can leave the service
//! stopped (`RestartPreventExitStatus=75 77`), failed and visible, where it would otherwise
//! start it every few seconds for good.
//!
//! A hello that the server refused (close 1002 or 1008) is not one of them, although the
//! next start is refused too: a change on the server's side alone can cure it (a licence key
//! entered, the server upgraded), and the host must then come back with nobody at this
//! machine. `run` exits with 1 after it, as before.
//!
//! The numbers are those of BSD's `sysexits.h`, as the bridge's are
//! (`tinfirm_bridge::sandbox`), and systemd's log shows their names: `status=77/NOPERM`,
//! `status=75/TEMPFAIL`.

use tinfirm_protocol::Secret;

use crate::config::HostConfig;
use crate::connection::{Fatal, Rejection};
use crate::secret_eq::secret_eq;

/// Any other failure. A new start may cure it.
pub const FAILURE: u8 = 1;
/// Another process connected with this host's token and serves the host now (close 4409). A
/// new start would take the host back and end that process's runs, and where both are
/// services they would do so to each other for good.
pub const REPLACED: u8 = 75;
/// The server does not know the host's token, or revoked it (close 4401): the next start
/// sends the same token, until someone registers the host again and logs it in.
pub const REJECTED: u8 = 77;

/// The status `run` exits with after `error`.
pub fn status(error: &anyhow::Error) -> u8 {
    match rejection(error) {
        Some(Rejection::Token) => REJECTED,
        Some(Rejection::Replaced) => REPLACED,
        None => FAILURE,
    }
}

/// What a person reads after the error, where the status is not [`FAILURE`]: why nothing
/// starts `run` again, and what does.
pub fn advice(error: &anyhow::Error) -> Option<String> {
    match rejection(error)? {
        Rejection::Token => Some(format!(
            "exiting with status {REJECTED}: the next start would send the same token and be rejected again, so a service manager should not start `run` again by itself (systemd: RestartPreventExitStatus={REPLACED} {REJECTED}). Start it once this host is logged in again."
        )),
        Rejection::Replaced => Some(format!(
            "exiting with status {REPLACED}: another process serves this runner host with the same token. A new start here would take the host back and stop that process's runs, so a service manager should not start `run` again by itself (systemd: RestartPreventExitStatus={REPLACED} {REJECTED}). Stop the other process, or register a host of its own for it; then start this one."
        )),
    }
}

fn rejection(error: &anyhow::Error) -> Option<Rejection> {
    error
        .chain()
        .find_map(|cause| cause.downcast_ref::<Fatal>())
        .and_then(|fatal| fatal.rejection)
}

/// The error `run` ends with after the server rejected the token it connected with
/// ([`Rejection::Token`]): `error` itself while this machine still holds that login, so that
/// `run` exits with [`REJECTED`]. Where the login changed since `run` read it (a new `login`,
/// a new token file), the next start connects with another token, which the server has not
/// rejected: the error then says so and is an ordinary failure, after which a service
/// manager starts `run` again. `stored` reads the login as the start of `run` does. Any
/// other error is returned as it is.
pub fn unless_the_login_changed(
    error: anyhow::Error,
    used: &Login,
    stored: impl FnOnce() -> anyhow::Result<HostConfig>,
) -> anyhow::Error {
    if rejection(&error) != Some(Rejection::Token) {
        return error;
    }
    match stored() {
        Ok(now) if !used.is(&now) => anyhow::anyhow!(
            "{error:#}. The server URL or the token on this machine changed since this `run` started: the next start connects with them"
        ),
        // The same login, or none that can be read: the next start would fare no better.
        _ => error,
    }
}

/// The server and the token that `run` connected with.
pub struct Login {
    server_url: String,
    token: Secret,
}

impl Login {
    pub fn of(config: &HostConfig) -> Login {
        Login {
            server_url: config.server_url.clone(),
            token: config.token.clone(),
        }
    }

    fn is(&self, config: &HostConfig) -> bool {
        self.server_url == config.server_url
            && secret_eq(
                self.token.expose().as_bytes(),
                config.token.expose().as_bytes(),
            )
    }
}

#[cfg(test)]
mod tests {
    use anyhow::{Context, anyhow};

    use super::*;

    // TEST-ONLY values; neither is a real credential.
    const TOKEN: &str = "tfr_TESTONLYexitstatustestshosttoken0123456789ab";
    const OTHER_TOKEN: &str = "tfr_TESTONLYexitstatustestsothertoken0123456789";

    fn fatal(rejection: Option<Rejection>) -> anyhow::Error {
        Fatal {
            message: "the server said no".into(),
            rejection,
        }
        .into()
    }

    fn config(server_url: &str, token: &str) -> HostConfig {
        HostConfig::new(server_url, Secret::new(token))
    }

    #[test]
    fn a_rejection_has_a_status_of_its_own_and_any_other_failure_has_1() {
        assert_eq!(status(&fatal(Some(Rejection::Token))), 77);
        assert_eq!(status(&fatal(Some(Rejection::Replaced))), 75);
        // A fatal end that the server's side can cure (a refused hello), and any other error:
        // the service manager starts `run` again, as after a crash.
        assert_eq!(status(&fatal(None)), 1);
        assert_eq!(status(&anyhow!("cannot find a Docker socket")), 1);
        // Never a status that says something else: 0, a usage error's 2, a panic's 101, a
        // second signal's 130, or one of systemd's own (200 and above).
        for code in [REPLACED, REJECTED] {
            assert!((64..=78).contains(&code), "{code}: one of sysexits.h");
        }
        assert_ne!(REPLACED, REJECTED);
    }

    #[test]
    fn the_status_survives_context_added_on_the_way_out() {
        let error = Err::<(), _>(fatal(Some(Rejection::Token)))
            .context("the connection ended")
            .context("`run` stopped")
            .unwrap_err();
        assert_eq!(status(&error), REJECTED);
    }

    #[test]
    fn the_advice_names_the_status_and_the_units_setting() {
        let rejected = advice(&fatal(Some(Rejection::Token))).unwrap();
        assert!(rejected.contains("status 77"), "{rejected}");
        assert!(
            rejected.contains("RestartPreventExitStatus=75 77"),
            "{rejected}"
        );
        let replaced = advice(&fatal(Some(Rejection::Replaced))).unwrap();
        assert!(replaced.contains("status 75"), "{replaced}");
        assert!(replaced.contains("same token"), "{replaced}");
        assert_eq!(advice(&fatal(None)), None);
        assert_eq!(advice(&anyhow!("cannot find a Docker socket")), None);
    }

    #[test]
    fn a_rejected_token_that_is_still_this_machines_stops_the_service() {
        let used = Login::of(&config("https://tinfirm.example.com", TOKEN));
        let error = unless_the_login_changed(fatal(Some(Rejection::Token)), &used, || {
            Ok(config("https://tinfirm.example.com", TOKEN))
        });
        assert_eq!(status(&error), REJECTED);
        // A login that cannot be read any more is no new login.
        let error = unless_the_login_changed(fatal(Some(Rejection::Token)), &used, || {
            Err(anyhow!("not logged in"))
        });
        assert_eq!(status(&error), REJECTED);
    }

    #[test]
    fn a_rejected_token_that_was_replaced_on_this_machine_is_an_ordinary_failure() {
        let used = Login::of(&config("https://tinfirm.example.com", TOKEN));
        for now in [
            config("https://tinfirm.example.com", OTHER_TOKEN),
            config("https://tinfirm.example.org", TOKEN),
        ] {
            let error = unless_the_login_changed(fatal(Some(Rejection::Token)), &used, || Ok(now));
            assert_eq!(status(&error), FAILURE);
            assert_eq!(advice(&error), None);
            let message = format!("{error:#}");
            assert!(message.contains("the server said no"), "{message}");
            assert!(
                message.contains("changed since this `run` started"),
                "{message}"
            );
            assert!(
                !message.contains(TOKEN) && !message.contains(OTHER_TOKEN),
                "{message}"
            );
        }
    }

    #[test]
    fn only_a_rejected_token_looks_at_the_login() {
        let used = Login::of(&config("https://tinfirm.example.com", TOKEN));
        for (rejection, wanted) in [(Some(Rejection::Replaced), REPLACED), (None, FAILURE)] {
            let error = unless_the_login_changed(fatal(rejection), &used, || {
                panic!("the login is not read for {rejection:?}")
            });
            assert_eq!(status(&error), wanted);
        }
    }
}
