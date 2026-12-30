import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { withTempDir } from "../helpers/temp.js";

const scriptsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../scripts");

function writeExecutable(file: string, body: string): void {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

// smoke-eval.sh: a stub melvbot-compose stands in for the container exec.
test("smoke-eval: a failing exec is FAIL and exits 1, even when its stderr matches the expectation", async () => {
  await withTempDir("smoke-eval-", (dir) => {
    const compose = path.join(dir, "compose");
    writeExecutable(compose, "echo 'sudo: pong' >&2\nexit 1");
    const prompts = path.join(dir, "prompts.json");
    writeFileSync(prompts, JSON.stringify([{ id: "greeting", prompt: "hi", expect: "pong" }]));
    const run = spawnSync("sh", [path.join(scriptsDir, "smoke-eval.sh"), prompts], {
      env: { ...process.env, MELVBOT_COMPOSE_BIN: compose, TMPDIR: dir },
      encoding: "utf8",
    });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /^FAIL greeting/m);
    assert.doesNotMatch(run.stdout, /PASS greeting/);
  });
});

test("smoke-eval: log lines on stdout are not a reply; no reply is FAIL", async () => {
  await withTempDir("smoke-eval-", (dir) => {
    const compose = path.join(dir, "compose");
    writeExecutable(compose, "echo 'assistant_turn pong'");
    const prompts = path.join(dir, "prompts.json");
    writeFileSync(prompts, JSON.stringify([{ id: "empty", prompt: "hi", expect: "pong" }]));
    const run = spawnSync("sh", [path.join(scriptsDir, "smoke-eval.sh"), prompts], {
      env: { ...process.env, MELVBOT_COMPOSE_BIN: compose, TMPDIR: dir },
      encoding: "utf8",
    });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /^FAIL empty/m);
  });
});

test("smoke-eval: a matching stdout reply is PASS and exits 0", async () => {
  await withTempDir("smoke-eval-", (dir) => {
    const compose = path.join(dir, "compose");
    writeExecutable(compose, "echo 'assistant_turn {}'\nprintf '\\n<<REPLY>>pong'");
    const prompts = path.join(dir, "prompts.json");
    // "\\bpong\\b" in JSON: backslashes in the expectation must reach grep intact.
    writeFileSync(prompts, JSON.stringify([{ id: "greeting", prompt: "hi", expect: "\\bpong\\b" }]));
    const run = spawnSync("sh", [path.join(scriptsDir, "smoke-eval.sh"), prompts], {
      env: { ...process.env, MELVBOT_COMPOSE_BIN: compose, TMPDIR: dir },
      encoding: "utf8",
    });
    assert.equal(run.status, 0);
    assert.match(run.stdout, /^PASS greeting/m);
  });
});

// daily-maint-melvbot.sh: sourced with DAILY_MAINT_SOURCE_ONLY=1; docker and date are stubbed on PATH.
type RebuildCase = { day: string; imageChanged: boolean; buildFails?: boolean; unstable?: boolean };

async function runWeeklyRebuild(c: RebuildCase): Promise<{ status: number | null; docker: string }> {
  return withTempDir("maint-rebuild-", (dir) => {
    const bin = path.join(dir, "bin");
    const dockerLog = path.join(dir, "docker.log");
    const built = path.join(dir, "built");
    mkdirSync(bin);
    writeExecutable(
      path.join(bin, "docker"),
      [
        `echo "$*" >> "${dockerLog}"`,
        `case "$*" in`,
        `  *"image inspect"*) if [ -f "${built}" ]; then echo "${c.imageChanged ? "sha256:new" : "sha256:old"}"; else echo "sha256:old"; fi ;;`,
        `  *"State.Running"*) echo "${c.unstable ? "false 3" : "true 0"}" ;;`,
        `  *" build "*)${c.buildFails ? "exit 1" : `touch "${built}"`} ;;`,
        `esac`,
      ].join("\n"),
    );
    writeExecutable(path.join(bin, "sleep"), "exit 0");
    writeExecutable(path.join(bin, "date"), `if [ "$1" = "+%u" ]; then echo ${c.day}; else exec /bin/date "$@"; fi`);
    const run = spawnSync(
      "sh",
      ["-c", '. "$0"; run_weekly_melvbot_rebuild', "./daily-maint-melvbot.sh"],
      {
        cwd: scriptsDir,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          DAILY_MAINT_SOURCE_ONLY: "1",
          LOG: path.join(dir, "maint.log"),
          STATE_DIR: dir,
          COMPOSE_FILE: path.join(dir, "docker-compose.yml"),
        },
        encoding: "utf8",
      },
    );
    const docker = existsSync(dockerLog) ? readFileSync(dockerLog, "utf8") : "";
    return { status: run.status, docker };
  });
}

test("weekly rebuild on Sunday recreates the container only when the image ID changed", async () => {
  const changed = await runWeeklyRebuild({ day: "7", imageChanged: true });
  assert.equal(changed.status, 0);
  assert.match(changed.docker, /build --pull --no-cache melvbot/);
  assert.match(changed.docker, /up -d --force-recreate melvbot/);

  const unchanged = await runWeeklyRebuild({ day: "7", imageChanged: false });
  assert.equal(unchanged.status, 0);
  assert.match(unchanged.docker, /build --pull --no-cache melvbot/);
  assert.doesNotMatch(unchanged.docker, /up -d/);
});

test("weekly rebuild restores the previous image and fails when the recreated container is unstable", async () => {
  const result = await runWeeklyRebuild({ day: "7", imageChanged: true, unstable: true });
  assert.notEqual(result.status, 0);
  assert.match(result.docker, /tag sha256:old melvbot-ts:prev/);
  assert.match(result.docker, /tag melvbot-ts:prev melvbot-ts:latest/);
  assert.match(result.docker, /up -d --no-build --force-recreate melvbot/);
});

test("weekly rebuild returns non-zero and does not recreate when the build fails", async () => {
  const result = await runWeeklyRebuild({ day: "7", imageChanged: true, buildFails: true });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.docker, /up -d/);
});

test("sdk update steps get a HOME when systemd runs the script without one", async () => {
  await withTempDir("sdk-home-", (dir) => {
    const log = path.join(dir, "log");
    const env: NodeJS.ProcessEnv = { ...process.env, LOG: log, CLAUDE_SDK_TS_DIR: dir };
    delete env.HOME;
    const run = spawnSync("sh", ["-c", '. "$0"; _sdk_in_ts sh -c \'echo "home=$HOME"\'', "./daily-maint-claude-sdk.sh"], {
      cwd: scriptsDir,
      env,
      encoding: "utf8",
    });
    assert.equal(run.status, 0);
    assert.match(readFileSync(log, "utf8"), /^home=\/home\/melvbot$/m);
  });
});

// Full SDK upgrade with git, npm and the helpers stubbed; every call lands in one log.
async function runSdkUpdate(c: { ci?: string; dirty?: boolean }): Promise<{ status: number | null; calls: string }> {
  return withTempDir("sdk-update-", (dir) => {
    const bin = path.join(dir, "bin");
    const calls = path.join(dir, "calls.log");
    mkdirSync(bin);
    const stub = (name: string, body = ""): void =>
      writeExecutable(path.join(bin, name), `echo "${name} $*" >> "${calls}"\n${body}`);
    stub("npm");
    stub("chown");
    mkdirSync(path.join(dir, "node_modules"));
    stub("dverify");
    stub("ddeploy");
    stub("ci-gate", `echo ${c.ci ?? "pass"}`);
    stub("curl", `echo '{"dist-tags":{"latest":"2.0.0"},"time":{"2.0.0":"2020-01-01T00:00:00Z"}}'`);
    stub(
      "git",
      [
        `case "$*" in`,
        `  *show-current*) echo main ;;`,
        `  *--porcelain*) ${c.dirty ? "echo ' M x'" : ":"} ;;`,
        `  *rev-parse*) echo abc ;;`,
        `esac`,
      ].join("\n"),
    );
    writeExecutable(path.join(bin, "id"), "echo 0");
    writeExecutable(path.join(bin, "runuser"), 'shift 3\nexec "$@"');
    writeFileSync(path.join(dir, "package.json"), "{}");
    writeFileSync(
      path.join(dir, "package-lock.json"),
      JSON.stringify({ packages: { "node_modules/@anthropic-ai/claude-agent-sdk": { version: "1.0.0" } } }),
    );
    const prelude = ["log", "record_change", "record_fail_detail", "mark_warn", "run_post_maint_functional_tests"]
      .map((fn) => `${fn}() { :; }`)
      .join("; ");
    const run = spawnSync("sh", ["-c", `${prelude}; . "$0"; run_claude_sdk_update`, "./daily-maint-claude-sdk.sh"], {
      cwd: scriptsDir,
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        LOG: path.join(dir, "log"),
        MELVBOT_REPO: dir,
        CLAUDE_SDK_TS_DIR: dir,
        CLAUDE_SDK_CI_GATE: path.join(bin, "ci-gate"),
      },
      encoding: "utf8",
    });
    return { status: run.status, calls: readFileSync(calls, "utf8") };
  });
}

test("sdk update deploys only after the push passes CI, without install scripts", async () => {
  const { status, calls } = await runSdkUpdate({});
  assert.equal(status, 0);
  // Root-owned leftovers in node_modules are handed back before npm runs.
  assert.match(calls, /chown -R -h melvbot: \S+node_modules\n[\s\S]*npm install .*--ignore-scripts/);
  assert.match(calls, /commit -q -m Update packages/);
  assert.match(calls, /push -q origin main[\s\S]*ci-gate abc[\s\S]*ddeploy \n/);
  assert.doesNotMatch(calls, /--no-ci/);
});

test("sdk update reverts and never deploys when CI fails", async () => {
  const { status, calls } = await runSdkUpdate({ ci: "fail" });
  assert.notEqual(status, 0);
  assert.match(calls, /revert --no-commit HEAD[\s\S]*push -q origin main/);
  assert.doesNotMatch(calls, /^ddeploy/m);
});

test("sdk update holds when the checkout has local changes", async () => {
  const { status, calls } = await runSdkUpdate({ dirty: true });
  assert.equal(status, 0);
  assert.doesNotMatch(calls, /^(npm|ddeploy)|push/m);
});

test("maint confines both bot-writable folders with nosymfollow", async () => {
  await withTempDir("maint-confine-", (dir) => {
    const calls = path.join(dir, "calls.log");
    writeExecutable(path.join(dir, "mount"), `echo "$*" >> "${calls}"`);
    const run = spawnSync("sh", ["-c", '. "$0"; _confine_data_dirs', "./daily-maint-melvbot.sh"], {
      cwd: scriptsDir,
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        DAILY_MAINT_SOURCE_ONLY: "1",
        MELVBOT_DATA: "/data",
        LOG: path.join(dir, "log"),
      },
      encoding: "utf8",
    });
    assert.equal(run.status, 0);
    const got = readFileSync(calls, "utf8");
    for (const sub of ["config", "runtime"]) {
      assert.ok(got.includes(`remount,bind,nosymfollow /data/${sub}\n`));
    }
  });
});

test("cron installer skips jobs that could add unit lines or leave the unit folder", async () => {
  await withTempDir("cron-units-", (dir) => {
    const code = [
      "import sqlite3, sys, runpy, pathlib",
      "m = runpy.run_path(sys.argv[1])",
      "d = pathlib.Path(sys.argv[2])",
      "c = sqlite3.connect(d / 'j.db')",
      "c.execute('create table cron_jobs (id, name, schedule, on_calendar, enabled)')",
      "rows = [('abc', 'ok', '0 7 * * *', None), ('bad1', 'x\\n[Service]', '0 7 * * *', None),",
      "        ('bad2', 'y', '', '*-*-* 1:00\\nX=1'), ('../up', 'z', '0 7 * * *', None)]",
      "c.executemany('insert into cron_jobs values (?, ?, ?, ?, 1)', rows)",
      "c.commit()",
      "_, skipped = m['write_units_from_db'](db_path=d / 'j.db', out_dir=d / 'out')",
      "print(sorted(skipped), sorted(p.name for p in (d / 'out').iterdir()))",
    ].join("\n");
    const run = spawnSync("python3", ["-I", "-c", code, path.join(scriptsDir, "install-cron-timers.py"), dir], {
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(
      run.stdout.trim(),
      "['../up', 'bad1', 'bad2'] ['melvbot-cron-abc.service', 'melvbot-cron-abc.timer']",
    );
  });
});

// apt age gate: security waits one night, the rest 3 days, kernel/docker 7 days even from -security.
test("apt_min_age_for: security 23h, other 3d, kernel and docker 7d even from -security", () => {
  const script = path.join(scriptsDir, "daily-maint-melvbot.sh");
  const fixture = path.resolve(scriptsDir, "../ts/test/fixtures/apt_min_age.sh");
  const run = spawnSync("bash", [fixture, script], { encoding: "utf8" });
  assert.equal(run.status, 0);
  assert.deepEqual(run.stdout.trim().split("\n"), ["82800", "259200", "604800", "604800"]);
});
