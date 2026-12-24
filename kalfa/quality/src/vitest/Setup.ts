/**
 * The setup file `base` names: it runs before each test file, gives it a fresh home inside the run folder main Vitest
 * provided, and sets one seed for both property engines, so a failing case replays the same way on every machine. A
 * law never sets the seed itself. It also makes both engines write a law's first failure to stderr before they look for
 * a smaller case. A config that lost the base's `globalSetup` fails every test file here, with `RunFolderMissing`.
 */
import { homedir } from "node:os";

import * as Arbitrary from "effect/Arbitrary";
import fc from "fast-check";
import { inject, vi } from "vitest";

import { firstFailure } from "./FirstFailure.ts";
import { freshHome } from "./Home.ts";
import { provided } from "./RunFolder.ts";
import { SEED } from "./Seed.ts";

freshHome(process.env, provided(inject("runFolder")), {
  platform: process.platform,
  homedir: homedir(),
});

fc.configureGlobal({ seed: SEED });

Arbitrary.configureGlobal({ check: { seed: SEED }, sample: { seed: SEED } });

fc.installGlobalPlugin(firstFailure);

// Vitest swaps the module before this file's own imports are ready, so the factory loads its helper itself.
// mutator-disable-next-line: a mutant here puts the call inside a condition, and Vitest refuses a nested vi.mock
vi.mock("effect/Arbitrary", async (load) => {
  const { withFirstFailure } = await import("./FirstFailure.ts");

  return withFirstFailure(await load());
});
