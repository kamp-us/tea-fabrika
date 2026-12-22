// SCRATCH for ticket 3344, never committed: a stop or kill saved at every Ledger call of a wake in which
// a timer is due or an answer to an earlier deferred call waits.
import { it } from "@effect/vitest";
import { Clock, Effect, Exit, Schema } from "effect";
import type { TestClock } from "effect/testing";

import { Process, Tool } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");
type Kind = "stop" | "kill" | "lost" | "killlost";
type Draw = Parameters<typeof family>[0];
type Mode = Record<string, unknown>;
type Scenario = "answer-idle" | "answer-busy" | "answer-idle-late" | "answer-busy-late" | "timer-before" | "timer-same" | "timer-after" | "timer-only";
const tagOf = (m: unknown) => (typeof m === "object" && m !== null && "_tag" in m ? String((m as { _tag: unknown })._tag) : "");
const nameOfInput = (m: unknown) => (typeof m === "string" ? m : tagOf(m) === "exit" ? "EXIT" : tagOf(m) === "timeout" ? "TIMEOUT" : "ANSWER");

/** One run. The stop is saved just before Ledger call `k` of the child's wake (`when` "before"), or just after read `k` answered (`when` "after"). */
export const run = (draw: Draw, mode: Mode, kind: Kind, scenario: Scenario, when: "before" | "after", k: number) =>
  Effect.gen(function* () {
    (globalThis as { __f9?: Mode }).__f9 = mode;
    const clock = (yield* Clock.Clock) as TestClock.TestClock;
    const w = yield* family({ ...draw, repeat: 1 }, {});
    const starts: ReturnType<typeof started>[] = [];
    yield* w.run(
      "start",
      Effect.gen(function* () {
        starts.push(started(yield* Process.startChild({ name: w.child, program: w.bounded })));
      }),
    );
    const child = starts[0]!;
    yield* w.wake(child.id);
    const late = scenario.endsWith("-late");
    let answer: Schema.Json | undefined;
    if (scenario.startsWith("answer")) {
      yield* w.post(w.child, "ask");
      yield* w.wake(child.id);
      const success = Schema.encodeSync(Schema.toCodecJson(w.ask.answer));
      answer = success(Tool.succeed(w.deferred[0]!.token, 7)) as Schema.Json;
      if (scenario.startsWith("answer-busy")) yield* w.post(w.child, "m1");
      if (!late) yield* w.post(w.child, "answer-0", answer);
    } else {
      yield* w.post(w.child, "timer");
      yield* w.wake(child.id);
      if (scenario !== "timer-only") for (const m of ["m1", "m2"]) yield* w.post(w.child, m);
      yield* clock.adjust(scenario === "timer-before" || scenario === "timer-only" ? 1500 : scenario === "timer-same" ? 1000 : 500);
    }
    const before = w.inputs.length;
    const stop = w.run(
      "end",
      Effect.gen(function* () {
        if (kind === "stop" || kind === "lost") yield* Process.terminateChild({ name: w.child, id: child.id }).pipe(Effect.orDie);
        else
          yield* (yield* Process)
            .terminateChild({ name: w.child, id: child.id }, { caller: { name: w.name, pid: w.p.pid }, id: "end", startRequest: "tool-1:start", signal: "kill" })
            .pipe(Effect.orDie);
      }),
    );
    const calls: string[] = [];
    const bodiesAt: number[] = [];
    let counting = true;
    let seen = 0;
    let at: { bodies: number; call: string; sends: number } | undefined;
    let sent = "";
    const inject = Effect.gen(function* () {
      counting = false;
      if (kind === "lost" || kind === "killlost") w.faults.after = "stopping";
      yield* Effect.exit(stop);
      w.faults.after = "";
      w.faults.offline = false;
      at = { bodies: w.inputs.length, call: calls.at(-1) ?? "before the wake", sends: w.deferred.length };
      // an answer that is sent only after the stop is saved
      if (late && answer !== undefined) sent = Exit.isSuccess(yield* Effect.exit(w.post(w.child, "answer-0", answer))) ? "accepted" : "refused";
      // a timer that comes due only after the stop is saved
      if (scenario === "timer-after") yield* clock.adjust(600);
      counting = true;
    });
    const label = (op: string, call: { stream?: string; type?: string; types?: readonly string[] }) =>
      op + " " + String(call.stream).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/t\d+/g, "<p>") + (call.type ? " " + call.type : "") + (call.types?.length === 1 ? " only " + call.types[0] : "");
    w.fault.tap = async (op, call) => {
      if (!counting) return;
      seen++;
      calls.push(label(op, call));
      bodiesAt.push(w.inputs.length + w.deferred.length);
      if (when === "before" && seen === k) await Effect.runPromise(inject);
    };
    w.fault.tapAfter = async () => {
      if (!counting || when !== "after" || seen !== k || at) return;
      await Effect.runPromise(inject);
    };
    if (when === "before" && k === 0) yield* inject;
    const woke = yield* Effect.exit(w.wake(child.id));
    const inWake = calls.length;
    counting = false;
    w.fault.tap = undefined;
    w.fault.tapAfter = undefined;
    if (!at) yield* inject;
    for (let i = 0; i < 3; i++) {
      yield* Effect.exit(w.wake(child.id));
      yield* Effect.exit(w.wake(w.p.id));
    }
    const facts = yield* w.factsOf(w.child);
    const reason = (facts.findLast((e) => e.type === "exited")?.body as { reason?: { _tag?: string } } | undefined)?.reason?._tag ?? "none";
    (globalThis as { __f9?: Mode }).__f9 = undefined;
    const mine = (list: typeof w.inputs) => list.map((i) => nameOfInput(i.message)).filter((n) => n !== "end" && n !== "start");
    const names = mine(w.inputs.slice(before));
    const after = mine(w.inputs.slice(at!.bodies));
    return {
      calls,
      bodiesAt,
      inWake,
      woke: Exit.isSuccess(woke) ? "ok" : "failed",
      at: at!.call,
      atBodies: at!.bodies,
      after: [...after.filter((n) => n !== "EXIT"), ...Array.from({ length: w.deferred.length - at!.sends }, () => "RESEND")],
      exits: names.filter((n) => n === "EXIT").length,
      sent,
      reason,
      released: facts.some((e) => e.type === "released"),
      handled: names.join(","),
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

const MODES: Record<string, Mode> = JSON.parse(process.env["W_MODE_TABLE"] ?? "{}") as Record<string, Mode>;
Object.assign(MODES, {
  today: { check: "none", skip: "none" },
  fix7: { check: "fact", skip: "jump" },
  fix8: { check: "fact", skip: "jump", pending: "gate" },
  "plant-no-gate": { check: "fact", skip: "jump", pending: "none" },
  "plant-first-drain": { check: "fact", skip: "jump", pending: "first-drain" },
  "plant-drain-on-exit": { check: "fact", skip: "jump", pending: "gate-keep-exit" },
});
const wanted = (process.env["W_MODES"] ?? "fix8").split(",").filter((l) => l in MODES);
const kinds = (process.env["W_KINDS"] ?? "stop,kill").split(",") as Kind[];
const scenarios = (process.env["W_SCENARIOS"] ?? "timer-before,timer-same,timer-after").split(",") as Scenario[];
const traps = (process.env["W_TRAPS"] ?? "plain,trap").split(",");

for (const label of wanted)
  for (const scenario of scenarios)
    for (const kind of kinds)
      for (const trapName of traps)
        it.effect.prop(
          "W " + label + " " + scenario + " " + kind + " " + trapName,
          cases,
          (drawn) =>
            Effect.gen(function* () {
              const mode = MODES[label]!;
              const trap = trapName === "trap";
              const draw = { ...drawn, trap, batch: 100 };
              const base = yield* run(draw, mode, kind, scenario, "before", 9999);
              if (process.env["W_CALLS"]) log("Wcalls", label, scenario, kind, trapName, base.calls.slice(0, base.inWake).map((c, i) => i + 1 + ":" + c + "(" + base.bodiesAt[i] + ")").join(" | "));
              const n = base.inWake;
              const admissions = base.calls.flatMap((c, i) => (c.endsWith(" only stopping") ? [i + 1] : []));
              // the stop came after an admission read answered, and nothing had started between that read and the stop
              const admitted = (when: "before" | "after", k: number) =>
                k <= n && admissions.some((a) => (when === "before" ? a < k : a <= k) && base.bodiesAt[a - 1] === base.bodiesAt[k - 1]);
              const wantExit = trap && (kind === "stop" || kind === "lost") ? 1 : 0;
              const red: string[] = [];
              const cell = (r: Effect.Success<ReturnType<typeof run>>) =>
                "after:[" + r.after.join(",") + "]" + (r.sent ? " answer-send:" + r.sent : "") + " exit:" + r.exits + " " + r.reason + (r.released ? " released" : " NOT-released") + (r.woke === "ok" ? "" : " wake-failed") + " [" + r.handled + "]";
              const judge = (r: Effect.Success<ReturnType<typeof run>>, when: "before" | "after", k: number) => {
                const tag = (when === "before" ? "b" : "a") + k;
                if (r.after.length > (admitted(when, k) ? 1 : 0)) red.push(tag + ":after-stop=" + r.after.join("+"));
                if (r.exits !== wantExit) red.push(tag + ":exit-handler=" + r.exits);
                if (!r.released) red.push(tag + ":not-released");
              };
              const before: string[] = [];
              for (let k = 0; k <= n + 1; k++) {
                const r = yield* run(draw, mode, kind, scenario, "before", k);
                before.push(cell(r));
                judge(r, "before", k);
              }
              const afters: string[] = [];
              let places = n + 2;
              for (let k = 1; k <= n; k++) {
                if (!base.calls[k - 1]!.startsWith("read ")) continue;
                places += 1;
                const r = yield* run(draw, mode, kind, scenario, "after", k);
                afters.push("k=" + k + " " + cell(r));
                judge(r, "after", k);
              }
              log("W", label, scenario, kind, trapName, "| calls", n, "places", places, "| no stop in the wake:", cell(base), "| RED", red.length, red.slice(0, 6).join(" "), "| BEFORE", grouped(before), "| AFTER-READ", afters.join(" ; "));
            }).pipe(Effect.scoped),
          check(1),
        );
