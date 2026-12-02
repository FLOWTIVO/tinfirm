//! The free disk space a host keeps (runner/README.md, "Disk maintenance"). A run needs room for
//! its mirror's fetch, its clone and, with Docker, its sandbox's writable layer. A host whose
//! data directory, or whose local Docker's data root, has less than
//! `TINFIRM_RUNNER_MIN_FREE_DISK` free rejects a run with `DISK_SPACE_LOW`
//! ([`crate::host::Shared`]'s admission), so that the server places it on another host with its
//! back-off for rejections (ADR-0117), instead of the run failing at its clone. A clone or mirror
//! fetch that fails all the same on a full disk fails the run with `INFRA`, the host's failure,
//! not `GIT_ERROR` ([`failed_for_space`]).

use std::io;
use std::path::{Path, PathBuf};

use crate::util::{format_bytes, parse_bytes};

/// Default of `TINFIRM_RUNNER_MIN_FREE_DISK`: 2 GiB.
pub const DEFAULT_MIN_FREE_DISK: u64 = 2 << 30;

/// The variable that sets the free space a host keeps.
pub const MIN_FREE_DISK_ENV: &str = "TINFIRM_RUNNER_MIN_FREE_DISK";

/// What a run that failed on a full disk says first.
pub const DISK_FULL: &str = "the runner host's disk is full";

/// What `strerror(ENOSPC)` says on Linux (glibc and musl) and macOS, as git and other tools
/// write it.
const NO_SPACE: &str = "No space left on device";

/// Reads `TINFIRM_RUNNER_MIN_FREE_DISK`: bytes, or a number with `K`, `M`, `G` or `T` (powers of
/// 1024), as `TINFIRM_RUNNER_MIRROR_MAX_BYTES` is read; `0` turns the check off. Unset, empty
/// or invalid (with a warning): [`DEFAULT_MIN_FREE_DISK`].
pub fn min_free_from_env() -> u64 {
    parse_min_free(std::env::var(MIN_FREE_DISK_ENV).ok().as_deref())
}

fn parse_min_free(value: Option<&str>) -> u64 {
    let Some(value) = value.map(str::trim).filter(|v| !v.is_empty()) else {
        return DEFAULT_MIN_FREE_DISK;
    };
    parse_bytes(value).unwrap_or_else(|| {
        tracing::warn!(
            value,
            "invalid {MIN_FREE_DISK_ENV} (bytes, or a number with K, M, G or T); using 2G"
        );
        DEFAULT_MIN_FREE_DISK
    })
}

/// The bytes that an unprivileged process may still write to the file system of `path`
/// (`statvfs`'s `f_bavail` blocks of `f_frsize` bytes).
#[cfg(unix)]
pub fn free_bytes(path: &Path) -> io::Result<u64> {
    let stat = rustix::fs::statvfs(path)?;
    Ok(stat.f_bavail.saturating_mul(stat.f_frsize))
}

#[cfg(not(unix))]
pub fn free_bytes(_path: &Path) -> io::Result<u64> {
    Err(io::ErrorKind::Unsupported.into())
}

/// The free bytes of the file system that `path` will be on: of its nearest ancestor that
/// exists, since a data directory may not exist before the first run.
fn free_bytes_at(path: &Path) -> io::Result<u64> {
    let mut at = path;
    loop {
        match free_bytes(at) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => match at.parent() {
                Some(parent) => at = parent,
                None => return Err(e),
            },
            other => return other,
        }
    }
}

/// A directory whose file system must keep room, and what it is to the reader of a reason.
#[derive(Debug, Clone)]
pub struct Place {
    pub what: &'static str,
    pub path: PathBuf,
}

impl Place {
    pub fn new(what: &'static str, path: impl Into<PathBuf>) -> Place {
        Place {
            what,
            path: path.into(),
        }
    }
}

/// Why the host takes no run now for lack of disk space: the first of `places` whose file
/// system has less than `min_free` bytes free. `None` when each has room, when `min_free` is 0,
/// and for a place whose free space cannot be read (logged): a run is not refused on a guess.
/// The reason names the place by what it is, not by its path, which the host's log has.
pub fn low_space(places: &[Place], min_free: u64) -> Option<String> {
    if min_free == 0 {
        return None;
    }
    for place in places {
        match free_bytes_at(&place.path) {
            Ok(free) if free < min_free => {
                tracing::warn!(
                    path = %place.path.display(),
                    free,
                    min_free,
                    "the runner host's disk is low: it rejects runs until there is room again"
                );
                return Some(format!(
                    "the runner host's disk is almost full: {} has {} free, less than the {} it keeps free ({MIN_FREE_DISK_ENV}); free space on it, or lower the setting",
                    place.what,
                    format_bytes(free),
                    format_bytes(min_free),
                ));
            }
            Ok(_) => {}
            Err(e) => {
                tracing::debug!(path = %place.path.display(), error = %e, "cannot read the free disk space");
            }
        }
    }
    None
}

/// Whether `error` says that a disk was full: an I/O error of kind `StorageFull` (`ENOSPC`)
/// anywhere in its chain, or the system's message for it in a tool's output, such as git's.
pub fn is_full(error: &anyhow::Error) -> bool {
    error.chain().any(|cause| {
        cause
            .downcast_ref::<io::Error>()
            .is_some_and(|e| e.kind() == io::ErrorKind::StorageFull)
            || cause.to_string().contains(NO_SPACE)
    })
}

/// Whether a clone or a mirror fetch that failed with `error` failed for the disk of `dir`: the
/// error says the disk was full ([`is_full`]), or the file system of `dir` has less than
/// `min_free` bytes free now, after the failure (a tool that cleaned up after itself may not
/// name the cause).
pub fn failed_for_space(error: &anyhow::Error, dir: &Path, min_free: u64) -> bool {
    is_full(error) || (min_free > 0 && free_bytes_at(dir).is_ok_and(|free| free < min_free))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_minimum_is_read_like_the_mirrors_cap() {
        assert_eq!(parse_min_free(None), DEFAULT_MIN_FREE_DISK);
        assert_eq!(parse_min_free(Some("  ")), DEFAULT_MIN_FREE_DISK);
        assert_eq!(parse_min_free(Some("5G")), 5 << 30);
        assert_eq!(parse_min_free(Some("512M")), 512 << 20);
        assert_eq!(parse_min_free(Some("1048576")), 1 << 20);
        assert_eq!(parse_min_free(Some("0")), 0, "0 turns the check off");
        assert_eq!(parse_min_free(Some("lots")), DEFAULT_MIN_FREE_DISK);
        assert_eq!(parse_min_free(Some("-1G")), DEFAULT_MIN_FREE_DISK);
    }

    #[test]
    fn a_place_with_less_than_the_minimum_free_is_named_by_what_it_is() {
        let dir = tempfile::tempdir().unwrap();
        let free = free_bytes(dir.path()).unwrap();
        assert!(free > 0);
        let places = [Place::new("its data directory", dir.path())];
        assert_eq!(low_space(&places, 1), None);
        assert_eq!(low_space(&places, 0), None, "0 turns the check off");
        let reason = low_space(&places, u64::MAX).expect("no disk has that much room");
        assert!(
            reason.starts_with("the runner host's disk is almost full: its data directory has "),
            "{reason}"
        );
        assert!(reason.contains(MIN_FREE_DISK_ENV), "{reason}");
        assert!(
            !reason.contains(&dir.path().display().to_string()),
            "{reason}"
        );
    }

    #[test]
    fn a_directory_that_does_not_exist_yet_counts_its_file_systems_room() {
        let dir = tempfile::tempdir().unwrap();
        let later = dir.path().join("not/yet");
        assert!(free_bytes(&later).is_err());
        assert!(free_bytes_at(&later).unwrap() > 0);
        let places = [Place::new("its data directory", later)];
        assert!(low_space(&places, u64::MAX).is_some());
    }

    #[test]
    fn a_full_disk_is_known_by_its_error_or_its_room_after_the_failure() {
        let dir = tempfile::tempdir().unwrap();
        let enospc =
            anyhow::Error::from(io::Error::from(io::ErrorKind::StorageFull)).context("cannot copy");
        assert!(is_full(&enospc));
        let git = anyhow::anyhow!("git clone failed: fatal: write error: No space left on device")
            .context("cannot update the host's mirror");
        assert!(is_full(&git));
        let auth = anyhow::anyhow!("git fetch failed: fatal: Authentication failed");
        assert!(!is_full(&auth));
        assert!(failed_for_space(&enospc, dir.path(), 0));
        assert!(!failed_for_space(&auth, dir.path(), 1));
        assert!(!failed_for_space(&auth, dir.path(), 0));
        // No word of the cause, but the disk has less room than the host keeps.
        assert!(failed_for_space(&auth, dir.path(), u64::MAX));
    }
}
