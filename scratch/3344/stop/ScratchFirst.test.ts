// SCRATCH for ticket 3344, never committed: a stop asked by the parent while its child's first start is under way.
import { it } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber } from "effect";

import { Process } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");
type Draw = Parameters<typeof family>[0];

/** The parent's one step starts the child and, in a second fiber, asks to stop it just before Ledger call `k` of that start. */
const firstRun = (draw: Draw, kind: "stop" | "kill", k: number, plant: boolean) =>
  Effect.gen(function* () {
    const w = yield* family(draw, { policy: { waits: [draw.n], exhaustion: "end" as const } });
    let fire!: () => void;
    const gate = new Promise<void>((r) => (fire = r));
    let finish!: () => void;
    const done = new Promise<void>((r) => (finish = r));
    const asked: string[] = [];
    const answers: string[] = [];
    const calls: string[] = [];
    let counting = false;
    let seen = 0;
    let fired = false;
    let at: { call: string; inits: number; lives: number } | undefined;
    w.fault.plant = plant;
    w.fault.tap = async (op, call) => {
      if (!counting) return;
      seen++;
      calls.push(op + " " + call.stream + (call.type ? " " + call.type : ""));
      if (seen === k && !fired) {
        counting = false;
        fired = true;
        fire();
        await done;
        counting = true;
      }
    };
    const stop =
      kind === "stop"
        ? Process.terminateChild(w.child)
        : Effect.flatMap(Process, (process) =>
            process.terminateChild(w.child, { caller: { name: w.name, pid: w.p.pid }, id: "end", signal: "kill" }),
          );
    const inits0 = w.inits.length;
    const step = Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.gen(function* () {
          yield* Effect.promise(() => gate);
          const r = yield* Effect.exit(stop);
          at = { call: calls.at(-1) ?? "before the start", inits: w.inits.length - inits0, lives: 0 };
          asked.push(Exit.isSuccess(r) ? "accepted" : String(Cause.squash(r.cause)).slice(0, 70));
          finish();
        }),
      );
      if (k === 0) {
        fired = true;
        fire();
        yield* Effect.promise(() => done);
      }
      counting = !fired || k === 0;
      const answer = yield* Process.startChild({ name: w.child, program: w.worker, args: draw.seed });
      counting = false;
      answers.push(answer._tag);
      if (!fired && k >= 0) {
        fired = true;
        fire();
        yield* Effect.promise(() => done);
      }
      if (!fired) yield* Fiber.interrupt(fiber);
    });
    const ran = yield* Effect.exit(w.run("both", step));
    w.fault.tap = undefined;
    counting = false;
    const facts0 = yield* w.factsOf(w.child);
    const id = (facts0.find((e) => e.type === "starting")?.body as { id?: string } | undefined)?.id;
    for (let i = 0; i < 3; i++) {
      if (id) yield* Effect.exit(w.wake(id));
      yield* Effect.exit(w.wake(w.p.id));
    }
    const facts = yield* w.factsOf(w.child);
    const mark = facts.find((e) => e.type === "stopping");
    const lives = facts.filter((e) => e.type === "started");
    return {
      calls,
      n: calls.length,
      ran: Exit.isSuccess(ran) ? "ok" : "failed",
      asked,
      answers,
      at,
      facts: facts.map((e) => e.type).join(" "),
      lives: lives.length,
      lifeAfterMark: mark !== undefined && lives.some((e) => e.position > mark.position),
      inits: w.inits.length - inits0,
      attempts: w.fault.attempts,
    };
  });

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

for (const kind of ["stop", "kill"] as const)
  for (const plant of [false, true])
    it.effect.prop(
      "PF a child's first start, " + kind + (plant ? ", planted" : ""),
      cases,
      (drawn) =>
        Effect.gen(function* () {
          const draw = { ...drawn, trap: false };
          const base = yield* firstRun(draw, kind, -1, false);
          if (kind === "stop" && !plant)
            log("PF0", base.calls.map((c, i) => i + 1 + ":" + c.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/children\/.*/, "children/<key>")).join(" | "));
          const appendAt = base.calls.findIndex((c) => c.endsWith(" started")) + 1;
          const cells: string[] = [];
          const red: number[] = [];
          for (let k = 0; k <= base.n + 1; k++) {
            const r = yield* firstRun(draw, kind, k, plant);
            cells.push("asked:" + r.asked.join(",") + " start:" + r.answers.join(",") + " L" + r.lives + " init" + r.inits + (r.lifeAfterMark ? "!" : "") + " [" + r.facts + "]");
            if (r.lifeAfterMark) red.push(k);
          }
          log("PF", kind, plant ? "PLANT" : "product", "| calls", base.n, "append at", appendAt, "| no stop: L" + base.lives + " init" + base.inits + " [" + base.facts + "]", "| life after the stop fact at k=", JSON.stringify(red), "|", grouped(cells));
        }).pipe(Effect.scoped),
      check(1),
    );
