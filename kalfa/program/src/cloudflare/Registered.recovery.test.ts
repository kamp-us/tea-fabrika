import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { Process } from "../index.ts";
import { cases, family, object } from "./Registered.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const depth = check(3);

it.effect.prop(
  "C3 a stop or kill releases held children and cancels an owed restart before and after its deadline",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const stage of [
        "append",
        "lost",
        "hold",
        "room",
        "before",
        "due",
        "publishing",
        "checking",
      ] as const)
        for (const signal of [undefined, "kill"] as const) {
          const policy =
            stage === "hold" || stage === "room"
              ? { waits: [], exhaustion: stage }
              : { waits: [draw.n], exhaustion: "end" as const };
          const w = yield* family(draw, { policy });
          const starts: ReturnType<typeof started>[] = [];
          yield* w.run(
            "start",
            Effect.gen(function* () {
              starts.push(
                started(yield* Process.startChild({ name: w.child, program: w.bounded })),
              );
            }),
          );
          const child = starts[0]!;
          yield* w.act(w.child, child.id, "die", Effect.die(new Error("interrupted")));
          expect(yield* w.count(w.child, "exited")).toHaveLength(1);
          if (stage !== "hold" && stage !== "room" && stage !== "before")
            yield* TestClock.adjust(draw.n + 1);
          if (stage === "publishing") {
            w.faults.before = "started";
            yield* w.wake(child.id);
            w.faults.before = "";
            expect(
              object(w.storage(child.id).state.storage.kv.get("hosted/" + w.child))["_tag"],
            ).toBe("starting");
          }
          const ends: string[] = [];
          const stop = w.run(
            "end",
            Effect.gen(function* () {
              yield* (yield* Process)
                .terminateChild(
                  { name: w.child, id: child.id },
                  {
                    caller: { name: w.name, pid: w.p.pid },
                    id: "end",
                    startRequest: "tool-1:start",
                    ...(signal ? { signal } : {}),
                  },
                )
                .pipe(Effect.orDie);
              ends.push("done");
            }),
          );
          if (stage === "append" || stage === "lost") {
            // Deliver the parent stop between the final read and the successor append.
            w.actions.set("die", Effect.void);
            w.fault.beforeStart = async () => {
              if (stage === "lost") w.faults.after = "stopping";
              await Effect.runPromise(stop);
              w.faults.after = "";
              w.faults.offline = false;
            };
            yield* w.wake(child.id);
            expect(w.fault.beforeStart).toBeUndefined();
            expect(yield* w.count(w.child, "started"), signal ?? "stop").toHaveLength(1);
            expect(w.inputs.filter((i) => i.message === "die")).toHaveLength(1);
            if (stage === "lost") expect(yield* w.count(w.child, "stopping")).toHaveLength(1);
          } else if (stage === "checking") {
            w.fault.stream = "journal/" + w.child + "#" + child.id;
            w.fault.beforeRead = async () => {
              await Effect.runPromise(stop);
            };
            yield* w.wake(child.id);
            expect(w.fault.beforeRead).toBeUndefined();
          } else yield* stop;
          expect(yield* w.read("shutdown/" + child.id)).toHaveLength(1);
          expect(ends).toEqual([]);
          w.faults.after = "released";
          yield* w.wake(child.id);
          w.faults.offline = false;
          w.faults.after = "";
          yield* w.wake(child.id);
          yield* w.wake(w.p.id);
          expect(yield* w.count(w.child, "released"), stage).toHaveLength(1);
          expect(ends).toEqual(["done"]);
          yield* TestClock.adjust(draw.n + 1);
          yield* w.wake(child.id);
          expect(yield* w.count(w.child, "started")).toHaveLength(1);
          expect(w.inputs.filter((i) => i.message === "die")).toHaveLength(1);
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C6 an idle registered row without a waiting hint rebuilds it from its journal",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const waiting of [true, false]) {
        const w = yield* family(draw);
        yield* w.run(waiting ? "ask" : "idle", Effect.void);
        const calls = [...w.deferred];
        expect(calls).toHaveLength(waiting ? draw.repeat : 0);
        const store = w.storage(w.p.id).state.storage.kv;
        const key = "hosted/" + w.name;
        const { waiting: hint, ...prior } = object(store.get(key));
        expect(hint).toBe(waiting);
        store.put(key, prior);
        yield* w.wake(w.p.id);
        expect(w.deferred.slice(calls.length)).toEqual(calls);
        expect(object(store.get(key))["waiting"]).toBe(waiting);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C7 a kill finishes confirmed output without replaying an unfinished step or taking fresh input",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const cut of ["before", "after", "refusal", "unfinished"] as const) {
        const w = yield* family(draw);
        const other = yield* w.start(w.other);
        const outcome = cut === "refusal" ? "refused" : "shown";
        if (cut === "unfinished") {
          w.faults.dispatch = true;
          yield* w.run("unfinished", w.spawn);
          w.faults.dispatch = false;
        } else {
          w.faults.before = outcome;
          yield* w.run(cut === "refusal" ? "declined" : "confirmed", Effect.void);
          w.faults.before = "";
        }
        const inputs = [...w.inputs];
        expect(inputs).toHaveLength(1);
        expect(yield* w.outputs).toEqual([]);
        yield* w.post(w.name, "fresh");
        yield* w.act(w.other, other.id, "kill", Process.exit(w.p.pid, "kill"));
        if (cut !== "unfinished") {
          const fail = cut === "after" ? "after" : "before";
          w.faults[fail] = outcome;
          yield* w.wake(w.p.id);
          w.faults[fail] = "";
          w.faults.offline = false;
          expect(yield* w.count(w.name, "released")).toHaveLength(0);
        }
        yield* w.wake(w.p.id);
        yield* w.wake(w.p.id);
        expect(yield* w.count(w.name, "released")).toHaveLength(1);
        expect(yield* w.outputs).toEqual(
          cut === "unfinished"
            ? []
            : cut === "refusal"
              ? [{ _tag: "refused", answers: "declined", error: "string" }]
              : [{ _tag: "shown", answers: ["confirmed"], value: draw.seed }],
        );
        expect(w.inputs.filter((i) => i.message !== "kill")).toEqual(inputs);
        expect(w.inits).toEqual([]);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: write the final values in either place, and a page reads an answer from a program that was refused.
it.effect.prop(
  "C8 a refused step that ended its program is told as refused, though the life or the process stops before that is written",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const killed of [true, false]) {
        const w = yield* family(draw, { once: true });
        const other = yield* w.start(w.other);
        w.faults.before = "refused";
        yield* w.post(w.name, "go", { _tag: "go", data: 1 });
        yield* w.wake(w.p.id);
        w.faults.before = "";
        w.faults.offline = false;
        expect(yield* w.outputs).toEqual([]);
        if (killed) yield* w.act(w.other, other.id, "kill", Process.exit(w.p.pid, "kill"));
        yield* w.wake(w.p.id);
        yield* w.wake(w.p.id);
        expect(yield* w.count(w.name, "released")).toHaveLength(1);
        expect(yield* w.outputs).toEqual([{ _tag: "refused", answers: "go", error: "Refused" }]);
      }
    }).pipe(Effect.scoped),
  depth,
);
