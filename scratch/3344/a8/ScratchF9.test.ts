// SCRATCH for ticket 3344, never committed: a stop or kill saved at every Ledger call of a wake that has four messages waiting.
import { it } from "@effect/vitest";
import { Effect, Exit, Option } from "effect";

import { ProcessLedger } from "../ledger.ts";

import { Process } from "../index.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { started } from "./Registered.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");
type Kind = "stop" | "kill" | "lost" | "killlost";
type Draw = Parameters<typeof family>[0];
type Mode = { check?: "fact" | "wake" | "none"; skip?: "before" | "all" | "jump" | "none"; every?: number; pending?: string };
const MAIL = ["m1", "m2", "m3", "m4"];
const isExit = (m: unknown) => typeof m === "object" && m !== null && "_tag" in m && (m as { _tag: unknown })._tag === "exit";

/** One run. The stop is saved just before Ledger call `k` of the child's wake (`when` "before"), or just after call `k` answered (`when` "after"). */
export const run = (draw: Draw, mode: Mode, kind: Kind, when: "before" | "after", k: number) =>
  Effect.gen(function* () {
    (globalThis as { __f9?: Mode }).__f9 = mode;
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
    for (const m of MAIL) yield* w.post(w.child, m);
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
    const bodies = () => w.inputs.filter((i) => MAIL.includes(String(i.message))).length;
    const exits = () => w.inputs.filter((i) => isExit(i.message)).length;
    const calls: string[] = [];
    const bodiesAt: number[] = [];
    let counting = true;
    let seen = 0;
    let at: { bodies: number; exits: number; call: string; admission: boolean } | undefined;
    const inject = (admission: boolean) =>
      Effect.gen(function* () {
        counting = false;
        if (kind === "lost" || kind === "killlost") w.faults.after = "stopping";
        yield* Effect.exit(stop);
        w.faults.after = "";
        w.faults.offline = false;
        at = { bodies: bodies(), exits: exits(), call: calls.at(-1) ?? "before the wake", admission };
        counting = true;
      });
    const name = (op: string, call: { stream?: string; type?: string; types?: readonly string[] }) =>
      op + " " + String(call.stream).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/t\d+/g, "<p>") + (call.type ? " " + call.type : "") + (call.types?.length === 1 ? " only " + call.types[0] : "");
    w.fault.tap = async (op, call) => {
      if (!counting) return;
      seen++;
      calls.push(name(op, call));
      bodiesAt.push(bodies());
      if (when === "before" && seen === k) await Effect.runPromise(inject(false));
    };
    w.fault.tapAfter = async (_op, call) => {
      if (!counting || when !== "after" || seen !== k || at) return;
      await Effect.runPromise(inject(call.types?.length === 1 && call.types[0] === "stopping"));
    };
    if (when === "before" && k === 0) yield* inject(false);
    const woke = yield* Effect.exit(w.wake(child.id));
    const inWake = calls.length;
    counting = false;
    w.fault.tap = undefined;
    w.fault.tapAfter = undefined;
    if (!at) yield* inject(false);
    for (let i = 0; i < 3; i++) {
      yield* Effect.exit(w.wake(child.id));
      yield* Effect.exit(w.wake(w.p.id));
    }
    const facts = yield* w.factsOf(w.child);
    const reason = (facts.findLast((e) => e.type === "exited")?.body as { reason?: { _tag?: string } } | undefined)?.reason?._tag ?? "none";
    (globalThis as { __f9?: Mode }).__f9 = undefined;
    const journal = k === 9999 ? yield* w.read("journal/" + w.child + "#" + child.id) : [];
    // What the local project's own reader of a send's result says about each waiting message, on these streams.
    const told: string[] = [];
    if (process.env["F9_TOLD"]) {
      const kept = new Map<string, readonly unknown[]>();
      for (const s of ["processes/" + w.child, "journal/" + w.child + "#" + child.id, "inbox/" + w.child]) kept.set(s, yield* w.read(s));
      const tx = {
        read: (stream: string, after: number) => {
          const rows = kept.get(stream);
          if (!rows) throw new Error("the reader asked for " + stream);
          return { entries: (rows as { revision: number }[]).filter((e) => e.revision > after), next: Option.none() };
        },
      };
      for (const m of MAIL) {
        const entry = (kept.get("inbox/" + w.child) as { id: string }[]).find((e) => e.id === m)!;
        const result = Option.getOrUndefined(yield* ProcessLedger.deliveryResult(tx as never, w.child, child.id as never, entry as never, m));
        told.push(
          m + "=" + (!result ? "none" : result.refused ? "refused" : result.answered ? "answered" : result.exited ? (result.taken ? "interrupted" : "untouched") : "pending"),
        );
      }
    }
    return {
      told: told.join(" "),
      calls,
      bodiesAt,
      journal: journal.map((e) => e.position + ":" + e.type + ":" + JSON.stringify(e.body).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").slice(0, 150)),
      inWake,
      woke: Exit.isSuccess(woke) ? "ok" : "failed",
      admission: at!.admission,
      at: at!.call,
      after: bodies() - at!.bodies,
      total: bodies(),
      exitsAfter: exits() - at!.exits,
      exits: exits(),
      reason,
      released: facts.some((e) => e.type === "released"),
      facts: facts.map((e) => e.type).join(" "),
      handled: w.inputs.map((i) => (isExit(i.message) ? "EXIT" : String(i.message))).filter((m) => m === "EXIT" || MAIL.includes(m)).join(","),
    };
  });

const grouped = (cells: readonly string[], from0 = 0) => {
  const out: string[] = [];
  let from = 0;
  for (let k = 1; k <= cells.length; k++)
    if (k === cells.length || cells[k] !== cells[from]) {
      out.push((from === k - 1 ? "k=" + (from + from0) : "k=" + (from + from0) + ".." + (k - 1 + from0)) + " " + cells[from]);
      from = k;
    }
  return out.join(" ; ");
};

const MODES: Record<string, Mode> = {
  fix: { check: "fact", skip: "before" },
  jump: { check: "fact", skip: "jump" },
  fix8: { check: "fact", skip: "jump", pending: "gate" },
  today: { check: "none", skip: "none" },
  "plant-no-check": { check: "none", skip: "before" },
  "plant-wake-entry": { check: "wake", skip: "before" },
  "plant-every-2": { check: "fact", skip: "before", every: 2 },
  "plant-no-skip": { check: "fact", skip: "none" },
  "plant-skip-all": { check: "fact", skip: "all" },
};
const wanted = (process.env["F9_MODES"] ?? "fix").split(",").filter((label) => label in MODES);
const kinds = (process.env["F9_KINDS"] ?? "stop,kill,lost,killlost").split(",") as Kind[];

for (const label of wanted)
  for (const kind of kinds)
    for (const trap of [false, true])
      it.effect.prop(
        "F9 " + label + " " + kind + (trap ? " trap" : " plain"),
        cases,
        (drawn) =>
          Effect.gen(function* () {
            const mode = MODES[label]!;
            const draw = { ...drawn, trap, batch: 100 };
            const base = yield* run(draw, mode, kind, "before", 9999);
            if (kind === "stop" && !trap && label === "fix") log("F9journal", base.journal.slice(-12).join(" | "));
            if (kind === "stop" && !trap) log("F9calls", label, base.calls.slice(0, base.inWake).map((c, i) => i + 1 + ":" + c).join(" | "));
            const n = base.inWake;
            const cell = (r: Effect.Success<ReturnType<typeof run>>) =>
              "after:" + r.after + (r.admission ? "(admitted)" : "") + " exit:" + r.exits + " " + r.reason + (r.released ? " released" : " NOT-released") + (r.woke === "ok" ? "" : " wake-failed") + " [" + r.handled + "]";
            const before: string[] = [];
            const red: string[] = [];
            // the admission reads of the base run, and how many bodies had started when each call was made
            const admissions = base.calls.flatMap((c, i) => (c.endsWith(" only stopping") ? [i + 1] : []));
            const admitted = (when: "before" | "after", k: number) =>
              admissions.some((a, j) => (when === "before" ? a < k : a <= k) && k <= n && base.bodiesAt[k - 1] === j);
            const judge = (r: Effect.Success<ReturnType<typeof run>>, when: "before" | "after", k: number) => {
              const tag = (when === "before" ? "b" : "a") + k;
              const wantExit = trap && (kind === "stop" || kind === "lost") ? 1 : 0;
              // no ordinary message is taken after the stop, but the one whose admission read had already answered
              if (r.after > (admitted(when, k) ? 1 : 0)) red.push(tag + ":taken-after-stop=" + r.after);
              if (r.exits !== wantExit) red.push(tag + ":exit-handler=" + r.exits);
              if (!r.released) red.push(tag + ":not-released");
            };
            for (let k = 0; k <= n + 1; k++) {
              const r = yield* run(draw, mode, kind, "before", k);
              before.push(cell(r));
              judge(r, "before", k);
            }
            const afters: string[] = [];
            for (let k = 1; k <= n; k++) {
              if (!base.calls[k - 1]!.startsWith("read ")) continue;
              const r = yield* run(draw, mode, kind, "after", k);
              afters.push("k=" + k + "(" + base.calls[k - 1] + ") " + cell(r));
              judge(r, "after", k);
            }
            log("F9", label, kind, trap ? "trap" : "plain", "| calls", n, "| no stop in the wake:", cell(base), "| RED", red.length, red.slice(0, 12).join(" "), "| BEFORE", grouped(before), "| AFTER-READ", afters.filter((a) => a.includes("only stopping") || a.includes("after:1") || a.includes("after:2") || a.includes("after:3") || a.includes("after:4")).join(" ; "));
          }).pipe(Effect.scoped),
        check(1),
      );
