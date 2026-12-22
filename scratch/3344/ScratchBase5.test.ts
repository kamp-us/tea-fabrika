import { it } from "@effect/vitest";
import { Effect, Exit, Option } from "effect";
import { TestClock } from "effect/testing";

import { Process } from "../index.ts";
import { ProcessLedger } from "../ledger.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const N = (s: string) => Process.Name.make(s);
const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

it.effect.prop(
  "E9 what a reader is told when a hosted flow with two children is killed",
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
      yield* w.run(
        "kill",
        Effect.gen(function* () {
          const process = yield* Process;
          yield* process
            .terminateChild({ name: flow, id: f.id }, { id: "k", caller: { name: w.name, pid: w.p.pid }, signal: "kill" })
            .pipe(Effect.orDie);
        }),
      );
      for (let i = 0; i < 3; i++) {
        yield* w.wake(f.id);
        yield* w.wake(w.p.id);
        yield* TestClock.adjust("10 seconds");
      }
      // the children end afterwards, on their own
      for (const [i, id] of ids.entries()) yield* w.act(kids[i]!, id, "done" + i, Process.finish);
      for (const id of ids) yield* w.wake(id);
      const sources = [
        { name: flow, id: Process.Id.make(f.id), owner: Process.Id.make(w.p.id), program: w.owner, version: w.version },
        ...kids.map((name, i) => ({ name, id: Process.Id.make(ids[i]!), owner: Process.Id.make(f.id), program: w.worker, version: w.version, selection: w.alias })),
      ];
      const told = [];
      for (const source of sources) {
        const view = yield* Effect.exit(ProcessLedger.hostedPublications(w.writer, [source]));
        told.push(
          source.name.split("/").at(-1) +
            ": " +
            (Exit.isSuccess(view)
              ? JSON.stringify(view.value, (k, v) => (k === "metadata" || k === "outputs" ? undefined : v instanceof Map ? [...v] : v)).slice(0, 500)
              : "failure " + String(view.cause).slice(0, 120)),
        );
      }
      const rows = [];
      for (const name of [flow, ...kids]) for (const e of yield* w.factsOf(name)) rows.push({ n: name.split("/").at(-1), t: e.type, p: e.position });
      rows.sort((a, b) => a.p - b.p);
      log("E9 facts", rows.filter((r) => ["stopping", "exited", "released"].includes(r.t)).map((r) => r.n + ":" + r.t + "@" + r.p).join(" "));
      log("E9 told", told.join(" | "));
    }).pipe(Effect.scoped),
  check(1),
);
