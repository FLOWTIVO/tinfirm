#!/usr/bin/env bash
# Deploys the Compose stack to one Linux host over SSH (single-host installs, e.g. a small VM
# behind a reverse proxy or a tunnel). Builds the server image locally for the host's
# architecture, ships it with `docker save | ssh docker load`, copies the files of
# deploy/compose/ that git tracks, and restarts the stack.
#
#   deploy/compose/deploy-host.sh <user@host> [public-url] [http-port]
#
# First run on a host: generates <remote>/deploy/compose/.env with random secrets (mode 600).
# Later runs keep that .env (the file as it was also in .env.previous), switch
# TINFIRM_SERVER_IMAGE to the new image, and add LiteLLM's secrets if Compose reads none; a
# run that would change a secret Compose reads, or that fails while it changes .env, puts .env
# back and stops before the restart. Expose only the server's http-port: LiteLLM stays on the
# host's loopback, and runner hosts reach only the server (docs/operations/litellm.md).
# Requires on the host: Docker Engine + Compose v2, passwordless sudo for docker.
# To deploy every commit on main from then on, without this script: auto-deploy/ and
# docs/operations/auto-deploy.md. Pause its timer before a manual deploy with this script.
set -euo pipefail

TARGET="${1:?usage: deploy-host.sh <user@host> [public-url] [http-port]}"
PUBLIC_URL="${2:-}"
HTTP_PORT="${3:-8080}"
REMOTE_DIR="${REMOTE_DIR:-tinfirm}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SSH=(ssh -o BatchMode=yes "$TARGET")

# The files copied are those of deploy/compose that git tracks (below): a source archive, which
# has no git index, has no such list. Said before anything is built or sent.
if ! git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1 ||
  [ -z "$(git -C "$ROOT/deploy/compose" ls-files -- compose.yaml 2>/dev/null)" ]; then
  echo "deploy-host.sh copies the files of deploy/compose that git tracks: run it from a git clone of Tinfirm, not from a source archive" >&2
  exit 1
fi

arch="$("${SSH[@]}" uname -m)"
case "$arch" in
  x86_64) platform=linux/amd64 ;;
  aarch64 | arm64) platform=linux/arm64 ;;
  *) echo "unsupported architecture: $arch" >&2; exit 1 ;;
esac

revision="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)"
git -C "$ROOT" diff --quiet 2>/dev/null || revision="${revision}-dirty"
suffix="$(date -u +%Y%m%d%H%M)-${revision}"
tag="tinfirm-server:$suffix"

echo "==> building $tag for $platform"
docker buildx build --platform "$platform" --build-arg REVISION="$revision" -t "$tag" --load "$ROOT"

echo "==> shipping the image to $TARGET"
docker save --platform "$platform" "$tag" | gzip -1 | "${SSH[@]}" 'gunzip | sudo -n docker load'

echo "==> copying deploy/compose"
# Only the files git tracks there: what this machine keeps beside them, ignored by git (.env,
# .env.audit-anchor, .saml/, vpn/, any key), is its own, and the host keeps its own copies,
# which nothing here overwrites.
"${SSH[@]}" "mkdir -p ~/$REMOTE_DIR/deploy/compose && chmod 700 ~/$REMOTE_DIR"
git -C "$ROOT/deploy/compose" ls-files -z -- . |
  rsync -a --from0 --files-from=- "$ROOT/deploy/compose/" "$TARGET:$REMOTE_DIR/deploy/compose/"

echo "==> configuring and restarting"
"${SSH[@]}" TAG="$tag" PUBLIC_URL="$PUBLIC_URL" HTTP_PORT="$HTTP_PORT" REMOTE_DIR="$REMOTE_DIR" bash -s <<'REMOTE'
set -euo pipefail
cd ~/"$REMOTE_DIR"/deploy/compose
# .env as Compose reads it (compose-go's dotenv): a key may have a byte order mark before it
# (the file's first), blanks before it (a nonbreaking space too), `export ` before it, blanks
# around its `=`, or `:` in place of `=`, and the last line that sets a key wins. A line of the
# key alone takes it from Compose's own environment. In bytes (LC_ALL=C): `line` is the line
# from its key on.
DOTENV_LINE='
  BEGIN { bom = "\357\273\277"; nbsp = "\302\240"; nel = "\302\205" }
  {
    line = $0
    if (NR == 1 && index(line, bom) == 1) line = substr(line, 4)
    for (;;) {
      c = substr(line, 1, 1)
      if (c == " " || c == "\t" || c == "\v" || c == "\f" || c == "\r") line = substr(line, 2)
      else if (index(line, nbsp) == 1 || index(line, nel) == 1) line = substr(line, 3)
      else break
    }
    sub(/^export[ \t]+/, "", line)
  }'
lines() { # key -> the numbers of the lines that set it
  LC_ALL=C awk -v k="$1" "$DOTENV_LINE"'
    index(line, k) == 1 && substr(line, length(k) + 1) ~ /^[ \t]*([=:]|\r?$)/ { print NR }
  ' .env
}
value() { # key -> its value as Compose reads it, quotes removed
  local v
  v="$(LC_ALL=C awk -v k="$1" "$DOTENV_LINE"'
    index(line, k) == 1 && substr(line, length(k) + 1) ~ /^[ \t]*[=:]/ {
      v = substr(line, length(k) + 1); sub(/^[ \t]*[=:][ \t]*/, "", v); sub(/[ \t\r]+$/, "", v)
    }
    END { print v }' .env)"
  v="${v#\"}" v="${v%\"}"
  v="${v#\'}" v="${v%\'}"
  printf '%s' "$v"
}
# What Compose itself reads for a key from .env: "unset", or a digest of the value, so that no
# value is printed. The check that counts, where the parsing above may miss a form Compose
# takes.
probe="$(mktemp)"
# Set while this deploy changes a .env it found: a failure in that time, a check of Compose's
# reading too, puts .env back as it was.
env_editing=
on_exit() {
  local status=$?
  rm -f "$probe"
  if [ "$status" != 0 ] && [ -n "$env_editing" ]; then
    cp -p .env.previous .env
    echo ".env is back as it was, and nothing was restarted" >&2
  fi
}
trap on_exit EXIT
compose_reads() { # key
  local out
  printf 'name: env-probe\nservices:\n  probe:\n    image: probe\n    environment:\n      IS_SET: "${%s+set}"\n      VALUE: "${%s-}"\n' "$1" "$1" > "$probe"
  out="$(sudo -n docker compose --project-directory . --env-file .env -f "$probe" config 2>/dev/null)" || {
    echo "docker compose cannot read .env" >&2
    return 1
  }
  case "$out" in
    *'IS_SET: set'* | *'IS_SET: "set"'*) printf '%s' "$out" | sha256sum | cut -d' ' -f1 ;;
    *) echo unset ;;
  esac
}
# The keys this script adds when missing: once Compose reads one, its value must stay. `before`:
# what Compose read of each from the .env this deploy found.
KEPT=(LITELLM_MASTER_KEY LITELLM_SALT_KEY LITELLM_DB_PASSWORD TINFIRM_COMPANY_NAME)
declare -A before=()
set_image() { # key value: every line that sets key, in any form, becomes one key=value line
  LC_ALL=C awk -v k="$1" -v v="$2" "$DOTENV_LINE"'
    index(line, k) == 1 && substr(line, length(k) + 1) ~ /^[ \t]*([=:]|\r?$)/ {
      if (!done) print k "=" v
      done = 1
      next
    }
    { print }
    END { if (!done) print k "=" v }
  ' .env > .env.new
  chmod 600 .env.new
  mv -f .env.new .env
}
if [ ! -f .env ]; then
  [ -n "$PUBLIC_URL" ] || { echo "first deployment needs the public URL argument" >&2; exit 1; }
  umask 077
  hex() { openssl rand -hex "$1"; }
  cat > .env <<ENV
# Tinfirm single-host deployment on $(hostname), generated $(date -u +%FT%TZ). Keep secret (mode 600).
POSTGRES_PASSWORD=$(hex 24)
TINFIRM_OWNER_PASSWORD=$(hex 24)
TINFIRM_APP_PASSWORD=$(hex 24)
TINFIRM_HTTP_BIND=0.0.0.0
TINFIRM_HTTP_HOST_PORT=$HTTP_PORT
TINFIRM_DB_HOST_PORT=5432
TINFIRM_PUBLIC_URL=$PUBLIC_URL
TINFIRM_VAULT_KEYS=prod1:$(openssl rand -base64 32)
TINFIRM_VAULT_ACTIVE_KEY=prod1
TINFIRM_BOOTSTRAP_ADMIN_EMAIL=admin@example.com
TINFIRM_BOOTSTRAP_ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
TINFIRM_COMPANY_NAME=My Company
TINFIRM_SERVER_IMAGE=$TAG
TINFIRM_SERVER_MEM_LIMIT=1g
TINFIRM_JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=60.0 -XX:+ExitOnOutOfMemoryError
KEYCLOAK_ADMIN_PASSWORD=$(hex 16)
TINFIRM_OIDC_CLIENT_SECRET=$(hex 16)
TINFIRM_OIDC_TEST_USER_PASSWORD=$(hex 16)
ENV
  chmod 600 .env
  echo "generated .env (edit TINFIRM_BOOTSTRAP_* and TINFIRM_COMPANY_* before the first start if needed)"
else
  # The file as it was, for a deploy that went wrong (mode 600, as .env), and what Compose read
  # from it of the keys that must not change.
  cp -p .env .env.previous
  chmod 600 .env.previous
  env_editing=1
  for key in "${KEPT[@]}"; do before[$key]="$(compose_reads "$key")" || exit 1; done
  set_image TINFIRM_SERVER_IMAGE "$TAG"
fi
# LiteLLM's secrets (docs/operations/litellm.md), for a new .env and for a kept one that
# lacks them. Added only when missing: a new salt key would make the stored provider keys
# unreadable.
add_secret() { # key value: appended only when no line sets the key and Compose reads none
  local reads
  [ -z "$(lines "$1")" ] || return 0
  reads="$(compose_reads "$1")" || exit 1
  [ "$reads" = unset ] || return 0
  [ -z "$(tail -c 1 .env)" ] || echo >> .env
  printf '%s=%s\n' "$1" "$2" >> .env
  echo "added $1 to .env"
}
add_secret LITELLM_MASTER_KEY "sk-$(openssl rand -hex 32)"
add_secret LITELLM_SALT_KEY "$(openssl rand -hex 32)"
add_secret LITELLM_DB_PASSWORD "$(openssl rand -hex 24)"
# The company of compose.yaml (key `main`, ADR-0075) is named by TINFIRM_COMPANY_NAME. A .env
# may name it TINFIRM_BOOTSTRAP_COMPANY_NAME, which the server does not read: carry
# the name over once, so that the server adopts that company by its name instead of creating
# a second one.
if [ -n "$(value TINFIRM_BOOTSTRAP_COMPANY_NAME)" ]; then
  add_secret TINFIRM_COMPANY_NAME "$(value TINFIRM_BOOTSTRAP_COMPANY_NAME)"
fi
# Nothing that Compose read before reads otherwise now: else the file goes back as it was, and
# the stack is not touched.
if [ "${#before[@]}" -gt 0 ]; then
  for key in "${KEPT[@]}"; do
    [ "${before[$key]}" != unset ] || continue
    now="$(compose_reads "$key")" || exit 1
    if [ "$now" != "${before[$key]}" ]; then
      echo "this deploy would change $key as Compose reads it from .env" >&2
      exit 1
    fi
  done
fi
env_editing=
# The host's overlays: TINFIRM_COMPOSE_OVERLAYS in .env, file names beside compose.yaml with
# blanks between them (compose.tls.yaml, compose.entra.yaml). They are named in every `up`:
# --remove-orphans would otherwise remove their services, the TLS overlay's Caddy among them.
files=(-f compose.yaml)
overlays="$(value TINFIRM_COMPOSE_OVERLAYS)"
for overlay in $overlays; do
  case "$overlay" in
    compose.yaml | */* | *[!A-Za-z0-9._-]*)
      echo "TINFIRM_COMPOSE_OVERLAYS in .env names '$overlay': give file names of deploy/compose, such as compose.tls.yaml" >&2
      exit 1
      ;;
  esac
  [ -f "$overlay" ] || { echo "TINFIRM_COMPOSE_OVERLAYS in .env names $overlay, which deploy/compose does not have" >&2; exit 1; }
  files+=(-f "$overlay")
done
sudo -n docker compose "${files[@]}" --env-file .env up -d --no-build --remove-orphans
for _ in $(seq 1 60); do
  port="$(value TINFIRM_HTTP_HOST_PORT)"
  if curl -fs -o /dev/null "http://127.0.0.1:${port}/api/system/info"; then echo "server is up on port ${port}"; exit 0; fi
  sleep 3
done
echo "server did not become ready; see: sudo docker logs tinfirm-server-1" >&2
exit 1
REMOTE

echo "==> done: $tag"
