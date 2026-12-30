#!/bin/sh
# Sourced by daily-maint-melvbot.sh. Nightly, age-gated upgrade of @anthropic-ai/claude-agent-sdk:
# act only when npm's latest is newer than the package-lock version AND was published at least
# CLAUDE_SDK_MIN_AGE_DAYS ago, and the checkout is a clean main matching GitHub. Then npm install
# (no install scripts), type check, full tests, commit the two package files, push, wait for CI,
# deploy and run the post-maint checks. Any failure reverts the commit (and pushes the revert),
# restores the packages and redeploys if the deploy already ran.
# The unit runs as root: npm, git, tests and ddeploy run as the repo owner.
# Expects LOG, MELVBOT_REPO, log(), record_change(), record_fail_detail(), mark_warn(),
# run_post_maint_functional_tests(). MAINT_DRY_RUN=1 only checks and logs.

CLAUDE_SDK_PKG="@anthropic-ai/claude-agent-sdk"
CLAUDE_SDK_URL="${CLAUDE_SDK_URL:-https://registry.npmjs.org/$CLAUDE_SDK_PKG}"
CLAUDE_SDK_MIN_AGE_DAYS="${CLAUDE_SDK_MIN_AGE_DAYS:-3}"
CLAUDE_SDK_TS_DIR="${CLAUDE_SDK_TS_DIR:-$MELVBOT_REPO/ts}"

_sdk_installed() {
    jq -r --arg p "node_modules/$CLAUDE_SDK_PKG" '.packages[$p].version // empty' "$CLAUDE_SDK_TS_DIR/package-lock.json"
}

CLAUDE_SDK_USER="${CLAUDE_SDK_USER:-melvbot}"
CLAUDE_SDK_CI_GATE="${CLAUDE_SDK_CI_GATE:-$MELVBOT_REPO/../host/libexec/ci-gate}"
CLAUDE_SDK_CI_TRIES="${CLAUDE_SDK_CI_TRIES:-40}" # x 30 s = 20 min

# systemd runs this without HOME; dverify/ddeploy resolve the repo from $HOME.
_sdk_as_user() {
    if [ "$(id -u)" = 0 ]; then
        runuser -u "$CLAUDE_SDK_USER" -- env HOME="/home/$CLAUDE_SDK_USER" PATH="$PATH" "$@"
    else
        HOME="${HOME:-/home/$CLAUDE_SDK_USER}" "$@"
    fi
}

_sdk_in_ts() { (cd "$CLAUDE_SDK_TS_DIR" && _sdk_as_user "$@" >>"$LOG" 2>&1); }

_sdk_git() { _sdk_as_user git -C "$MELVBOT_REPO" "$@"; }

_sdk_commit() {
    _sdk_git commit -q -m "Update packages" -m "Co-Authored-By: Claude <noreply@anthropic.com>" "$@" >>"$LOG" 2>&1
}

_sdk_push() { _sdk_git push -q origin main >>"$LOG" 2>&1; }

# The push must carry this bump and nothing else, and ddeploy refuses a dirty tree.
_sdk_ready() {
    [ "$(_sdk_git branch --show-current 2>>"$LOG")" = main ] \
        && [ -z "$(_sdk_git status --porcelain --untracked-files=no 2>>"$LOG")" ] \
        && _sdk_git fetch -q origin main >>"$LOG" 2>&1 \
        && [ "$(_sdk_git rev-parse HEAD)" = "$(_sdk_git rev-parse origin/main)" ]
}

_sdk_wait_ci() {
    _sha="$(_sdk_git rev-parse HEAD)" || return 1
    _i=0
    while [ "$_i" -lt "$CLAUDE_SDK_CI_TRIES" ]; do
        case "$(_sdk_as_user "$CLAUDE_SDK_CI_GATE" "$_sha")" in
            pass) return 0 ;;
            fail) return 1 ;;
        esac
        _i=$((_i + 1))
        sleep 30
    done
    return 1
}

_sdk_restore() {
    _sdk_as_user cp "$1/package.json" "$1/package-lock.json" "$CLAUDE_SDK_TS_DIR/"
    _sdk_in_ts npm ci --ignore-scripts --cache "$1/npm"
}

run_claude_sdk_update() {
    command -v jq >/dev/null 2>&1 || { log "claude sdk: jq missing"; return 1; }
    _json="$(curl -fsS --max-time 20 "$CLAUDE_SDK_URL" 2>/dev/null)" || { log "claude sdk: registry fetch failed"; return 1; }
    _new="$(printf '%s' "$_json" | jq -r '.["dist-tags"].latest // empty')"
    _pub="$(printf '%s' "$_json" | jq -r --arg v "$_new" '.time[$v] // empty')"
    _old="$(_sdk_installed)"
    if [ -z "$_new" ] || [ -z "$_pub" ] || [ -z "$_old" ]; then
        log "claude sdk: could not determine versions (new=$_new old=$_old)"
        return 1
    fi
    if [ "$_new" = "$_old" ] || [ "$(printf '%s\n%s\n' "$_old" "$_new" | sort -V | tail -n1)" != "$_new" ]; then
        log "claude sdk: $_old is current"
        return 0
    fi
    _age=$(( ($(date +%s) - $(date -d "$_pub" +%s)) / 86400 ))
    if [ "$_age" -lt "$CLAUDE_SDK_MIN_AGE_DAYS" ]; then
        log "claude sdk: $_new is ${_age}d old (< ${CLAUDE_SDK_MIN_AGE_DAYS}d); holding $_old"
        return 0
    fi
    if [ "${MAINT_DRY_RUN:-}" = 1 ]; then
        log "claude sdk: [dry-run] would upgrade $_old -> $_new (${_age}d old)"
        return 0
    fi

    if ! _sdk_ready; then
        log "claude sdk: checkout is not a clean, current main; holding $_old"
        mark_warn "claude sdk held"
        return 0
    fi

    # Files left by an earlier root run make npm fail with EACCES; hand them back first.
    if [ "$(id -u)" = 0 ] && [ -d "$CLAUDE_SDK_TS_DIR/node_modules" ]; then
        chown -R -h "$CLAUDE_SDK_USER:" "$CLAUDE_SDK_TS_DIR/node_modules" >>"$LOG" 2>&1 \
            || log "claude sdk: could not fix node_modules ownership"
    fi

    _tmp="$(_sdk_as_user mktemp -d)" || return 1
    _sdk_as_user cp "$CLAUDE_SDK_TS_DIR/package.json" "$CLAUDE_SDK_TS_DIR/package-lock.json" "$_tmp/"
    _committed=0
    _pushed=0
    _deployed=0
    _step=install
    if _sdk_in_ts npm install "$CLAUDE_SDK_PKG@$_new" --save --ignore-scripts --cache "$_tmp/npm" \
        && _step=typecheck && _sdk_in_ts dverify --check \
        && _step=tests && _sdk_in_ts dverify --all \
        && _step=commit && _sdk_commit -- ts/package.json ts/package-lock.json && _committed=1 \
        && _step=push && _sdk_push && _pushed=1 \
        && _step=ci && _sdk_wait_ci \
        && _step=ddeploy && _deployed=1 && _sdk_in_ts ddeploy \
        && _step=post-maint && run_post_maint_functional_tests; then
        :
    else
        log "claude sdk: $_new failed at $_step; rolling back to $_old"
        if [ "$_pushed" = 1 ]; then
            _sdk_git revert --no-commit HEAD >>"$LOG" 2>&1 && _sdk_commit && _sdk_push \
                || log "claude sdk: could not push the revert; check main"
        elif [ "$_committed" = 1 ]; then
            _sdk_git reset -q HEAD~1 >>"$LOG" 2>&1
        fi
        _sdk_restore "$_tmp"
        [ "$_deployed" = 1 ] && _sdk_in_ts ddeploy --no-ci
        record_fail_detail "claude sdk update" "$_new failed at $_step; rolled back to $_old"
        _sdk_as_user rm -rf "$_tmp"
        return 1
    fi
    _sdk_as_user rm -rf "$_tmp"
    record_change "claude-agent-sdk" "$_old" "$_new"
    return 0
}
