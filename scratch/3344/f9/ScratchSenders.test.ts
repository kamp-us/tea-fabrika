// SCRATCH for ticket 3344, never committed: what the local result reader says about each waiting message on the hosted streams.
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { cases } from "./Scratch.family.test-support.ts";
import { check } from "./Runner.test-support.ts";
import { run } from "./ScratchF9.test.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "TOLD what each sender can read",
  cases,
  (drawn) =>
    Effect.gen(function* () {
      for (const trap of [false, true])
        for (const kind of ["stop", "kill"] as const)
          for (const [label, mode] of [
            ["today", { check: "none", skip: "none" }],
            ["fix", { check: "fact", skip: "before" }],
          ] as const) {
            const draw = { ...drawn, trap, batch: 100 };
            // k=0: the stop is saved before the wake. k=16: it is saved while the first message's step is in flight.
            const out: string[] = [];
            for (const k of [0, 16]) {
              const r = yield* run(draw, mode, kind, "before", k);
              out.push("stop before call " + k + " (" + r.at + "): handled [" + r.handled + "] told " + r.told + " ended " + r.reason);
            }
            log("TOLD", label, kind, trap ? "trap" : "plain", "|", out.join(" ; "));
          }
    }).pipe(Effect.scoped),
  check(1),
);
