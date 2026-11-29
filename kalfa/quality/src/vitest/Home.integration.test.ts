import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "@effect/vitest";
import { Schema } from "effect";
import { expect } from "vitest";
import { runsFor } from "./Depth.ts";
import { freshHome } from "./Home.ts";
import { SEED } from "./Seed.ts";

// freshHome gives each call a new empty HOME under the temp folder, drops every XDG folder, and keeps every other
// variable. Plants are in the commit body.

const RUNS = runsFor({ fast: 50, full: 100 });

const XDG = ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"] as const;

const Maybe = Schema.UndefinedOr(Schema.String);

it.prop(
  "FH1: freshHome points HOME at a new empty folder under the temp folder, drops the XDG folders, and keeps the rest",
  {
    home: Maybe,
    xdg: Schema.Array(Schema.Literals(XDG)),
    volta: Maybe,
    pnpm: Maybe,
    calls: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  },
  ({ home, xdg, volta, pnpm, calls }) => {
    const temp = mkdtempSync(join(tmpdir(), "fh1-"));
    const env: NodeJS.ProcessEnv = { HOME: home, VOLTA_HOME: volta, PNPM_HOME: pnpm };

    for (const key of xdg) {
      env[key] = home ?? "inherited";
    }

    const made: string[] = [];

    try {
      for (let call = 0; call < calls; call++) {
        freshHome(env, temp);
        const folder = env.HOME ?? "";
        expect(dirname(folder)).toBe(temp);
        expect(folder).not.toBe(home);
        expect(made).not.toContain(folder);
        made.push(folder);
        expect(readdirSync(folder)).toEqual([]);

        for (const key of XDG) {
          expect(env).not.toHaveProperty(key);
        }

        expect(env.VOLTA_HOME).toBe(volta);
        expect(env.PNPM_HOME).toBe(pnpm);
      }
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  },
  { arbitrary: { seed: SEED, runs: RUNS, size: 30 } },
);
