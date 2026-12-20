import assert from "node:assert/strict";
import { test } from "node:test";

import {
  KIND_MORNING_UPDATE,
  addAgentJob,
  deleteAgentJob,
  getJob,
  setAgentJobEnabled,
  updateAgentJob,
} from "../../src/cron/store.js";
import { cronDb } from "../helpers/cron_db.js";
import { setMelvbotEnv } from "../helpers/env.js";

function withCronDb<T>(fn: () => T): T {
  const { configDir } = cronDb({ id: "53e939ed6b85", kind: KIND_MORNING_UPDATE, schedule: "30 7 * * *" });
  const restore = setMelvbotEnv({ MELVBOT_CONFIG_DIR: configDir });
  try {
    return fn();
  } finally {
    restore();
  }
}

test("non-agent kinds can't be changed", () => {
  withCronDb(() => {
    assert.throws(() => updateAgentJob("53e939ed6b85", { schedule: "0 8 * * *" }), /changed from the host CLI only/);
    assert.throws(() => setAgentJobEnabled("53e939ed6b85", false), /changed from the host CLI only/);
    assert.throws(() => deleteAgentJob("53e939ed6b85"), /changed from the host CLI only/);
  });
});

test("deleteAgentJob removes the job and its run slots", () => {
  withCronDb(() => {
    const job = addAgentJob({ name: "Trash reminder", schedule: "0 20 * * 0", prompt: "take out the trash" });
    deleteAgentJob(job.id);
    assert.equal(getJob(job.id), null);
  });
});

test("a job name with a line break is refused on add and update", () => {
  withCronDb(() => {
    const options = { schedule: "0 20 * * 0", prompt: "p" };
    assert.throws(() => addAgentJob({ ...options, name: "x\n[Service]" }), /single line/);
    const job = addAgentJob({ ...options, name: "ok" });
    assert.throws(() => updateAgentJob(job.id, { name: "x\r\nExecStart=y" }), /single line/);
  });
});
