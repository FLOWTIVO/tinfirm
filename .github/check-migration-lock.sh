#!/usr/bin/env bash
# Fails when a migration of an earlier commit changed or went (CONVENTIONS §7): a migration is
# frozen once it is on main or deployed anywhere. The lock,
# server/src/test/resources/db/migrations.sha256, lists the SHA-256 of every migration, and the
# server's MigrationLockTest checks the working tree's migrations against it. This checks the
# lock against the lock of <ref>: every line of that one must be in this one, unchanged; lines
# may only be added. A <ref> from before the lock has none: its migrations' sums, as the lock
# lists them, stand in for it.
#
# CI's server job runs it against the branch a pull request goes into and against the commit
# before a push to main; the release (release.yml, `migrations`) against the previous release's
# tag. Run from the repository root, with <ref>'s tree fetched:
#   .github/check-migration-lock.sh origin/main
set -euo pipefail

ref="${1:?usage: .github/check-migration-lock.sh <the earlier commit, tag or branch>}"
lock=server/src/test/resources/db/migrations.sha256
migrations=server/src/main/resources/db/migration
earlier="$(mktemp)"
tree="$(mktemp -d)"
trap 'rm -rf "$earlier" "$tree"' EXIT

[ -s "$lock" ] || { echo "::error file=$lock::The migration lock is missing or empty"; exit 1; }
if git cat-file -e "$ref:$lock" 2>/dev/null; then
  git show "$ref:$lock" > "$earlier"
else
  git archive "$ref" -- "$migrations" | tar -x -C "$tree"
  (cd "$tree/$migrations" && find . -type f | sed 's#^\./##' | LC_ALL=C sort | xargs -r sha256sum --) > "$earlier"
fi

changed="$(grep -F -x -v -f "$lock" "$earlier" || true)"
if [ -n "$changed" ]; then
  while IFS= read -r line; do
    echo "::error file=$lock::${line#*  } changed or went since $ref (its line there: $line). A migration is frozen once it is on main or deployed anywhere: put it back, and change the schema in a new migration (CONVENTIONS §7)"
  done <<< "$changed"
  exit 1
fi
echo "The $(wc -l < "$earlier") migrations of $ref are unchanged; $(wc -l < "$lock") in all now."
