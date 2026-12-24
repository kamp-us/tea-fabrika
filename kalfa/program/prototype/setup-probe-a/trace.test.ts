// V1 and V2: the three real programs in every form, on the same history, with restarts. Compared with the pack's own implementation.
import { writeFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";

import * as eachApart from "./author/apart/each.ts";
import * as givenApart from "./author/apart/given.ts";
import * as namesApart from "./author/apart/names.ts";
import * as ofApart from "./author/apart/of.ts";
import * as tableApart from "./author/apart/table.ts";
import * as yieldedApart from "./author/apart/yield.ts";
import * as each from "./author/each.ts";
import * as given from "./author/given.ts";
import * as names from "./author/names.ts";
import * as of from "./author/of.ts";
import { ci, cr, rt } from "./author/shared.ts";
import * as table from "./author/table.ts";
import * as today from "./author/today.ts";
import * as yielded from "./author/yield.ts";
import { ciRun, crRun, rtRun } from "./history.ts";

const forms = {
  pack: { ci: ci.implementation, read_ticket: rt.implementation, changerequest: cr.implementation },
  "pack again": {
    ci: ci.implementation,
    read_ticket: rt.implementation,
    changerequest: cr.implementation,
  },
  today,
  of,
  names,
  table,
  given,
  each,
  yield: yielded,
  "each apart": eachApart,
  "given apart": givenApart,
  "names apart": namesApart,
  "of apart": ofApart,
  "table apart": tableApart,
  "yield apart": yieldedApart,
} as const;
it.effect("V1 the three programs give the pack's own trace in every form", () =>
  Effect.gen(function* () {
    const found = {
      _tag: "found",
      brief: Schema.decodeUnknownSync(rt.brief)({
        ticket: 7,
        revision: 1,
        author: { _tag: "human", id: "u" },
        title: "t",
        titleVersion: 1,
        body: "",
        bodyVersion: 1,
        criteria: [],
        status: "triage",
        assignmentVersion: 1,
        links: [],
      }),
    };
    const kept: Record<string, unknown> = {};
    const want: Record<string, string> = {};
    for (const [form, made] of Object.entries(forms)) {
      const runs = {
        ci: yield* ciRun(made.ci),
        "read_ticket found": yield* rtRun(made.read_ticket, found),
        "read_ticket missing": yield* rtRun(made.read_ticket, {
          _tag: "missing",
          why: "No local ticket",
        }),
        "read_ticket failed": yield* rtRun(made.read_ticket, { _tag: "failed", reason: "denied" }),
        changerequest: yield* crRun(made.changerequest),
      };
      for (const [name, run] of Object.entries(runs)) {
        if (form === "pack") {
          want[name] = run.text;
          kept[name] = { ...run, text: undefined };
        }
        if (run.text !== want[name]) {
          let at = 0;
          while (run.text[at] === want[name]![at]) at++;
          console.log(
            "DIFF",
            form,
            name,
            want[name]!.slice(at - 90, at + 60),
            "<<>>",
            run.text.slice(at - 20, at + 60),
          );
        }
        expect.soft(run.text === want[name], `${form} ${name}`).toBe(true);
        if (form === "pack")
          console.log(
            name,
            "| exits",
            run.exits.join(" / "),
            "| shown",
            run.shown.length,
            "| calls",
            run.calls.length,
            "| records",
            run.saved.length,
            "| reported",
            run.reported.join(" / "),
          );
      }
    }
    // The comparison can fail: a `ci` that hears an answer and says nothing has another trace.
    const mute = Program.implement(ci.declaration, {
      inputs: {
        observe: ({ commit }) =>
          Program.gen(function* () {
            yield* ci.observed({ commit, id: (yield* Program.Step).id });
          }),
        check: ({ commit }) =>
          Program.gen(function* () {
            yield* ci.checked({ commit, id: (yield* Program.Step).id });
          }),
        "@checked": () => Effect.void,
        "@observed": () => Effect.void,
      },
    });
    expect((yield* ciRun(mute)).text === want["ci"]).toBe(false);
    writeFileSync(new URL("./trace.json", import.meta.url), JSON.stringify(kept, null, 1) + "\n");
  }),
);
