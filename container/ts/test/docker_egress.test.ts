import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const script = fileURLToPath(new URL("../../scripts/melvbot-docker-egress", import.meta.url));

describe("melvbot-docker-egress apply", () => {
  it("upgrades the earlier rules and blocks private ranges per IP family", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "egress-"));
    const fake = (name: string, body: string) => {
      const file = path.join(dir, name);
      writeFileSync(file, `#!/bin/sh\n${body}\n`);
      chmodSync(file, 0o755);
      return file;
    };
    const rule = (rest: string) => `-A DOCKER-USER ${rest}`;
    const tag = "-m comment --comment melvbot-docker-egress -j";
    const earlier = [
      rule(`-m conntrack --ctstate RELATED,ESTABLISHED ${tag} ACCEPT`),
      ...["docker0", "br+"].flatMap((iface) => [
        rule(`-i ${iface} -p tcp -m tcp --dport 443 ${tag} ACCEPT`),
        rule(`-i ${iface} -p tcp -m tcp --dport 80 ${tag} ACCEPT`),
        rule(`-i ${iface} ${tag} DROP`),
      ]),
    ].join("\n");
    const list = fake("list", `cat <<'EOF'\n-N DOCKER-USER\n${earlier}\nEOF`);
    execFileSync("python3", [script, "apply"], {
      env: {
        ...process.env,
        MELVBOT_DOCKER_EGRESS_IPTABLES: list,
        MELVBOT_DOCKER_EGRESS_IP6TABLES: list,
        MELVBOT_DOCKER_EGRESS_IPTABLES_RESTORE: fake("v4", `cat > ${dir}/v4.rules`),
        MELVBOT_DOCKER_EGRESS_IP6TABLES_RESTORE: fake("v6", `cat > ${dir}/v6.rules`),
      },
    });
    const v4 = readFileSync(path.join(dir, "v4.rules"), "utf8");
    const v6 = readFileSync(path.join(dir, "v6.rules"), "utf8");
    assert.ok(v4.includes("-d 169.254.0.0/16 -i br+"));
    assert.ok(v4.indexOf("-d 10.0.0.0/8 -i docker0") < v4.indexOf("-i docker0 -p tcp"));
    assert.ok(v6.includes("-d fc00::/7"));
    assert.ok(!v6.includes("10.0.0.0/8"));
  });
});
