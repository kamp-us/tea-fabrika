// SCRATCH for ticket 3344, never committed: an answer to an earlier step's deferred call that waits when the stop is saved,
// and a trapped exit that sits past one wake's budget.
import { it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";

import { Process, Tool } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");
const isExit = (m: unknown) => typeof m === "object" && m !== null && "_tag" in m && (m as { _tag: unknown })._tag === "exit";

it.effect.prop(
  "ANS an answer that waits, and a small budget",
  cases,
  (drawn) =>
    Effect.gen(function* () {
      for (const label of ["today", "fix", "jump"] as const)
        for (const [what, trap, batch] of [
          ["answer", true, 100],
          ["answer", false, 100],
          ["budget", true, 2],
        ] as const) {
          (globalThis as { __f9?: unknown }).__f9 = label === "fix" ? { check: "fact", skip: "before" } : label === "jump" ? { check: "fact", skip: "jump" } : { check: "none", skip: "none" };
          const w = yield* family({ ...drawn, trap, batch, repeat: 1 }, {});
          const starts: ReturnType<typeof started>[] = [];
          yield* w.run(
            "start",
            Effect.gen(function* () {
              starts.push(started(yield* Process.startChild({ name: w.child, program: w.bounded })));
            }),
          );
          const child = starts[0]!;
          yield* w.wake(child.id);
          const seen = () => w.inputs.map((i) => (isExit(i.message) ? "EXIT" : typeof i.message === "string" ? i.message : "ANSWER")).filter((m) => m !== "start" && m !== "end").join(",");
          let posted = "none";
          if (what === "answer") {
            w.actions.set("m1", Effect.asVoid(w.ask(0)) as never);
            yield* w.post(w.child, "m1");
            yield* w.wake(child.id);
            const success = Schema.encodeSync(Schema.toCodecJson(w.ask.answer));
            const call = w.deferred[0];
            if (call) posted = Exit.isSuccess(yield* Effect.exit(w.post(w.child, "answer-0", success(Tool.succeed(call.token, 7)) as never))) ? "accepted" : "refused";
          } else for (const m of ["m1", "m2", "m3", "m4", "m5"]) yield* w.post(w.child, m);
          const before = seen();
          yield* Effect.exit(w.run("end", Process.terminateChild({ name: w.child, id: child.id }).pipe(Effect.orDie)));
          const wakes: string[] = [];
          for (let i = 0; i < 4; i++) {
            yield* Effect.exit(w.wake(child.id));
            const facts = (yield* w.factsOf(w.child)).map((e) => e.type);
            wakes.push("[" + seen() + "]" + (facts.includes("released") ? " released" : facts.includes("exited") ? " exited" : " live"));
            yield* Effect.exit(w.wake(w.p.id));
          }
          log("ANS", label, what, trap ? "trap" : "plain", "batch", batch, "| handled before the stop: [" + before + "] the answer was", posted, "| after each child wake:", wakes.join(" ; "));
        }
      (globalThis as { __f9?: unknown }).__f9 = undefined;
    }).pipe(Effect.scoped),
  check(1),
);
