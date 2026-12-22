import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { Process } from "../index.ts";
import { readFacts } from "../internal/ledgerFacts.ts";
import { registrations } from "../internal/ledgerRegistration.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "E10 a kernel refusal lands on a name another id holds",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const stage of ["quiet", "racing"] as const) {
        const w = yield* family(draw, { policy: { waits: [draw.n], exhaustion: "end" as const } });
        const starts: ReturnType<typeof started>[] = [];
        yield* w.run(
          "start",
          Effect.gen(function* () {
            starts.push(started(yield* Process.startChild({ name: w.child, program: w.bounded })));
          }),
        );
        const holder = starts[0]!;
        yield* w.wake(holder.id);
        const before = yield* readFacts(w.writer, w.child);
        // the refusal the kernel would write for a listed start of this name that was never claimed
        const foreign = Process.Id.make(crypto.randomUUID());
        const request = JSON.stringify([crypto.randomUUID(), "tool-9:start"]);
        const refuse = registrations(w.writer, 4).claim(
          w.child,
          request,
          Effect.succeed({
            _tag: "answered" as const,
            process: w.child,
            id: foreign,
            request,
            answer: { _tag: "not_started" as const, reason: { _tag: "error" as const, class: "parent_ended" } },
          }),
        );
        if (stage === "quiet") {
          const answer = yield* refuse;
          log("E10 quiet answer", answer);
        } else {
          // the holder crashes, its restart comes due, and the refusal lands between its last read and its `started` append
          yield* w.act(w.child, holder.id, "die", Effect.die(new Error("interrupted")));
          yield* TestClock.adjust(draw.n + 1);
          w.actions.set("die", Effect.void);
          let landed = false;
          w.fault.beforeStart = async () => {
            await Effect.runPromise(refuse as never);
            landed = true;
          };
          yield* w.wake(holder.id);
          expect(landed).toBe(true);
          yield* w.wake(holder.id);
        }
        const after = yield* readFacts(w.writer, w.child);
        const types = (yield* w.factsOf(w.child)).map((e) => e.type).join(" ");
        log("E10", stage, "facts:", types, "| holder", after.holder?.id === holder.id, "fate", after.life.fate._tag, "answers", after.answers.size, "head", before.head, "->", after.head);
        expect(after.holder?.id).toBe(holder.id);
        expect(after.life.fate._tag).toBe("live");
        // the holder still works: a later step runs and its parent can still end it by id
        yield* w.act(w.child, holder.id, "later-" + stage, Effect.void);
        const ends: string[] = [];
        const stop = w.run(
          "end",
          Effect.gen(function* () {
            yield* (yield* Process)
              .terminateChild({ name: w.child, id: holder.id }, { caller: { name: w.name, pid: w.p.pid }, id: "end", startRequest: "tool-1:start" })
              .pipe(Effect.orDie);
            ends.push("done");
          }),
        );
        yield* stop;
        yield* w.wake(holder.id);
        yield* w.wake(w.p.id);
        log("E10", stage, "after stop:", (yield* w.factsOf(w.child)).map((e) => e.type).join(" "), ends, "later ran", w.inputs.filter((i) => i.message === "later-" + stage).length);
      }
    }).pipe(Effect.scoped),
  check(1),
);
