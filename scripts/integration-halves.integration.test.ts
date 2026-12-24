import { execFileSync } from "node:child_process";
import { globSync } from "node:fs";
import { join, relative } from "node:path";

import { expect, it } from "vitest";

// ticket 4682. Turbo runs the app's integration laws as two tasks. A file that neither runs is a law nobody checks, and one that both run costs
// its time twice. This law is not one of the app's own: there it would be in one half, and go missing with it.

const root = join(import.meta.dirname, "..");
const app = join(root, "fabrikalfa/app");
const env = { ...process.env, KALFA_QUALITY_VITEST_DEPTH: "full" };

it("scenario: the tasks that turbo starts for the app's integration laws list every integration file exactly once", () => {
  // Plant: change the letter in one of the two patterns in the app's vitest.integration.config.ts; or name another project in one script; or
  // drop one task from `test:integration` in the app's turbo.json.
  const { tasks }: { tasks: { task: string; command: string }[] } = JSON.parse(
    execFileSync(
      join(root, "node_modules/.bin/turbo"),
      ["run", "test:integration", "--filter=@kampus/fabrikalfa", "--dry=json", "--cache=local:r"],
      { cwd: root, encoding: "utf8", env },
    ),
  );
  const listed = tasks.flatMap(({ command }) => {
    const [, options] = command.split("vitest run ");
    if (options === undefined) return [];
    const args = [...options.matchAll(/'([^']*)'|\S+/g)].map(([whole, quoted]) => quoted ?? whole);
    const files: { file: string }[] = JSON.parse(
      execFileSync(
        join(app, "node_modules/.bin/vitest"),
        ["list", "--filesOnly", "--json", ...args.filter((arg) => !arg.startsWith("--outputFile"))],
        { cwd: app, encoding: "utf8", env },
      ),
    );
    return files.map(({ file }) => relative(app, file));
  });

  expect(listed.toSorted()).toEqual(
    globSync("src/**/*.integration.test.?(c|m)[jt]s?(x)", { cwd: app }).toSorted(),
  );
});
