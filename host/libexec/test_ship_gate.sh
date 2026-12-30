#!/usr/bin/env bash
set -euo pipefail

readonly GATE="${HOME}/melvbot-storage/host/libexec/ship-gate"
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp}"' EXIT
git init -q --bare "${tmp}/remote.git"
git clone -q "${tmp}/remote.git" "${tmp}/repo" 2>/dev/null
cd "${tmp}/repo"
git config user.name t
git config user.email t@example.com
git checkout -q -b main
mkdir container
echo a >container/f
git add container
git commit -q -m a
git push -q -u origin main

gate() { # gate <message> [ci]: exit status of the hook
  printf 'echo %s\n' "${2:-pass}" >"${tmp}/ci"
  chmod +x "${tmp}/ci"
  local rc=0
  jq -n --arg m "$1" '{last_assistant_message: $m}' |
    SHIP_GATE_REPO="${tmp}/repo" CI_GATE="${tmp}/ci" XDG_STATE_HOME="${tmp}/state" bash "${GATE}" 2>/dev/null || rc=$?
  echo "${rc}"
}
expect() { [ "$2" = "$3" ] || { echo "FAIL: $1: got $3, want $2" >&2; exit 1; }; }

expect "paste request blocked" 2 "$(gate 'Run ! dpush now.')"
expect "request without ! blocked" 2 "$(gate 'Please run dpush.')"
mkdir -p "${tmp}/state" && echo "$(git rev-parse HEAD:container) id" >"${tmp}/state/ddeploy-tree"
expect "describing the hook passes" 0 "$(gate 'It makes me run `dpush` when needed.')"
expect "asking the user to deploy passes" 0 "$(gate 'Run ! ddeploy to deploy.')"
rm "${tmp}/state/ddeploy-tree"
expect "undeployed but CI not green passes" 0 "$(gate 'done' wait)"
expect "green and undeployed blocks" 2 "$(gate 'done')"
expect "same deploy asked once" 0 "$(gate 'done')"
echo b >>container/f
expect "dirty tree blocks" 2 "$(gate 'done')"
expect "same change asked once" 0 "$(gate 'done')"
git commit -q -am b
expect "unpushed commit blocks" 2 "$(gate 'done')"
git push -q
echo "$(git rev-parse HEAD~1:container) id" >"${tmp}/state/ddeploy-tree"
expect "host-only change passes" 0 "$(gate 'done')"
mkdir -p container/ts && echo c >container/ts/x && git add container/ts/x && git commit -q -m c && git push -q
expect "image change blocks" 2 "$(gate 'done')"
echo "$(git rev-parse HEAD:container) id" >"${tmp}/state/ddeploy-tree"
expect "pushed and deployed passes" 0 "$(gate 'done')"
echo "ship-gate tests passed"
