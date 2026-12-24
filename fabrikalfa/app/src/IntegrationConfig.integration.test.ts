import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";

import manifest from "../package.json" with { type: "json" };
import turbo from "../turbo.json" with { type: "json" };

// ticket 4682. Turbo runs these laws as two tasks. A file that neither runs is a law nobody checks, and one that both run costs its time twice.

const app = join(import.meta.dirname, "..");
const vitest = fileURLToPath(new URL("vitest.mjs", import.meta.resolve("vitest/package.json")));

it("scenario: the tasks that turbo runs for the integration laws list every integration file exactly once, and none of them is empty", () => {
  // Plant: change the letter in one of the config's two patterns; or name another project in one script; or drop one task from `test:integration`
  // in turbo.json.
  const scripts: Record<string, string> = manifest.scripts;
  const listed = turbo.tasks["test:integration"].dependsOn.map((task) => {
    const [, options = ""] = scripts[task]?.split(" && vitest run ") ?? [];
    const args = [...options.matchAll(/'([^']*)'|\S+/g)].map(([whole, quoted]) => quoted ?? whole);
    const run = spawnSync(process.execPath, [vitest, "list", "--filesOnly", ...args], {
      cwd: app,
      encoding: "utf8",
      // A run that is not at full depth lists only the files a change reaches.
      env: { ...process.env, KALFA_QUALITY_VITEST_DEPTH: "full", VITEST: undefined, NO_COLOR: "1" },
    });
    expect(run.status, run.stderr).toBe(0);
    return run.stdout.split("\n").flatMap((line) => /src\/\S+$/.exec(line)?.[0] ?? []);
  });
  const files = readdirSync(join(app, "src"), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.integration\.test\.[cm]?[jt]sx?$/.test(file))
    .map((file) => `src/${file}`);

  expect(listed.map((half) => half.length > 0)).toEqual([true, true]);
  expect(listed.flat().toSorted()).toEqual(files.toSorted());
});
