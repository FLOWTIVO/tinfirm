#!/usr/bin/env bash
# The chart's admission policy for run pods (ADR-0115, decision 2) in a real API server, beyond
# check-runner-pod.sh, which only finds each rule in the rendered text. Against the cluster of
# KUBECONFIG, which the `kind` job of ci.yml makes from deploy/helm/kind-admission.yaml (the
# admission plugins that add tolerations to a pod, ExtendedResourceToleration and
# PodTolerationRestriction, on):
# - it applies the chart's objects of the runs' namespace for three configurations of ci/:
#   runner-pod-values.yaml (Multus, a claim of the default class, Pod Security `restricted`
#   enforced), the same with an emptyDir disk in a runs' namespace of its own, and
#   runner-pod-init-values.yaml with the chart's policy (the init container, a claim of a named
#   class): the namespace, the runs' ServiceAccount, and the two admission policies with their
#   bindings;
# - it fails on a warning of the API server's type check of the policies' expressions;
# - it writes each configuration's pod-driver.json, as the chart renders it;
# - and it runs the driver's admission battery (spec.rs, admission_battery) against them as
#   server-side dry runs, which store nothing: the test
#   a_cluster_admits_the_run_pod_and_refuses_the_battery, marked #[ignore] for every other run.
#
# Run from the repository root, against a cluster of Kubernetes 1.30 or later of its own:
#   kind create cluster --name tinfirm-admission --config deploy/helm/kind-admission.yaml
#   deploy/helm/check-run-pod-admission.sh
# HELM and KUBECTL name the commands (`helm`, `kubectl` by default; KUBECTL one program, which
# the test runs too). TEST names the test's command, which the test's arguments follow: by
# default cargo in runner/; the kind job gives the test binary that runner/ci.Dockerfile's stage
# `cluster-tests` builds.
set -euo pipefail

read -r -a helm <<< "${HELM:-helm}"
kubectl="${KUBECTL:-kubectl}"
chart=deploy/helm/tinfirm
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
fail() { echo "::error::$*"; exit 1; }

configs=()
policies=()
for name in multus multus-emptydir init; do
  case "$name" in
    multus) args=(-f "$chart/ci/runner-pod-values.yaml") ;;
    multus-emptydir) args=(-f "$chart/ci/runner-pod-values.yaml" --set runner.vm.pod.disk.volume=emptyDir
      --set runner.vm.cluster.namespace=tinfirm-runs-emptydir) ;;
    init) args=(-f "$chart/ci/runner-pod-init-values.yaml" --set runner.vm.cluster.admission=validatingAdmissionPolicy
      --set runner.vm.cluster.createNamespace=true) ;;
  esac
  render() {
    "${helm[@]}" template tinfirm "$chart" --namespace tinfirm "${args[@]}" \
      --api-versions admissionregistration.k8s.io/v1/ValidatingAdmissionPolicy "$@"
  }
  # The namespace first: the ServiceAccount is in it.
  render --show-only templates/runs-namespace.yaml | "$kubectl" apply -f -
  render --show-only templates/runs-serviceaccount.yaml --show-only templates/run-pod-admission.yaml \
    | "$kubectl" apply -f -
  # The driver's configuration: the runner ConfigMap's key pod-driver.json.
  render --show-only templates/runner-configmap.yaml \
    | awk '$0 == "  pod-driver.json: |" { on = 1; next } on && !/^    / { on = 0 } on { sub(/^    /, ""); print }' \
    > "$out/$name.json"
  [ -s "$out/$name.json" ] || fail "$name: no pod-driver.json in the runner's ConfigMap"
  configs+=("$out/$name.json")
  namespace="$(sed -n 's/^  "namespace": "\(.*\)",$/\1/p' "$out/$name.json")"
  policies+=("$namespace-pods" "$namespace-secrets")
done

# The controller manager type-checks a policy's expressions against the objects' schema once
# it has read the policy: a warning is an expression that names a field wrongly, or compares
# the wrong types, and would fail at a request.
for policy in "${policies[@]}"; do
  checked=
  for _ in $(seq 60); do
    observed="$("$kubectl" get validatingadmissionpolicy "$policy" \
      -o jsonpath='{.metadata.generation} {.status.observedGeneration}')"
    if [ "${observed% *}" = "${observed#* }" ]; then checked=1; break; fi
    sleep 1
  done
  [ -n "$checked" ] || fail "$policy: not type-checked after 60 s (is the controller manager running?)"
  warnings="$("$kubectl" get validatingadmissionpolicy "$policy" -o jsonpath='{.status.typeChecking.expressionWarnings}')"
  [ -z "$warnings" ] || fail "$policy: the type check warns: $warnings"
done

configs_list="$(printf '%s:' "${configs[@]}")"
configs_list="${configs_list%:}"
test_name=kubernetes::spec::tests::a_cluster_admits_the_run_pod_and_refuses_the_battery
if [ -n "${TEST:-}" ]; then
  read -r -a test <<< "$TEST"
else
  test=(cargo test --locked --manifest-path runner/Cargo.toml -p tinfirm-runner-host --lib --)
fi
TINFIRM_ADMISSION_POD_CONFIGS="$configs_list" KUBECTL="$kubectl" \
  "${test[@]}" --ignored --exact "$test_name" --nocapture
