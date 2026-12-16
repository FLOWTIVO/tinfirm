#!/usr/bin/env bash
# The chart's names, beyond lint and template: every object it renders is its own, by kind,
# namespace and name, and every network has its own proxy, with the default values and with each
# ci/*.yaml (ci/networks-long-names-values.yaml has gateway names over 63 characters, which
# tinfirm.network.fullname shortens with a hash). And two releases in one namespace whose names
# share their first 22 characters get gateways of their own.
#
# Run from the repository root: `deploy/helm/check-names.sh` (the helm job in ci.yml, and
# `make helm-lint`). HELM names the command, `helm` by default, as in check-runner-pod.sh.
set -euo pipefail

read -r -a helm <<< "${HELM:-helm}"
chart=deploy/helm/tinfirm
fail() { echo "::error::$*"; exit 1; }

# One line per rendered object: its kind, its namespace (the release's when it names none) and
# its name.
objects() { # <namespace>
  awk -v ns="$1" '
    function flush() { if (kind != "" && name != "") print kind, (n != "" ? n : ns), name }
    /^---/ { flush(); kind = ""; name = ""; n = ""; meta = 0; next }
    /^kind: / { kind = $2; next }
    /^metadata:/ { meta = 1; next }
    /^[^ #]/ { meta = 0 }
    meta && /^  name: / { name = $2; gsub(/"/, "", name) }
    meta && /^  namespace: / { n = $2; gsub(/"/, "", n) }
    END { flush() }'
}

# The proxies the server's ConfigMap names, one per network.
proxies() {
  sed -n 's/^  TINFIRM_NETWORKS_[A-Z0-9]*_PROXY: //p'
}

check() { # <label> <helm template arguments...>
  local label="$1" out dup
  shift
  out="$("${helm[@]}" template tinfirm "$chart" --namespace tinfirm "$@")"
  [ -n "$(objects tinfirm <<< "$out")" ] || fail "$label: no objects read from the render"
  dup="$(objects tinfirm <<< "$out" | sort | uniq -d)"
  [ -z "$dup" ] || fail "$label renders two objects as one: $dup"
  dup="$(proxies <<< "$out" | sort | uniq -d)"
  [ -z "$dup" ] || fail "$label gives two networks one proxy: $dup"
}

check "The default values"
for values in "$chart"/ci/*.yaml; do
  check "$values" -f "$values"
done

# Two releases in one namespace: before the hash, both named their gateways
# tinfirm-production-cen-egress-<key>.
values="$chart/ci/networks-values.yaml"
gateways() { # <release>
  "${helm[@]}" template "$1" "$chart" --namespace tinfirm -f "$values" | objects tinfirm \
    | grep ' [^ ]*-egress-' || true
}
both="$(gateways tinfirm-production-central; gateways tinfirm-production-centre)"
[ "$(wc -l <<< "$both")" -gt 2 ] || fail "$values: no gateways read from the two releases"
dup="$(sort <<< "$both" | uniq -d)"
[ -z "$dup" ] || fail "Two releases in one namespace render one gateway: $dup"

echo "Every rendered object and every network's proxy is its own."
