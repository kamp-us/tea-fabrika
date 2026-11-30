/**
 * The setup file `base` names: it runs before each test file, gives it a fresh home, and sets one seed for both
 * property engines, so a failing case replays the same way on every machine. A law never sets the seed itself.
 */
import { homedir, tmpdir } from "node:os";
import * as Arbitrary from "effect/Arbitrary";
import fc from "fast-check";
import { freshHome } from "./Home.ts";
import { SEED } from "./Seed.ts";

freshHome(process.env, tmpdir(), { platform: process.platform, homedir: homedir() });

fc.configureGlobal({ seed: SEED });

Arbitrary.configureGlobal({ check: { seed: SEED }, sample: { seed: SEED } });
