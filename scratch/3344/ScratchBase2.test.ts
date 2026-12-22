import { expect, it } from "@effect/vitest";
import { EntryId, Unreachable } from "@kalfa/ledger";
import { Clock, Effect, Option, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Process } from "../index.ts";
import { ProgramUnavailable } from "../JournalLedger.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const N = (s: string) => Process.Name.make(s);
const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "E3 a trapping child that stalls is never killed",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const c = yield* w.ready;
      yield* w.wake(c.id);
      // the child stalls on mail that is ahead of the trapped exit
      w.actions.set("stall", Effect.die(new ProgramUnavailable({ reason: new Unreachable({ cause: Redacted.make("down") }) })));
      yield* w.post(w.child, "stall");
      const done: string[] = [];
      yield* w.run(
        "stop",
        Effect.gen(function* () {
          yield* Process.terminateChild({ name: w.child, id: c.id }).pipe(Effect.orDie);
          done.push("ended");
        }),
      );
      const stopping = (yield* w.factsOf(w.child)).find((e) => e.type === "stopping");
      for (let i = 0; i < 8; i++) {
        yield* w.wake(c.id);
        yield* w.wake(w.p.id);
        yield* TestClock.adjust("10 seconds");
      }
      log("E3 trap=" + draw.trap, "arrivedAt(stopping)=", stopping?.arrivedAt, "now=", yield* Clock.currentTimeMillis, "child facts:", (yield* w.factsOf(w.child)).map((e) => e.type).join(" "), "done", done, "alarm child", w.storage(c.id).alarm(), "exits seen", w.controls("exit").length);
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "E4 killing a hosted flow leaves its children",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const flow = N(w.name + "/flow");
      const got: ReturnType<typeof started>[] = [];
      yield* w.run(
        "mk",
        Effect.gen(function* () {
          got.push(started(yield* Process.startChild({ name: flow, program: w.owner, role: "flow" })));
        }),
      );
      const f = got[0]!;
      yield* w.wake(f.id);
      const kids = ["a", "b"].map((s) => N(flow + "/" + s));
      const ids: string[] = [];
      yield* w.act(
        flow,
        f.id,
        "kids",
        Effect.gen(function* () {
          const s = yield* Process.startChildren(kids.map((name) => ({ name, program: w.worker, args: draw.seed })));
          for (const c of Option.getOrThrow(s)) ids.push(c.id);
        }),
      );
      for (const id of ids) yield* w.wake(id);
      const done: string[] = [];
      yield* w.run(
        "kill",
        Effect.gen(function* () {
          const process = yield* Process;
          yield* process
            .terminateChild({ name: flow, id: f.id }, { id: "k", caller: { name: w.name, pid: w.p.pid }, signal: "kill" })
            .pipe(Effect.orDie);
          done.push("ended");
        }),
      );
      for (let i = 0; i < 4; i++) {
        yield* w.wake(f.id);
        for (const id of ids) yield* w.wake(id);
        yield* w.wake(w.p.id);
        yield* TestClock.adjust("10 seconds");
      }
      log("E4 flow facts", (yield* w.factsOf(flow)).map((e) => e.type).join(" "), "done", done, "live:", (yield* w.live).map((x) => x.process));
    }).pipe(Effect.scoped),
  check(1),
);

it.effect.prop(
  "E5 a stopping fact whose operation is not a child operation",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const c = yield* w.ready;
      yield* w.wake(c.id);
      yield* w.writer.append("processes/" + w.child, EntryId.make("stopping:" + c.id), {
        type: "stopping",
        body: { _tag: "stopping", process: w.child, id: c.id, operation: "receipt-1" },
      });
      const before = w.storage(c.id).alarm();
      const out = yield* Effect.exit(w.wake(c.id));
      log("E5 wake exit", out._tag, "alarm before", before, "after", w.storage(c.id).alarm(), "facts", (yield* w.factsOf(w.child)).map((e) => e.type).join(" "), "row", JSON.stringify(w.storage(c.id).state.storage.kv.get("hosted/" + w.child))?.slice(0, 60));
      yield* w.post(w.child, "hello-after");
      yield* Effect.exit(w.wake(c.id));
      log("E5 inputs after", w.inputs.map((i) => i.message).slice(-2), "alarm", w.storage(c.id).alarm());
    }).pipe(Effect.scoped),
  check(1),
);
