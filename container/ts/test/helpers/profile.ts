import { writeFileSync } from "node:fs";
import path from "node:path";

import { tempDir } from "./temp.js";

/** Points MELVBOT_CONFIG_DIR at a temp profile.toml so tests never read the real one. */
export function withProfile(text: string): void {
  const dir = tempDir("melvbot-profile-");
  writeFileSync(path.join(dir, "profile.toml"), text);
  process.env.MELVBOT_CONFIG_DIR = dir;
}

export const FIXTURE_PROFILE = 'owner1 = "Alice"\nowner2 = "Bob"\ncard1 = "CardOne"\ncard2 = "CardTwo"\n';
