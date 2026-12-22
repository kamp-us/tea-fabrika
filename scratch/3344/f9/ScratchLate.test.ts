// SCRATCH for ticket 3344, never committed: a send that arrives after the stop is saved and before the child's next wake.
import { it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";

import { Process } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "LATE a send after the stop is saved",
  cases,
  (drawn) =>
    Effect.gen(function* () {
      for (const label of ["today", "fix"] as const)
        for (const trap of [false, true]) {
          (globalThis as { __f9?: unknown }).__f9 = label === "fix" ? { check: "fact", skip: "before" } : { check: "none", skip: "none" };
          const w = yield* family({ ...drawn, trap, batch: 100 }, {});
          const starts: ReturnType<typeof started>[] = [];
          yield* w.run(
            "start",
            Effect.gen(function* () {
              starts.push(started(yield* Process.startChild({ name: w.child, program: w.bounded })));
            }),
          );
          const child = starts[0]!;
          yield* w.wake(child.id);
          yield* Effect.exit(w.run("end", Process.terminateChild({ name: w.child, id: child.id }).pipe(Effect.orDie)));
          const before = (yield* w.factsOf(w.child)).map((e) => e.type).join(" ");
          const direct = yield* Effect.exit(w.post(w.child, "late-direct"));
          for (let i = 0; i < 3; i++) {
            yield* Effect.exit(w.wake(child.id));
            yield* Effect.exit(w.wake(w.p.id));
          }
          const after = (yield* w.factsOf(w.child)).map((e) => e.type).join(" ");
          const gone = yield* Effect.exit(w.post(w.child, "late-after-release"));
          const said = (e: Exit.Exit<unknown, unknown>) => (Exit.isSuccess(e) ? "accepted" : String((Cause.squash(e.cause) as { _tag?: string })._tag ?? Cause.squash(e.cause)).slice(0, 60));
          log("LATE", label, trap ? "trap" : "plain", "| facts when sent:", before, "| the send:", said(direct), "| taken:", w.inputs.some((i) => i.message === "late-direct"), "| facts at the end:", after, "| a send after release:", said(gone));
        }
      (globalThis as { __f9?: unknown }).__f9 = undefined;
    }).pipe(Effect.scoped),
  check(1),
);
