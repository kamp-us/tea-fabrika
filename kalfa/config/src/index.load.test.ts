// Ticket 2055, kalfa/config (today's tooling): L1 and L1g of the approved plan (.kalfa/quests/t2055-PLAN.md), written
// before the code. The root entry is what a Worker imports, so loading it must load no command-line code: no module of
// `effect/cli`. The law starts a fresh Node, records every module its own `load` hook sees while it imports one file,
// and reads the list. Vitest's module runner loads `src/` itself and has `effect` cached, so a hook in the test process
// would see neither: the probe runs in its own process.
//
// Why no generated inputs: the law observes one thing, the repo's real module graph, and there is no input space to
// sample. Its plants are the ways a load can come back: through a root file, through an inline `import { type ... }`
// that keeps a module at run time, and through the root entry re-exporting `Cli`.
import { execFileSync } from "node:child_process";

import { describe, expect, it } from "@effect/vitest";

/** Records each module a fresh Node loads while it imports the file named by its first argument. */
const probe = [
  'import { registerHooks } from "node:module";',
  "const loaded = [];",
  "registerHooks({ load: (url, context, next) => { loaded.push(url); return next(url, context); } });",
  "await import(process.argv[1]);",
  'process.stdout.write(JSON.stringify({ loaded, cli: new URL(".", import.meta.resolve("effect/cli")).href }));',
].join("\n");

/** Every module a fresh Node loads to import one file, and the folder `effect/cli` lives in. */
const load = (entry: URL): { readonly loaded: ReadonlyArray<string>; readonly cli: string } =>
  JSON.parse(
    // No timeout, so no signal is ever sent; a failed import exits nonzero, and `execFileSync` throws.
    execFileSync(process.execPath, ["--input-type=module", "--eval", probe, entry.href], {
      // The package folder, so `effect/cli` resolves as the package sees it.
      cwd: new URL("..", import.meta.url),
      // No NODE_OPTIONS from the runner, so no loader of its own joins in.
      env: {},
      encoding: "utf8",
    }),
  );

const cliModules = (entry: URL) => {
  const { loaded, cli } = load(entry);

  return { loaded, fromCli: loaded.filter((url) => url.startsWith(cli)) };
};

describe("the root entry's load", () => {
  // Plants: (a) put `flags` back on `SettingGroup`, importing `make` from `./internal/cli/flags.ts`; (b) write
  // SettingGroup.ts's import as `import { type FlagValues }` and give `internal/flags.ts` an inline
  // `import { type Flag } from "effect/cli"`; (c) add `export * as Cli from "./Cli.ts"` to `index.ts`.
  it("L1 a fresh Node that imports src/index.ts loads no module of effect/cli", () => {
    const entry = new URL("index.ts", import.meta.url);
    const { loaded, fromCli } = cliModules(entry);

    expect(loaded).toContain(entry.href);
    expect(fromCli).toEqual([]);
  });

  // A guard on the probe, with no product plant: break the probe's folder match or its hook, and this goes red where L1
  // would stay green.
  it("L1g the same probe over src/Cli.ts sees modules of effect/cli, so L1 cannot pass because the probe is blind", () => {
    const entry = new URL("Cli.ts", import.meta.url);
    const { loaded, fromCli } = cliModules(entry);

    expect(loaded).toContain(entry.href);
    expect(fromCli.length).toBeGreaterThan(0);
  });
});
