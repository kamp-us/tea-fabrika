// Today's tooling, serving both versions. A package's own `lint` task (`node ../../oxlint-plugins/lint.ts .`, run by
// turbo from the package's folder) judges its files exactly as the whole run judges them from the top of the repo:
// a rule's options keyed by a file's path from the top, such as `fabrika/inner-cause`'s `allow` for
// kalfa/github's GitHubError, read the same either way (monorepo M3: CI's turbo job found GitHubError from the
// package's folder, which the root run allows). It starts the real lint, a child process, so it is an integration law.
//
// vector: the repo's own kalfa packages that have a lint task, every one in turn, not a draw.
// Plant, run once in a scratch copy and undone: run oxlint from the folder lint.ts was started in, with the paths as
// given (red: kalfa/github's run from its folder fails on GitHubError, and the root run of it passes).
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

const LINT = join(ROOT, "oxlint-plugins", "lint.ts");

const PACKAGES = readdirSync(join(ROOT, "kalfa"))
  .filter((dir) => existsSync(join(ROOT, "kalfa", dir, "package.json")))
  .filter(
    (dir) => JSON.parse(readFileSync(join(ROOT, "kalfa", dir, "package.json"), "utf8")).scripts?.lint !== undefined,
  )
  .toSorted();

/** A lint run's exit and the findings it printed, advice left out: what a run judged, wherever it was started. */
const judged = (cwd: string, path: string) => {
  const ran = spawnSync(process.execPath, [LINT, path], { cwd, encoding: "utf8", maxBuffer: 2 ** 28 });

  const findings = `${ran.stdout}${ran.stderr}`
    .split("\n")
    .filter((line) => /^\S+:\d+:\d+ /.test(line) && !line.includes(" advice"))
    .toSorted();

  return { status: ran.status, findings };
};

it("vector: the packages with a lint task include kalfa/github, whose GitHubError the root config allows by path", () => {
  expect(PACKAGES).toContain("github");
});

it.each(PACKAGES)(
  "vector: kalfa/%s's lint from its own folder judges its files as the lint from the top of the repo does",
  (dir) => {
    expect(judged(join(ROOT, "kalfa", dir), ".")).toEqual(judged(ROOT, `kalfa/${dir}`));
  },
);
