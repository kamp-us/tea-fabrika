// Today's CI, both versions. Vitest's own list of the test files a run would pick, which a branch's proof run
// (proof.ts) and the package receipt check (receipt.ts) read. It came out of legs.ts when monorepo M8 deleted the
// merge line's custom selection.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

/** The test files `vitest list` picks with `args`, as a run with them would, from the repo root. */
export const list = (root: string, args: readonly string[]): string[] => {
  const out = join(mkdtempSync(join(tmpdir(), "list-")), "list.json");

  // CI=true, as on a runner.
  const done = spawnSync(
    "pnpm",
    ["exec", "vitest", "list", ...args, "--passWithNoTests", "--filesOnly", `--json=${out}`],
    { cwd: root, env: { ...process.env, CI: "true" }, stdio: ["ignore", "inherit", "inherit"] },
  );

  if (done.status !== 0) {
    throw new Error(`list: vitest list ${args.join(" ")} exited ${done.status}`);
  }

  const files: unknown = JSON.parse(readFileSync(out, "utf8"));

  return (Array.isArray(files) ? files : [])
    .flatMap((entry: unknown) =>
      typeof entry === "object" && entry !== null && "file" in entry && typeof entry.file === "string"
        ? [relative(root, entry.file)]
        : [],
    )
    .toSorted();
};
