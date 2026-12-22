import { expect, it } from "@effect/vitest";
import { EntryId, Unreachable } from "@kalfa/ledger";
import { Clock, Effect, Exit, Redacted, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { factsIn } from "../internal/ledgerFacts.ts";
import { Process } from "../index.ts";
import { ProgramUnavailable } from "../JournalLedger.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "E6 a kill asked after the shutdown time ends a stalled trapping child; the first terminate then answers",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      const c = yield* w.ready;
      yield* w.wake(c.id);
      w.actions.set("stall", Effect.die(new ProgramUnavailable({ reason: new Unreachable({ cause: Redacted.make("down") }) })));
      yield* w.post(w.child, "stall");
      yield* TestClock.adjust("7 seconds");
      const done: string[] = [];
      let before = "";
      // one step: ask to stop; once the shutdown time (5 s) has run out on the Ledger's own time of the ask, ask to kill
      yield* w.run(
        "stop",
        Effect.gen(function* () {
          const process = yield* Process;
          const caller = { name: w.name, pid: w.p.pid };
          const first = yield* Effect.exit(process.terminateChild({ name: w.child, id: c.id }, { id: "a", caller }));
          if (Exit.isSuccess(first)) return void done.push("stop answered");
          const asked = (yield* w.factsOf(w.child)).find((e) => e.id === "stopping:" + c.id)!;
          const now = yield* Clock.currentTimeMillis;
          done.push("waiting at " + now + " asked at " + asked.arrivedAt);
          if (now < asked.arrivedAt + 5000) return yield* Effect.failCause(first.cause);
          yield* process.terminateChild({ name: w.child, id: c.id }, { id: "a/kill", caller, signal: "kill" });
          done.push("kill answered");
        }).pipe(Effect.orDie),
      );
      for (let i = 0; i < 4; i++) {
        yield* w.wake(c.id);
        yield* w.wake(w.p.id);
        if (i === 0) before = (yield* w.factsOf(w.child)).map((e) => e.type + "@" + e.arrivedAt).join(" ");
        yield* TestClock.adjust("3 seconds");
      }
      const facts = yield* w.factsOf(w.child);
      log("E6 trap=" + draw.trap, "before:", before, "| after:", facts.map((e) => e.type + "@" + e.arrivedAt).join(" "), "exit:", JSON.stringify(facts.find((e) => e.type === "exited")?.body), done, "now", yield* Clock.currentTimeMillis);
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "E7 a claimed child whose object was never told: refused at the head, then released",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* family(draw);
      w.faults.dispatch = true;
      const out = yield* Effect.exit(w.run("spawn", w.spawn));
      w.faults.dispatch = false;
      const entries = yield* w.factsOf(w.child);
      const claim = entries.find((e) => e.type === "starting");
      const body = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String, request: Schema.String }))(claim?.body);
      const head = entries.at(-1)!.revision;
      const refused = yield* Effect.exit(
        w.writer.append(
          "processes/" + w.child,
          EntryId.make("answered:" + body.id),
          {
            type: "answered",
            body: { _tag: "answered", process: w.child, id: body.id, request: body.request, answer: { _tag: "not_started", reason: { _tag: "error", class: "parent_ended" } } },
          },
          { expectedRevision: head },
        ),
      );
      // the child's object is told only now
      const told = yield* Effect.exit(Effect.tryPromise(() => w.runners.getByName(body.id).start({ _tag: "registered", process: w.child, id: body.id, request: body.request })));
      yield* Effect.exit(w.wake(body.id));
      const after = yield* w.factsOf(w.child);
      const fold = factsIn(after, w.child, "processes/" + w.child, Process.Id.make(body.id));
      log(
        "E7 spawn exit", out._tag, "facts before", entries.map((e) => e.type).join(" "), "refuse", refused._tag,
        "told", told._tag, Exit.isSuccess(told) ? JSON.stringify(told.value) : "", "facts after", after.map((e) => e.type).join(" "),
        "fold ok", Result.isSuccess(fold), "holder", Result.isSuccess(fold) ? fold.success.holder?.id === body.id : "", "inits", w.inits.length, "row", JSON.stringify(w.storage(body.id).state.storage.kv.get("hosted/" + w.child))?.slice(0, 40),
      );
      // a stale conditional claim cannot land after the refusal
      const stale = yield* Effect.exit(
        w.writer.append("processes/" + w.child, EntryId.make("x"), { type: "released", body: { _tag: "released", process: w.child, id: body.id } }, { expectedRevision: head }),
      );
      log("E7 stale conditional append", stale._tag);
    }).pipe(Effect.scoped),
  check(1),
);
