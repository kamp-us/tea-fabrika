// SCRATCH for ticket 3344, never committed: a stop saved around the check and the `started` append of `publish`.
import { it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { TestClock } from "effect/testing";

import { Process } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");
type Kind = "stop" | "kill" | "exit" | "half" | "lost";
type Draw = Parameters<typeof family>[0];

/** One run of the restart case. `k` is the Ledger call of the child's wake that the stop is saved just before. 0: before the wake. -1: never. */
const restartRun = (draw: Draw, kind: Kind, k: number, plant: boolean, topLevel = false, mail: readonly string[] = []) =>
  Effect.gen(function* () {
    const w = yield* family(draw, { policy: { waits: [draw.n], exhaustion: "end" as const } });
    const starts: ReturnType<typeof started>[] = [];
    const target = topLevel ? Process.Name.make("job" + draw.n) : w.child;
    if (topLevel) starts.push(yield* w.top(target, w.bounded as never));
    else
      yield* w.run(
        "start",
        Effect.gen(function* () {
          starts.push(started(yield* Process.startChild({ name: w.child, program: w.bounded })));
        }),
      );
    const child = starts[0]!;
    yield* w.act(target, child.id, "die", Effect.die(new Error("interrupted")));
    yield* TestClock.adjust(draw.n + 1);
    w.actions.set("die", Effect.void);
    for (const m of mail) yield* w.post(target, m);
    const handled = () => w.inputs.filter((i) => mail.includes(String(i.message))).length;
    const ends: string[] = [];
    const stop = w.run(
      "end",
      Effect.gen(function* () {
        if (kind === "stop" || kind === "half" || kind === "lost") yield* Process.terminateChild({ name: w.child, id: child.id }).pipe(Effect.orDie);
        else if (kind === "kill")
          yield* (yield* Process)
            .terminateChild({ name: w.child, id: child.id }, { caller: { name: w.name, pid: w.p.pid }, id: "end", signal: "kill" })
            .pipe(Effect.orDie);
        else yield* Process.exit(child.pid, "kill");
        ends.push("done");
      }),
    );
    const body = () => w.inputs.filter((i) => i.message === "die").length;
    const calls: string[] = [];
    let counting = true;
    let seen = 0;
    let at: { call: string; body: number; attempts: number } | undefined;
    let mailAtStop = 0;
    const inject = Effect.gen(function* () {
      counting = false;
      // "half": the parent is cut right after its stop receipt is saved, before the `stopping` fact
      if (kind === "half") w.faults.after = "child";
      // "lost": the parent is cut right after the `stopping` fact is saved, before the wake entry
      if (kind === "lost") w.faults.after = "stopping";
      const exit = yield* Effect.exit(stop);
      w.faults.after = "";
      w.faults.offline = false;
      at = { call: calls.at(-1) ?? "before the wake", body: body(), attempts: w.fault.attempts };
      mailAtStop = handled();
      counting = true;
      return exit;
    });
    w.fault.plant = plant;
    w.fault.tap = async (op, call) => {
      if (!counting) return;
      seen++;
      calls.push(op + " " + call.stream + (call.type ? " " + call.type : ""));
      if (seen === k) await Effect.runPromise(inject);
    };
    if (k === 0) yield* inject;
    const woke = yield* Effect.exit(w.wake(child.id));
    const inWake = calls.length;
    counting = false;
    w.fault.tap = undefined;
    if (k > inWake) yield* inject;
    for (let i = 0; i < 3; i++) {
      yield* Effect.exit(w.wake(child.id));
      yield* Effect.exit(w.wake(w.p.id));
    }
    yield* TestClock.adjust(draw.n + 1);
    yield* Effect.exit(w.wake(child.id));
    const facts = yield* w.factsOf(target);
    const signals = yield* w.read("signals/program");
    const sent = signals.findLast((e) => e.type === "exit");
    const mark = facts.find((e) => e.id === "stopping:" + child.id || e.id === "kill:" + child.id);
    const lives = facts.filter((e) => e.type === "started");
    return {
      calls,
      inWake,
      at,
      woke: Exit.isSuccess(woke) ? "ok" : "failed",
      facts: facts.map((e) => e.type).join(" "),
      lives: lives.length,
      lifeAfterMark: mark !== undefined && lives.some((e) => e.position > mark.position),
      lifeAfterSignal: sent !== undefined && lives.some((e) => e.position > sent.position),
      end: JSON.stringify((facts.findLast((e) => e.type === "exited")?.body as { reason?: unknown })?.reason ?? null),
      attempts: w.fault.attempts,
      body: body(),
      bodyAfterStop: at === undefined ? 0 : body() - at.body,
      released: facts.some((e) => e.type === "released"),
      mailAfterStop: handled() - mailAtStop,
      mailHandled: handled(),
      batch: draw.batch,
      ends,
    };
  });


it.effect.prop(
  "PM mail saved before the stop, with the stop saved after the life",
  cases,
  (drawn) =>
    Effect.gen(function* () {
      for (const trap of [false, true])
        for (const kind of ["stop", "kill"] as const) {
          for (const batch of [1, 2, 100]) {
          const draw = { ...drawn, trap, batch };
          const out: string[] = [];
          for (const k of [18, 19, 22, 34]) {
            const r = yield* restartRun(draw, kind, k, false, false, ["m1", "m2", "m3"]);
            out.push("k=" + k + " lives " + r.lives + " die-step runs " + r.body + " mail handled " + r.mailHandled + " of 3, after the stop " + r.mailAfterStop + " end " + r.end);
          }
          log("PM", kind, trap ? "trap" : "plain", "batch", batch, "|", out.join(" ; "));
          }
        }
    }).pipe(Effect.scoped),
  check(1),
);
