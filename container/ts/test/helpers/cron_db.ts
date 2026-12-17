import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { tempDir } from "./temp.js";

/** A fresh config dir whose cron_jobs.db has the schema and one enabled job of `kind`; point MELVBOT_CONFIG_DIR at it. */
export function cronDb(job: { id: string; kind: string; schedule: string }): { configDir: string; dbPath: string } {
  const configDir = path.join(tempDir("melvbot-cron-"), "config");
  mkdirSync(configDir, { recursive: true });
  const dbPath = path.join(configDir, "cron_jobs.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE cron_jobs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, schedule TEXT NOT NULL, prompt TEXT,
      engine TEXT NOT NULL, project TEXT, on_calendar TEXT NOT NULL, enabled INTEGER NOT NULL,
      script TEXT, kind TEXT NOT NULL
    );
    CREATE TABLE cron_run_slots (
      job_id TEXT NOT NULL, slot TEXT NOT NULL, claimed_at TEXT NOT NULL,
      PRIMARY KEY (job_id, slot)
    );
  `);
  db.prepare(
    "INSERT INTO cron_jobs (id, name, schedule, prompt, engine, on_calendar, enabled, kind) VALUES (?, 'Job', ?, '', 'assistant', ?, 1, ?)",
  ).run(job.id, job.schedule, job.schedule, job.kind);
  db.close();
  return { configDir, dbPath };
}
