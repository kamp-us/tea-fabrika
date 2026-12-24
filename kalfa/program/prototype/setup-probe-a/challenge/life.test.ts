// Asks 3, 4 and 5: the life of setup. Each line starts with L and says what happened.
import { it } from "@effect/vitest";
import { Program, State, Tool } from "@kalfa/program";
import * as Memory from "@kalfa/ledger/memory";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { Context, Deferred, Effect, Fiber, Layer, Option, Queue, Result, Schema, Stream } from "effect";

import { outputsOn } from "../../../src/cloudflare/internal/outputs.ts";
import { memoryText } from "../../../src/internal/journal.ts";
import { partsOf } from "../../../src/internal/parts.ts";
import { bootLife } from "../../../src/internal/process.ts";
import { Pid } from "../../../src/internal/schemas.ts";
import { on, placeIn } from "../../../src/laws/support.test-support.ts";
import { Process } from "../../../src/index.ts";
import { ProcessLedger } from "../../../src/ledger.ts";
import { implementGiven, privately } from "../lib.ts";
import { Box, box, Num } from "../small.ts";
import { bind, both, go, layer, one, outputs, run, said, spec, Total } from "./kit.ts";

const say = (what: string, form: string, ...rest: Array<unknown>) =>
  console.log(["L " + what, form, ...rest.map((x) => (typeof x === "string" ? x : JSON.stringify(x)))].join(" | "));
const totals = (shown: Array<any>) => shown.map((one) => one?.total ?? one);

it.live("setup fails, dies, interrupts itself, and is cut from outside", () =>
  Effect.gen(function* () {
    for (const [name, bad] of Object.entries({
      "typed failure (untyped caller)": Effect.fail({ _tag: "NoLogin", message: "NoLogin" }),
      "a defect": Effect.die("setup broke"),
      "interrupts itself": Effect.interrupt,
    })) {
      for (const form of ["given", "yield"] as const) {
        let setups = 0;
        const setup = Effect.suspend((): Effect.Effect<any, any> => (++setups === 1 ? bad : Effect.succeed({ k: 10 })));
        const made = both(setup, ({ n }, { k }) => Total.update((t) => t + n * k))[form];
        const out = yield* run(made, [[go(1), go(2)], [go(3)]]);
        say(`setup: ${name}`, form, out.exits, "shown", totals(out.shown), "reported", out.reported, "setups", setups);
      }
    }
    for (const form of ["given", "yield"] as const) {
      const log: Array<string> = [];
      let slow = true;
      const setup = Effect.gen(function* () {
        log.push("setup starts");
        if (slow) yield* Effect.sleep("10 seconds");
        log.push("setup ends");
        return { k: 1 };
      }).pipe(Effect.onInterrupt(() => Effect.sync(() => void log.push("setup interrupted"))));
      const program = Result.getOrThrow(bind(both(setup, ({ n }) => Total.update((t) => t + n))[form]));
      const opened = yield* placeIn(memoryText(), "journal/cut");
      const once = (messages: Array<unknown>) =>
        Stream.fromIterable(messages).pipe(program(), Stream.runCollect, Effect.provide(Layer.merge(on(opened), layer as any))) as Effect.Effect<unknown>;
      const fiber = yield* Effect.forkChild(once([go(5)()]));
      yield* Effect.sleep("30 millis");
      yield* Fiber.interrupt(fiber);
      slow = false;
      const shown = yield* once([]);
      say("slow setup cut from outside, then the next life", form, log, shown);
    }
  }),
);

it.live("who runs setup twice", () =>
  Effect.gen(function* () {
    let setups = 0;
    const setup = Effect.gen(function* () { setups++; yield* Effect.sleep("5 millis"); return { id: setups }; });
    // Two readers in one step.
    const mine = privately(setup);
    const seen: Array<unknown> = [];
    const twice = Program.implement(one, {
      inputs: { go: () => Effect.all([mine, mine], { concurrency: "unbounded" }).pipe(Effect.tap(([a, b]) => Effect.sync(() => void seen.push([a.id, b.id, a === b]))), Effect.asVoid) },
      outputs,
    });
    const out = yield* run(twice, [[go(1), go(2)]]);
    say("two readers at the same moment in one step", "yield", out.exits, "setups", setups, "each step saw", seen);

    // One bound program, two processes at once.
    for (const form of ["given", "yield"] as const) {
      setups = 0;
      const ids: Array<number> = [];
      const program = Result.getOrThrow(bind(both(setup, (_d, use) => Effect.sync(() => void ids.push(use.id)))[form]));
      yield* Effect.all([1, 2].map(() => Effect.gen(function* () {
        const opened = yield* placeIn(memoryText(), "journal/x");
        yield* Stream.make(go(1)(), go(2)()).pipe(program(), Stream.runDrain, Effect.provide(Layer.merge(on(opened), layer as any))) as Effect.Effect<void>;
      })), { concurrency: "unbounded" });
      say("two processes of one program at once", form, "setups", setups, "steps saw", ids.toSorted());
    }

    // A life that boots again under its own pid, as the registry does after an outage (`hooks.again`).
    for (const form of ["given", "yield"] as const) {
      setups = 0;
      const program = Result.getOrThrow(bind(both(setup, ({ n }) => Total.update((t) => t + n))[form]));
      const opened = yield* placeIn(memoryText(), "journal/again");
      for (const n of [1, 2])
        yield* Effect.scoped(Effect.gen(function* () {
          const life = yield* bootLife(partsOf(program), { args: undefined, hasArgs: false }, opened, { self: { name: "one", pid: Pid.make("same") }, ready: Effect.void });
          yield* life.handle(go(n)());
        }).pipe(Effect.provide(Layer.merge(on(opened), layer as any)))) as Effect.Effect<void>;
      say("two boots under one pid", form, "setups", setups);
    }
  }),
);

it.live("scopes, fibers and a kept context", () =>
  Effect.gen(function* () {
    for (const form of ["given", "yield"] as const) {
      const log: Array<string> = [];
      const res = Effect.acquireRelease(Effect.sync(() => (log.push("open"), { live: true })), (r) => Effect.sync(() => { r.live = false; log.push("close"); }));
      const use = (_: unknown, r: { live: boolean }) => Effect.sync(() => void log.push("used while " + (r.live ? "open" : "CLOSED")));
      let out = yield* run(both(res, use)[form], [[go(1), go(2)], [go(3)]]);
      say("resource, scope left open (types refuse it)", form, out.exits, log);
      log.length = 0;
      out = yield* run(both(Effect.scoped(res), use)[form], [[go(1), go(2)]]);
      say("resource, `Effect.scoped(setup)` (types take it)", form, out.exits, log);

      // A worker started in setup.
      const worker = Effect.gen(function* () {
        const jobs = yield* Queue.unbounded<Deferred.Deferred<string>>();
        yield* Queue.take(jobs).pipe(Effect.flatMap((job) => Deferred.succeed(job, "done")), Effect.forever, Effect.forkChild);
        return { ask: Effect.gen(function* () { const job = yield* Deferred.make<string>(); yield* Queue.offer(jobs, job); return yield* Deferred.await(job); }) };
      });
      const answers: Array<string> = [];
      out = yield* run(both(worker, (_d, { ask }) => Effect.gen(function* () {
        answers.push(Option.getOrElse(yield* Effect.timeoutOption(ask as Effect.Effect<string>, "200 millis"), () => "NO ANSWER"));
      }))[form], [[go(1), go(2), go(3)]]);
      say("a worker fiber started in setup", form, out.exits, answers);

      // The usual Effect habit: take the services once, provide them to each helper.
      const kept = Effect.gen(function* () {
        const services = yield* Effect.context<Box>();
        return { add: (n: number) => Total.update((t) => t + n).pipe(Effect.provideContext(services)) };
      });
      out = yield* run(both(kept, ({ n }, { add }) => add(n))[form], [[go(1), go(2), go(3)], [go(4), go(5)]]);
      say("setup keeps its context, helper writes a state", form, out.exits, "shown", totals(out.shown), "should be [1,3,6,10,15]");
    }
  }),
);

const Login = Tool.make("login", { parameters: Schema.String, success: Schema.String, execute: () => Effect.succeed("SECRET-LOGIN") });
const Fetch = Tool.make("fetch", { parameters: Schema.String, success: Schema.String, execute: (what) => Effect.succeed("fetched " + what) });
const Same = Tool.make("same", { parameters: Schema.String, success: Schema.String, execute: (what) => Effect.succeed("answer to " + what) });
it.effect("a tool in setup, and a step that runs again in a new life", () =>
  Effect.gen(function* () {
    for (const form of ["given", "yield"] as const)
      for (const same of [false, true]) {
        const heard: Array<string> = [];
        let crash = true;
        const made = both(
          Effect.map((same ? Same : Login)("login"), (token) => ({ token })),
          ({ n }, { token }) => Effect.gen(function* () {
            const got = yield* (same ? Same : Fetch)("item " + n);
            heard.push(`n=${n} token=${token} got=${got}`);
            if (n === 2 && crash) { crash = false; return yield* Effect.die("host fell over"); }
            yield* Total.update((t) => t + n);
          }),
        )[form];
        const out = yield* run(made, [[go(1), go(2)], [], [], [go(3)]]);
        say(`tool in setup, step 2 dies once, ${same ? "one tool for both" : "two tools"}`, form, out.exits, "shown", totals(out.shown), heard);
      }
    // Today, the same work in the handler: control.
    let crash = true;
    const heard: Array<string> = [];
    const control = Program.implement(one, { inputs: { go: ({ n }) => Effect.gen(function* () {
      const token = yield* Login("login"); const got = yield* Fetch("item " + n); heard.push(`n=${n} token=${token} got=${got}`);
      if (n === 2 && crash) { crash = false; return yield* Effect.die("host fell over"); }
      yield* Total.update((t) => t + n);
    }) }, outputs });
    const out = yield* run(control, [[go(1), go(2)], [], [], [go(3)]]);
    say("control: both tools in the handler", "today", out.exits, "shown", totals(out.shown), heard);
  }),
);

it.effect("memory of setup and saved state part ways", () =>
  Effect.gen(function* () {
    class Oops extends Error { readonly _tag = "Oops"; }
    for (const form of ["given", "yield"] as const) {
      const made = both(
        Effect.sync(() => { let total = 0; return { add: (n: number) => (total += n) }; }),
        ({ n }, { add }) => Effect.gen(function* () { yield* Total.set(add(n)); if (n === 2) return yield* Effect.fail(new Oops("typed")); }),
      )[form];
      const out = yield* run(made, [[go(1), go(2), go(3)], [go(4)]]);
      say("a counter in setup, step 2 fails typed, then a restart", form, out.exits, "shown", totals(out.shown), "a state alone would show [1,4,8]");

      // Setup itself writes a state.
      const first = both(Effect.as(Total.set(100), {}), ({ n }) => Effect.gen(function* () { if (n === 1) return yield* Effect.fail(new Oops("typed")); yield* Total.update((t) => t + n); }))[form];
      const wrote = yield* run(first, [[go(1), go(2)], [go(3)]]);
      say("setup sets the first state to 100, step 1 fails typed", form, wrote.exits, "shown", totals(wrote.shown));
    }
    // Today, a counter in the module: shared by every process, and it also outlives the failed step.
    let total = 0;
    const today = Program.implement(one, { inputs: { go: ({ n }) => Effect.gen(function* () { yield* Total.set((total += n)); if (n === 2) return yield* Effect.fail(new Oops("typed")); }) }, outputs });
    const out = yield* run(today, [[go(1), go(2), go(3)], [go(4)]]);
    say("control: the counter in the module", "today", "shown", totals(out.shown));
    // The delivery id read in setup.
    const ids: Array<unknown> = [];
    const kept = both(Effect.map(Program.Step, ({ id }) => ({ id })), (_d, use) => Effect.map(Program.Step, ({ id }) => void ids.push(use.id === id)));
    for (const form of ["given", "yield"] as const) { ids.length = 0; yield* run(kept[form], [[go(1), go(2)]]); say("setup keeps the step's id: is it the id of this step?", form, ids); }
  }),
);

class Other extends Context.Service<Other, { readonly x: number }>()("challenge/other") {}
it.effect("4: services of setup", () =>
  Effect.gen(function* () {
    for (const form of ["given", "yield"] as const) {
      let setups = 0;
      const needsBox = Effect.gen(function* () { setups++; return { call: (yield* Box).call }; });
      let out = yield* run(both(needsBox, (_d, { call }) => Effect.asVoid(call({})))[form], [[go(1)]], one, [], Layer.empty as any);
      say("declared service, not provided", form, out.exits, "setups", setups, "records", out.saved.length);
      const needsOther = Effect.gen(function* () { setups++; return { x: (yield* Other).x }; });
      setups = 0;
      out = yield* run(both(needsOther, () => Effect.void)[form], [[go(1)], []]);
      say("service not declared (types refuse it), not provided", form, out.exits, "setups", setups, "records", out.saved.length);
    }
  }),
);

const timed = Program.make("timed", spec);
const early = Program.make("early", { ...spec, inputs: { go: Num } });
it.live("5: init and timeout", () =>
  Effect.gen(function* () {
    for (const form of ["given", "yield"] as const) {
      let setups = 0;
      const setup = Effect.sync(() => ({ k: ++setups * 10 }));
      const mine = privately(setup);
      const heard: Array<string> = [];
      const made = form === "given"
        ? implementGiven(timed, setup, {
            inputs: { go: (_d, _g, { k }) => Effect.gen(function* () { heard.push("go " + k); yield* Process.startTimer("5 millis"); }) },
            timeout: (t, _g, { k }) => Effect.gen(function* () { heard.push(`timeout ${t._tag} ${k}`); yield* Total.set(k); }),
            outputs,
          })
        : Program.implement(timed, {
            inputs: { go: () => Effect.gen(function* () { heard.push("go " + (yield* mine).k); yield* Process.startTimer("5 millis"); }) },
            timeout: (t) => Effect.gen(function* () { const { k } = yield* mine; heard.push(`timeout ${t._tag} ${k}`); yield* Total.set(k); }),
            outputs,
          });
      const program = Result.getOrThrow(bind(made, timed));
      const opened = yield* placeIn(memoryText(), "journal/timed");
      const shown = yield* Stream.concat(Stream.make(go(1)()), Stream.fromEffectDrain(Effect.sleep("60 millis"))).pipe(program(), Stream.runCollect, Effect.provide(Layer.merge(on(opened), layer as any)));
      say("a timeout handler", form, heard, "shown", shown, "setups", setups);

      setups = 0; heard.length = 0;
      const more = form === "given"
        ? { init: (_g: any, use: any) => Effect.sync(() => void heard.push("init " + use.k)), outputs }
        : { init: () => Effect.map(mine, (use) => void heard.push("init " + use.k)), outputs };
      const out = yield* run(form === "given" ? both(setup, (_d, { k }) => Effect.sync(() => void heard.push("go " + k)), more, early).given : both(setup, () => Effect.void, more, early).yield, [[go(1)], [go(2)]], early);
      say("an init that needs setup", form, out.exits, heard, "setups", setups);
      const dead = both(Effect.die("setup broke"), () => Effect.void, { init: () => Effect.sync(() => void heard.push("init ran")), outputs }, early)[form];
      heard.length = 0;
      say("setup dies, an init that does not use it", form, (yield* run(dead, [[go(1)]], early)).exits, heard);
    }
  }),
);

it.effect("3: outputs, read where the hosts read them", () =>
  Effect.gen(function* () {
    // Every `outputs` here ignores what setup made.
    for (const form of ["given", "yield"] as const) {
      let setups = 0;
      const made = both(Effect.gen(function* () { setups++; return { call: (yield* Box).call }; }), ({ n }) => Total.update((t) => t + n))[form];
      const program = Result.getOrThrow(bind(made));
      const parts = partsOf(program);
      const opened = yield* placeIn(memoryText(), "journal/finish");
      yield* Stream.make(go(1)()).pipe(program(), Stream.runDrain, Effect.provide(Layer.merge(on(opened), layer as any)));
      const before = setups;
      // The runner's own `finish` after a stop: it reads the outputs with no life booted.
      const remote = yield* RemoteLedger;
      const name = Process.Name.make("finish-" + form);
      const finish = outputsOn(remote, name, parts).finish(opened, undefined, undefined);
      const bare = yield* Effect.exit(finish);
      const full = yield* Effect.exit(Effect.provide(finish, layer));
      say("Cloudflare `outputs.finish` with no program services", form, bare._tag, bare._tag === "Failure" ? String((bare.cause.reasons[0] as any)?.defect?.message).split("\n")[0]! : "", "with them", full._tag, "setups by finish", setups - before);

      // Another process reads this one's publications.
      setups = 0;
      const ledger = yield* Ledger;
      const id = Process.Id.make(crypto.randomUUID());
      const owner = Process.Id.make(crypto.randomUUID());
      const child = Process.Name.make("child-" + form);
      const lifeOf = { process: child, id, journal: child + "#" + id, parent: { id: owner, process: "parent", pid: Pid.make("p") }, program: "one", place: Process.Place.make("test") };
      const append = (tag: string, key: string, data: any) => ledger.append(ProcessLedger.streamOf(child), EntryId.make(tag + ":" + key), { type: tag, body: { _tag: tag, ...data } });
      yield* append("starting", id, { ...lifeOf, version: "v1", shutdown: 1, request: JSON.stringify([owner, "r"]) });
      yield* ledger.append("journal/" + lifeOf.journal, EntryId.make("opened:1"), { type: "opened", body: { record: { _tag: "opened", count: 1, id: "first" } } });
      yield* append("started", "pid1", { ...lifeOf, pid: "pid1" });
      const read = ledger.transaction((tx) => ({ read: ProcessLedger.publications(tx, { name: child, id, version: "v1", owner, program } as never) })).pipe(Effect.flatMap((s: any) => s.read as Effect.Effect<any>));
      const alone = yield* Effect.exit(read);
      const served = yield* Effect.exit(Effect.provide(Effect.andThen(read, read), layer));
      say("`ProcessLedger.publications` before any message", form, "no services", alone._tag, alone._tag === "Success" ? alone.value : String((alone.cause.reasons[0] as any)?.defect?.message).split("\n")[0]!, "two reads with services", served._tag, "setups", setups);
    }
  }).pipe(Effect.provide(Memory.layer()), Effect.scoped) as unknown as Effect.Effect<void>,
);

it.live("memory: what is kept of a life that is over", () =>
  Effect.gen(function* () {
    const { setFlagsFromString } = yield* Effect.promise(() => import("node:v8"));
    const { runInNewContext } = yield* Effect.promise(() => import("node:vm"));
    setFlagsFromString("--expose-gc");
    const gc = runInNewContext("gc") as () => void;
    for (const form of ["given", "yield"] as const) {
      const refs: Array<WeakRef<object>> = [];
      const made = both(Effect.sync(() => { const big = { bytes: new Array(1000).fill(1) }; refs.push(new WeakRef(big)); return big; }), () => Effect.void)[form];
      const program = Result.getOrThrow(bind(made));
      for (let i = 0; i < 50; i++) {
        const opened = yield* placeIn(memoryText(), "journal/x" + i);
        yield* Stream.make(go(1)()).pipe(program(), Stream.runDrain, Effect.provide(Layer.merge(on(opened), layer as any)));
      }
      for (let i = 0; i < 5; i++) { yield* Effect.sleep("10 millis"); gc(); }
      say("50 lives over, then the garbage collector", form, "setup values still in memory", refs.filter((r) => r.deref()).length);
      said(bind(made));
    }
  }) as unknown as Effect.Effect<void>,
);
void State;
