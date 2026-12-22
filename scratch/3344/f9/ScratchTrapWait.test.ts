// SCRATCH for ticket 3344, never committed: a trapping child whose shutdown handler waits for an answer across wakes.
import { it } from "@effect/vitest";
import { Cause, Effect, Exit, Schema } from "effect";

import { Process, Tool } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");
const isExit = (m: unknown) => typeof m === "object" && m !== null && "_tag" in m && (m as { _tag: unknown })._tag === "exit";

it.effect.prop(
  "TW a waiting shutdown handler",
  cases,
  (drawn) =>
    Effect.gen(function* () {
      for (const label of ["today", "fix"] as const)
        for (const finish of ["answer", "kill"] as const) {
          (globalThis as { __f9?: unknown }).__f9 = label === "fix" ? { check: "fact", skip: "before" } : { check: "none", skip: "none" };
          const draw = { ...drawn, trap: true, batch: 100, repeat: 1 };
          const w = yield* family(draw, {});
          const starts: ReturnType<typeof started>[] = [];
          yield* w.run(
            "start",
            Effect.gen(function* () {
              starts.push(started(yield* Process.startChild({ name: w.child, program: w.bounded })));
            }),
          );
          const child = starts[0]!;
          yield* w.wake(child.id);
          w.actions.set("on-exit", Effect.asVoid(w.ask(0)));
          const seen = () => w.inputs.map((i) => (isExit(i.message) ? "EXIT" : typeof i.message === "string" ? i.message : "ANSWER")).filter((m) => m !== "start" && m !== "end" && m !== "kill").join(",");
          const state = Effect.gen(function* () {
            const facts = yield* w.factsOf(w.child);
            return facts.map((e) => e.type).join(" ");
          });
          yield* w.post(w.child, "m1");
          yield* w.post(w.child, "m2");
          const stop = w.run("end", Process.terminateChild({ name: w.child, id: child.id }).pipe(Effect.orDie));
          yield* Effect.exit(stop);
          yield* Effect.exit(w.wake(child.id));
          const one = { seen: seen(), facts: yield* state, deferred: w.deferred.length };
          const late = yield* Effect.exit(w.post(w.child, "m3"));
          const lateSaid = Exit.isSuccess(late) ? "accepted" : String(Cause.squash(late.cause)).slice(0, 120);
          yield* Effect.exit(w.wake(child.id));
          yield* Effect.exit(w.wake(child.id));
          const two = { seen: seen(), facts: yield* state, deferred: w.deferred.length };
          let answered = "none";
          if (finish === "answer") {
            const success = Schema.encodeSync(Schema.toCodecJson(w.ask.answer));
            const call = w.deferred[0];
            if (call) answered = Exit.isSuccess(yield* Effect.exit(w.post(w.child, "answer-0", success(Tool.succeed(call.token, 7)) as never))) ? "accepted" : "refused";
          } else {
            const kill = w.run(
              "kill",
              Effect.gen(function* () {
                yield* (yield* Process)
                  .terminateChild({ name: w.child, id: child.id }, { caller: { name: w.name, pid: w.p.pid }, id: "kill", startRequest: "tool-1:start", signal: "kill" })
                  .pipe(Effect.orDie);
              }),
            );
            yield* Effect.exit(kill);
          }
          for (let i = 0; i < 3; i++) {
            yield* Effect.exit(w.wake(child.id));
            yield* Effect.exit(w.wake(w.p.id));
          }
          const three = { seen: seen(), facts: yield* state, deferred: w.deferred.length };
          const facts = yield* w.factsOf(w.child);
          const reason = (facts.findLast((e) => e.type === "exited")?.body as { reason?: { _tag?: string } } | undefined)?.reason?._tag ?? "none";
          log("TW", label, "then", finish, "| after the stop and one wake:", one, "| a send of m3 after the stop:", lateSaid, "| after two more wakes:", two, "| the answer:", answered, "| at the end:", three, "ended", reason);
        }
      (globalThis as { __f9?: unknown }).__f9 = undefined;
    }).pipe(Effect.scoped),
  check(1),
);
