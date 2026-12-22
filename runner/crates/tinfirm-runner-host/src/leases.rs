//! Which directories of a cache on this host the runs hold right now: the session homes
//! ([`crate::homes`]) and the unpacked skills ([`crate::skills`]). Maintenance never deletes a
//! directory that a run holds.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use crate::util::lock;

/// The directories that runs hold, each with how many hold it. Clones share them.
#[derive(Debug, Clone, Default)]
pub(crate) struct Leases {
    held: Arc<Mutex<HashMap<PathBuf, usize>>>,
}

/// A directory in use by a run. Dropping it releases the directory.
#[derive(Debug)]
pub struct Lease {
    leases: Leases,
    path: PathBuf,
}

impl Leases {
    /// Marks `path` as in use until the lease is dropped.
    pub(crate) fn take(&self, path: PathBuf) -> Lease {
        *lock(&self.held).entry(path.clone()).or_default() += 1;
        Lease {
            leases: self.clone(),
            path,
        }
    }

    /// The directories held right now. Nobody takes or releases one while the guard lives, so
    /// whoever deletes a directory checks and renames it under it.
    pub(crate) fn held(&self) -> MutexGuard<'_, HashMap<PathBuf, usize>> {
        lock(&self.held)
    }
}

impl Lease {
    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        let mut held = self.leases.held();
        if let Some(count) = held.get_mut(&self.path) {
            *count -= 1;
            if *count == 0 {
                held.remove(&self.path);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_directory_is_held_until_its_last_lease_goes() {
        let leases = Leases::default();
        let path = PathBuf::from("/data/skills/a");
        let first = leases.take(path.clone());
        let second = leases.clone().take(path.clone());
        assert_eq!(first.path(), path);
        drop(first);
        assert!(leases.held().contains_key(&path));
        drop(second);
        assert!(leases.held().is_empty());
    }
}
