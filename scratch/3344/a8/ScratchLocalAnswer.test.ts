// SCRATCH for ticket 3344, never committed: what a local job does with an answer to an earlier deferred call
// when a stop or kill is saved around the answer's arrival.
import { it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import { Process, Program, Tool } from "@kalfa/program";
import { Clock, Deferred, Effect, Schema, Stream } from "effect";
import type { TestClock } from "effect/testing";

import { job, line } from "./Confirmation.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");

type Opts = {
  trap: boolean;
  action: "stop" | "kill";
  state: "idle" | "busy" | "held";
  order: "answer-first" | "stop-first" | "none";
  k: number;
  subject?: "answer" | "timer";
};

export const run = (draw: { id: number; word: number; order: boolean }, o: Opts) =>
  Effect.gen(function* () {
    const clock = (yield* Clock.Clock) as TestClock.TestClock;
    const timer = o.subject === "timer";
    const events: string[] = [];
    const tokens: Array<Tool.Token<"later", number, string>> = [];
    const busy = yield* Deferred.make<void>();
    const gate = yield* Deferred.make<void>();
    const later = Tool.deferred("later", {
      parameters: Schema.Int,
      success: Schema.Int,
      error: Schema.String,
      execute: (_n, _key, token) =>
        Effect.sync(() => {
          tokens.push(token);
        }),
    });
    const handler = function* (m: unknown) {
      if (typeof m === "string") {
        if (m === "ask") {
          yield* later(1);
          events.push("asked");
          return;
        }
        if (m === "timer") {
          yield* Process.startTimer(1000);
          events.push("timer-set");
          return;
        }
        if (m === "hold") {
          events.push("hold");
          yield* Deferred.succeed(busy, undefined);
          yield* Deferred.await(gate);
          events.push("hold-done");
          return;
        }
        events.push("msg:" + m);
        return;
      }
      if ((m as { _tag?: string })._tag === "timeout") {
        events.push("TIMEOUT");
        return;
      }
      if ((m as { _tag?: string })._tag === "exit") {
        events.push("EXIT");
        yield* Effect.yieldNow;
        events.push("EXIT-done");
        return;
      }
      events.push("ANSWER");
    };
    const worker = (
      o.trap
        ? Program.make("worker").pipe(Program.inputs(Schema.Union([Schema.String, later.answer, Process.Timeout, Process.Exit]), handler))
        : Program.make("worker").pipe(Program.inputs(Schema.Union([Schema.String, later.answer, Process.Timeout]), handler))
    ) as never;
    const f = yield* lab(draw, [worker]);

    // every Ledger call of the side that runs the job goes through this tap
    let armed = false;
    let touched = 0;
    let n = 0;
    let injected = false;
    let inject: Effect.Effect<void> = Effect.void;
    const calls: string[] = [];
    const before = (label: string) =>
      Effect.suspend(() => {
        touched += 1;
        if (!armed) return Effect.succeed(-1);
        const at = n++;
        calls.push(label);
        if (at !== o.k || injected) return Effect.succeed(at);
        injected = true;
        return Effect.as(Effect.uninterruptible(inject), at);
      });
    const base = f.ledger;
    const tapped = Ledger.of({
      ...base,
      append: (s, i, e, opt) => Effect.flatMap(before("append " + s + " " + e.type), () => base.append(s, i, e, opt)),
      read: (s, a, opt) => Stream.unwrap(Effect.as(before("read " + s), base.read(s, a, opt))),
      wait: (s, a) => Effect.flatMap(before("wait " + s), () => base.wait(s, a)),
      follow: (s, a) => Stream.unwrap(Effect.as(before("follow " + s), base.follow(s, a))),
      transaction: (step) =>
        Effect.flatMap(before("tx"), (at) =>
          base.transaction((tx) => {
            const wrote: string[] = [];
            const out = step({
              ...tx,
              append: (s, i, e) => {
                wrote.push(s + ":" + e.type);
                return tx.append(s, i, e);
              },
            });
            if (at >= 0 && wrote.length) calls[at] = "tx writes " + wrote.join(",");
            return out;
          }),
        ),
    });
    const host = yield* f.connect([f.guest], tapped);
    const registry = yield* host.open;
    const to = yield* f.start(registry, nameOf("job" + draw.id), worker);
    const door = (yield* f.bind([f.guest])).sendDoor;
    const send = (key: string, body: Schema.Json) =>
      f.commands.submit(to, delivery(key), body).pipe(
        Effect.provideService(SendDoor, door),
        Effect.map((r) => r._tag as string),
        Effect.catchCause((c) => Effect.succeed("failed:" + String(c).slice(0, 80))),
      );
    // The job's work crosses real promises, so wait in real time: quiet for 25 ms with no call and no event.
    const pause = Effect.promise(() => new Promise<void>((done) => setTimeout(done, 1)));
    const settle = Effect.gen(function* () {
      let same = 0;
      let last = -1;
      for (let i = 0; i < 3000 && same < 25; i++) {
        yield* pause;
        const now = touched * 1000 + events.length;
        same = now === last ? same + 1 : 0;
        last = now;
      }
    });
    const until = (done: () => boolean) =>
      Effect.gen(function* () {
        for (let i = 0; i < 3000 && !done(); i++) yield* pause;
        return done();
      });

    if (timer) {
      yield* send("m-timer", "timer");
      yield* until(() => events.includes("timer-set"));
    } else {
      yield* send("m-ask", "ask");
      yield* until(() => events.includes("asked") && tokens.length > 0);
    }
    yield* settle;
    if (o.state === "busy") {
      yield* send("m-hold", "hold");
      yield* until(() => events.includes("hold"));
      yield* settle;
    }
    let paused = "none";
    if (o.state === "held") {
      // The job is paused with a deferred call open, and a plain message is held at its admission.
      paused = (yield* f.control(to, "pause"))._tag;
      yield* send("m-x", "x");
      yield* settle;
    }
    const answer = timer ? null : (Schema.encodeSync(Schema.toCodecJson(later.answer))(Tool.succeed(tokens[0]!, 7)) as Schema.Json);
    let sent = "not sent";
    let decided = "none";
    const stop = Effect.gen(function* () {
      const ask = job(to, o.action, id());
      const answered = yield* f.submit(line(ask), "prompt", ask).pipe(
        Effect.map((r) => r._tag as string),
        Effect.catchCause((c) => Effect.succeed("failed:" + String(c).slice(0, 80))),
      );
      decided = answered;
    });
    // the answer is sent, or the timer comes due
    const reply = timer
      ? Effect.gen(function* () {
          yield* clock.adjust(1500);
          sent = "due";
        })
      : Effect.gen(function* () {
          sent = yield* send("m-reply", answer);
        });
    armed = true;
    if (o.order === "none") {
      yield* reply;
    } else if (o.order === "answer-first") {
      inject = stop;
      yield* reply;
    } else {
      inject = reply;
      yield* stop;
    }
    if (o.state === "busy") yield* Deferred.succeed(gate, undefined);
    yield* settle;
    const total = n;
    if (o.order !== "none" && !injected) {
      injected = true;
      yield* inject;
      yield* settle;
    }
    armed = false;
    const facts = () => read(f.ledger, "processes/" + to.name).pipe(Effect.map((rows) => rows.map((r) => r.type)));
    let last = yield* facts();
    for (let i = 0; i < 300 && o.order !== "none" && last.at(-1) !== "released"; i++) {
      yield* pause;
      last = yield* facts();
    }
    const takes = (yield* read(f.ledger, "os/takes")).map((r) => (r.body as { entry?: string }).entry ?? "?");
    const inbox = (yield* read(f.ledger, "inbox/" + to.name)).map((r) => r.id + ":" + r.type);
    return {
      total,
      calls,
      events: events.join(","),
      answerTaken: events.includes(timer ? "TIMEOUT" : "ANSWER"),
      exit: events.filter((e) => e === "EXIT").length,
      exitDone: events.filter((e) => e === "EXIT-done").length,
      sent,
      decided,
      paused,
      released: last.at(-1) === "released",
      facts: last.join(" "),
      takes: takes.join(","),
      inbox: inbox.join(","),
    };
  }).pipe(Effect.scoped);

const states = (process.env["LA_STATES"] ?? "idle,busy").split(",") as Opts["state"][];
const actions = (process.env["LA_ACTIONS"] ?? "stop,kill").split(",") as Opts["action"][];
const orders = (process.env["LA_ORDERS"] ?? "answer-first,stop-first").split(",") as Opts["order"][];
const traps = (process.env["LA_TRAPS"] ?? "trap,plain").split(",");
const baseOnly = process.env["LA_BASE"] === "1";
const subject = (process.env["LA_SUBJECT"] ?? "answer") as "answer" | "timer";

for (const state of states)
  for (const trapName of traps)
    it.effect.prop(
      "LA base " + state + " " + trapName,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const trap = trapName === "trap";
          const b = yield* run(draw, { trap, action: "stop", state, order: "none", k: 99999, subject });
          log("LA base", state, trapName, "| calls", b.total, "| events", b.events, "| answer taken:", b.answerTaken, "| send:", b.sent, "| paused:", b.paused, "| takes:", b.takes, "| facts:", b.facts);
          if (process.env["LA_CALLS"]) log("LAcalls", state, trapName, b.calls.map((c, i) => i + ":" + c).join(" | "));
        }),
      { arbitrary: { runs: 1, seed: 7 } },
    );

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

if (!baseOnly)
  for (const state of states)
    for (const order of orders)
      for (const action of actions)
        for (const trapName of traps)
          it.effect.prop(
            "LA " + state + " " + order + " " + action + " " + trapName,
            draws,
            (draw) =>
              Effect.gen(function* () {
                const trap = trapName === "trap";
                const first = yield* run(draw, { trap, action, state, order, k: 99999, subject });
                const cells: string[] = [];
                let taken = 0;
                for (let k = 0; k <= first.total + 1; k++) {
                  const r = k === first.total + 1 ? first : yield* run(draw, { trap, action, state, order, k, subject });
                  if (r.answerTaken) taken += 1;
                  cells.push(
                    subject + ":" + (r.answerTaken ? "TAKEN" : "not-taken") + " send:" + r.sent + " exit:" + r.exit + "/" + r.exitDone + (r.released ? " released" : " NOT-released") + " [" + r.events + "]",
                  );
                }
                log("LA", state, order, action, trapName, "| places", first.total + 2, "| answer taken at", taken, "places |", grouped(cells));
              }),
            { arbitrary: { runs: 1, seed: 7 } },
          );
