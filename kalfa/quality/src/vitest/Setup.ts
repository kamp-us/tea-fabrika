/**
 * The setup file `base` names: it runs before each test file, gives it a fresh home inside the run folder main Vitest
 * provided, and sets one seed for both property engines, so a failing case replays the same way on every machine. A
 * law never sets the seed itself. A config that lost the base's `globalSetup` fails every test file here, with
 * `RunFolderMissing`.
 */
import { homedir } from "node:os";

import * as Arbitrary from "effect/Arbitrary";
import fc from "fast-check";
import { inject } from "vitest";

import { freshHome } from "./Home.ts";
import { provided } from "./RunFolder.ts";
import { SEED } from "./Seed.ts";

freshHome(process.env, provided(inject("runFolder")), {
  platform: process.platform,
  homedir: homedir(),
});

fc.configureGlobal({ seed: SEED });

Arbitrary.configureGlobal({ check: { seed: SEED }, sample: { seed: SEED } });
