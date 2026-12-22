// SCRATCH for ticket 3344, never committed: a stop saved around the check and the `started` append of `publish`.
import { it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { TestClock } from "effect/testing";

import { Process } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");
type Kind = "stop" | "kill" | "exit" | "half" | "lost" | "killlost";
type Draw = Parameters<typeof family>[0];

/** One run of the restart case. `k` is the Ledger call of the child's wake that the stop is saved just before. 0: before the wake. -1: never. */
const restartRun = (draw: Draw, kind: Kind, k: number, plant: boolean, topLevel = false) =>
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
    const ends: string[] = [];
    const stop = w.run(
      "end",
      Effect.gen(function* () {
        if (kind === "stop" || kind === "half" || kind === "lost") yield* Process.terminateChild({ name: w.child, id: child.id }).pipe(Effect.orDie);
        else if (kind === "kill" || kind === "killlost")
          yield* (yield* Process)
            .terminateChild({ name: w.child, id: child.id }, { caller: { name: w.name, pid: w.p.pid }, id: "end", startRequest: "tool-1:start", signal: "kill" })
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
    const inject = Effect.gen(function* () {
      counting = false;
      // "half": the parent is cut right after its stop receipt is saved, before the `stopping` fact
      if (kind === "half") w.faults.after = "child";
      // "lost": the parent is cut right after the `stopping` fact is saved, before the wake entry
      if (kind === "lost" || kind === "killlost") w.faults.after = "stopping";
      const exit = yield* Effect.exit(stop);
      w.faults.after = "";
      w.faults.offline = false;
      at = { call: calls.at(-1) ?? "before the wake", body: body(), attempts: w.fault.attempts };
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
      ends,
    };
  });


type Result = Effect.Success<ReturnType<typeof restartRun>>;
const code = (r: Result) =>
  "L" + r.lives + "B" + r.body + "a" + r.attempts + (r.lifeAfterMark ? "!" : "") + (r.bodyAfterStop > 0 ? "b" : "") + (r.released ? "R" : "") + (r.woke === "ok" ? "" : "x") + " " + r.end;
const grouped = (cells: readonly string[]) => {
  const out: string[] = [];
  let from = 0;
  for (let k = 1; k <= cells.length; k++)
    if (k === cells.length || cells[k] !== cells[from]) {
      out.push((from === k - 1 ? "k=" + from : "k=" + from + ".." + (k - 1)) + " " + cells[from]);
      from = k;
    }
  return out.join(" ; ");
};

it.effect.prop(
  "P0 the Ledger calls of a restart wake, with no stop",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const topLevel of [false, true]) {
        const r = yield* restartRun({ ...draw, trap: false }, "stop", -1, false, topLevel);
        log("P0", topLevel ? "top" : "child", r.calls.map((c, i) => i + 1 + ":" + c.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>")).join(" | "));
      }
    }).pipe(Effect.scoped),
  check(1),
);

for (const topLevel of [false, true])
  for (const kind of (topLevel ? ["exit"] : ["stop", "kill", "lost", "killlost", "half", "exit"]) as Kind[])
    for (const trap of [false, true])
      for (const plant of [false, true])
        it.effect.prop(
          "PR " + (topLevel ? "top-level job" : "child") + " restart, " + kind + (trap ? ", traps exit" : "") + (plant ? ", planted" : ""),
          cases,
          (drawn) =>
            Effect.gen(function* () {
              const draw = { ...drawn, trap };
              const base = yield* restartRun(draw, kind, -1, false, topLevel);
              const n = base.inWake;
              const appendAt = base.calls.findIndex((c) => c.endsWith(" started")) + 1;
              const cells: string[] = [];
              const red: number[] = [];
              for (let k = 0; k <= n + 1; k++) {
                const r = yield* restartRun(draw, kind, k, plant, topLevel);
                cells.push(code(r));
                if ((kind === "lost" && k === 5) || (kind === "stop" && k === 12)) if (!plant && !trap) log("PRcalls", kind, "k=" + k, r.calls.slice(8, 22).map((c, i) => i + 9 + ":" + c.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>")).join(" | "), "| facts", r.facts);
                if (r.lifeAfterMark) red.push(k);
              }
              log("PR", topLevel ? "top" : "child", kind, trap ? "trap" : "plain", plant ? "PLANT" : "product", "| calls", n, "append at", appendAt, "| no stop:", code(base), "| life after the stop fact at k=", JSON.stringify(red), "|", grouped(cells));
            }).pipe(Effect.scoped),
          check(1),
        );
