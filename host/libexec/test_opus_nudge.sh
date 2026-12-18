#!/usr/bin/env bash
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo '{"message":{"model":"claude-opus-5-5"}}' >"$tmp/opus.jsonl"
echo '{"message":{"model":"claude-sonnet-5-5"}}' >"$tmp/sonnet.jsonl"

run() { jq -nc --arg p "$1" --arg t "$tmp/${2:-sonnet}.jsonl" '{prompt:$p,transcript_path:$t}' | bash "$here/opus-nudge"; }
for p in "review the architecture" "security design for tokens" "find the root cause" "the test is still failing" "Sonnet high has failed"; do
  [[ $(run "$p") == *"/model opus"* ]] || { echo "FAIL: no nudge: $p" >&2; exit 1; }
done
for p in "update the pricing" "/security-review architecture"; do
  [ -z "$(run "$p")" ] || { echo "FAIL: nudged: $p" >&2; exit 1; }
done
[ -z "$(run "find the root cause" opus)" ] || { echo "FAIL: nudged while on Opus" >&2; exit 1; }
echo ok
