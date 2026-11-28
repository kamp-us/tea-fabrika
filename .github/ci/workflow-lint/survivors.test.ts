import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { parse, stringify } from "yaml";
import { allSteps, map } from "./shared.ts";
import { lintSurvivors } from "./survivors.ts";

const text = readFileSync(new URL("../../workflows/survivors.yaml", import.meta.url), "utf8");

const real = () => map(parse(text));

const job = (w: Record<string, unknown>) => map(map(w["jobs"])["survivors"]);

it("pinned: the real survivors workflow passes", () => {
  expect(lintSurvivors(text)).toEqual([]);
});

// Plant: add a push trigger, run on x64, drop --answered, drop the main-only guard, or inline an input in a run line
it.prop(
  "each broken form is named by its one rule, whatever the key order",
  { reverse: Schema.Boolean, which: Schema.Literals(["SV1", "SV2", "SV3", "SV4", "SV5"]) },
  ({ reverse, which }) => {
    const w = real();

    const plants: Record<string, () => void> = {
      SV1: () => {
        map(w["on"])["push"] = { branches: ["main"] };
      },
      SV2: () => {
        delete job(w)["if"];
      },
      SV3: () => {
        job(w)["runs-on"] = "ubuntu-latest";
      },
      SV4: () => {
        const step = allSteps(job(w)).find((s) => String(s["run"] ?? "").includes("--answered"));
        step!["run"] = String(step!["run"]).replace("--answered", "");
      },
      SV5: () => {
        allSteps(job(w))[0]!["run"] = ["echo $", "{{ inputs.head }}"].join("");
      },
    };

    plants[which]!();
    const broken = reverse ? Object.fromEntries(Object.entries(w).toReversed()) : w;
    expect(lintSurvivors(stringify(broken))).toEqual([expect.stringContaining(`survivors.yaml: ${which}`)]);
  },
  { arbitrary: { runs: runsFor({ fast: 50, full: 50 }) } },
);
