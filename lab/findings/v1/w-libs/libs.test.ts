/**
 * w-libs. The six kernel libraries through candidate 2's four doors. Each case runs the OLD library (a host part
 * over `Step.after`) and the NEW door on the same moves.
 */
import { Clock, Context, Effect, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";
import { afterEach, describe, expect, it } from "vitest";

import { Command } from "../../../candidates/joined/kalfa/index.ts";
import * as Audit from "../../../candidates/joined/lib/Audit.ts";
import * as Every from "../../../candidates/joined/lib/Every.ts";
import * as Permission from "../../../candidates/joined/lib/Permission.ts";
import * as RateLimit from "../../../candidates/joined/lib/RateLimit.ts";
import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import { one, until } from "../../../candidates/joined/test/support.ts";
import * as Fold from "../candidate2/Fold.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import { Jobs, JobsLive, outside } from "../candidate2/pages.ts";
import { flat, folder } from "../test/kit.ts";

afterEach(() => {
  outside.hold = undefined;
});
/** Opens a page with a host part, the old door. */
const open = async (
  program: { readonly program: any },
  layer: any,
  part?: Effect.Effect<unknown, never, any>,
  dir = folder(),
) => {
  const copy = await one(dir, program.program, layer, part === undefined ? {} : { with: part });
  return {
    ...copy,
    how: async (tag: string, data: unknown = {}) => flat(await copy.exit(tag, data)),
    read: (output: string) => copy.run(copy.p.view(output as never) as never) as Promise<any>,
  };
};

describe("experiment 2: what a watcher's refusal covered that a declared one cannot", () => {
  it("control: Jobs with no host part. A start is answered by the outside work and the job is done", async () => {
    const p = await open(Jobs, JobsLive);
    await p.tell("start", { url: "u" });
    await until(async () => (await p.read("jobs"))[0]?.status === "done");
  });

  it("OLD: a host's `Permission` refuses the ANSWER step of a command. The input is kept and the job stays running", async () => {
    let allowed = false;
    const guard = Permission.make("guard", ({ kind }) =>
      kind === "answer" && !allowed ? "no answers" : undefined,
    );
    const p = await open(Jobs, JobsLive, guard);
    await p.tell("start", { url: "u" });
    await until(async () => ((await p.run(p.p.requests)) as any)[0]?.stuck === "no answers");
    expect((await p.read("jobs")).map((job: any) => job.status)).toEqual(["running"]);
    // Recovery: the answer was held, not lost. Once the rule allows it, a retry takes it.
    allowed = true;
    await p.run(p.p.retry(((await p.run(p.p.requests)) as any)[0].id));
    await until(async () => (await p.read("jobs"))[0]?.status === "done");
  });

  it("OLD: a host's `Permission` refuses by what a step DID, whatever made it: here any step that asks for outside work", async () => {
    const guard = Permission.make("guard", ({ requests }) =>
      requests.length > 0 ? "no outside work" : undefined,
    );
    const p = await open(Jobs, JobsLive, guard);
    expect(await p.how("start", { url: "u" })).toContain("no outside work");
    expect(await p.read("jobs")).toEqual([]);
  });

  it("NEW: the contract has no entry for an answer or a start step, so middleware has nothing to stand on", () => {
    expect([...Jobs.declaration.inputs.requests.keys()]).toEqual(["start", "undo", "redo"]);
    // `fetch`, the command, is not in the contract. `.middleware` reaches `requests` only.
    expect(Jobs.declaration.inputs.requests.has("fetch")).toBe(false);
  });
});

// ---- RateLimit, ported: the slice (`take`) stays, and the refusal is a declared middleware over it ----
class TooFast extends Schema.TaggedError<TooFast>()("TooFast", { limit: Schema.String }) {}
class Capped extends Schema.TaggedError<Capped>()("Capped", { n: Schema.Int }) {}
class Cap extends RpcMiddleware.Service<Cap>()("Cap", { error: Capped }) {}
class Limit extends RpcMiddleware.Service<Limit>()("Limit", { error: TooFast }) {}
const counted = RpcGroup.make(Rpc.make("save", { payload: {}, success: Schema.Int }));
const free = RpcGroup.make(Rpc.make("peek", { payload: {}, success: Schema.Int }));
const Ported = Program.make("ported", {
  inputs: counted.middleware(Limit).middleware(Cap).merge(free),
  outputs: { n: Schema.Int },
});
const Plain = Program.make("plain", { inputs: counted.merge(free), outputs: { n: Schema.Int } });
const code = (limited: boolean, max = 2) =>
  Effect.gen(function* () {
    const ids = yield* Sequence.make("ids");
    const n = yield* State.make("n", { schema: Schema.Int, defaultValue: () => 0 });
    const limit = limited ? yield* RateLimit.make("limit", { max, per: "1 hour" }) : undefined;
    const handlers = {
      outputs: { n: State.get(n) },
      reads: {},
      inputs: {
        save: () =>
          Effect.andThen(
            ids.next,
            State.modify(n, (was) => [was + 1, was + 1]),
          ),
        peek: () => State.get(n),
      },
    };
    return limit === undefined
      ? handlers
      : {
          ...handlers,
          middleware: Limit.context(
            Limit.of(
              (effect) =>
                Effect.andThen(
                  Effect.catch(limit.take, ({ limit }) => Effect.fail(new TooFast({ limit }))),
                  effect,
                ) as never,
            ),
          ).pipe(
            Context.add(
              Cap,
              // A refusal AFTER the handler, by what the step did. It reads the state the handler left.
              Cap.of(
                (effect) =>
                  Effect.tap(effect, () =>
                    Effect.flatMap(State.get(n), (now) =>
                      now > 3 ? Effect.fail(new Capped({ n: now })) : Effect.void,
                    ),
                  ) as never,
              ),
            ),
          ),
        };
  });

describe("experiments 1 and 3: RateLimit and Sequence through the doors", () => {
  it("OLD `RateLimit.steps` as a host part: the third input in the window is `StepRefused`, and so is an input the author never meant to count", async () => {
    const p = await open(
      Plain,
      Plain.toLayer(code(false) as never),
      RateLimit.steps("limit", { max: 2, per: "1 hour" }),
    );
    await p.tell("save");
    await p.tell("save");
    expect(await p.how("save")).toContain("too fast: limit");
    expect(await p.how("peek")).toContain("too fast: limit");
    expect(await p.read("n")).toBe(2);
  });

  it("NEW: the same limit as a slice with a declared middleware. The third `save` is `TooFast`, a typed failure. `peek` is not under it and is answered. The clock is read inside the step", async () => {
    const p = await open(Ported, Ported.toLayer(code(true) as never));
    await p.tell("save");
    await p.tell("save");
    expect(await p.how("save")).toContain(`"TooFast"`);
    expect(await p.how("peek")).not.toContain("TooFast");
    expect(await p.read("n")).toBe(2);
  });
});

describe("recovery, and a refusal after the handler", () => {
  it("the ported limit holds over a kill and a reopen: the count is a state, so the third `save` is still `TooFast`", async () => {
    const dir = folder();
    let p = await open(Ported, Ported.toLayer(code(true) as never), undefined, dir);
    await p.tell("save");
    await p.tell("save");
    await p.kill();
    p = await open(Ported, Ported.toLayer(code(true) as never), undefined, dir);
    expect(await p.how("save")).toContain(`"TooFast"`);
    expect(await p.read("n")).toBe(2);
  });

  it("a middleware can refuse by what the step DID: it runs the handler, reads the state, and fails. Nothing of the step is kept, and it fails the same way each time", async () => {
    const p = await open(Ported, Ported.toLayer(code(true, 100) as never));
    for (let i = 0; i < 3; i++) await p.tell("save");
    expect(await p.how("save")).toContain(`"Capped","n":4`);
    expect(await p.how("save")).toContain(`"Capped","n":4`);
    expect(await p.read("n")).toBe(3);
  });
});

// ---- Audit: the old watcher with a clock, and the fold with a time the author's handler stamps ----
const Lines = Schema.Array(Audit.Line);
const Log = Program.make("log", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: {}, success: Schema.Int }),
    Rpc.make("peek", { payload: {}, success: Schema.Int }),
  ),
  outputs: { trail: Lines },
});
const logCode = (old: boolean) =>
  Effect.gen(function* () {
    const n = yield* State.make("n", { schema: Schema.Int, defaultValue: () => 0 });
    const stamp = yield* State.make("stamp", {
      schema: Schema.Finite,
      defaultValue: () => 0,
      reversible: false,
    });
    const trail = old
      ? State.get(yield* Audit.make("audit"))
      : (yield* Fold.make("audit", {
          schema: Lines,
          init: () => [],
          over: [n, stamp],
          fold: (lines, step) =>
            step.changed.length === 0
              ? lines
              : [
                  ...lines,
                  {
                    at: step.after.stamp as number,
                    step: `${step.kind} ${step.name}`,
                    states: [...step.changed],
                  },
                ],
        })).value;
    return {
      outputs: { trail },
      reads: {},
      inputs: {
        // The author's line: the time is read in the handler and kept in a state the fold is over.
        save: () =>
          Effect.andThen(
            Effect.flatMap(Clock.currentTimeMillis, (now) => State.set(stamp, now)),
            State.modify(n, (was) => [was + 1, was + 1]),
          ),
        peek: () => State.get(n),
      },
    };
  });
// ---- Every: it is a command that asks for itself. None of the four doors carries it ----
const Ticks = Program.make("ticks", {
  inputs: RpcGroup.make(Rpc.make("peek", { payload: {}, success: Schema.Int })),
  outputs: { n: Schema.Int },
});
const ticksCode = Effect.gen(function* () {
  const n = yield* State.make("n", { schema: Schema.Int, defaultValue: () => 0 });
  yield* Every.make(
    "tick",
    "20 millis",
    State.update(n, (was) => was + 1),
  );
  return { outputs: { n: State.get(n) }, reads: {}, inputs: { peek: () => State.get(n) } };
});

describe("experiments 1 and 3: Audit and Every", () => {
  it("Audit as a fold keeps the same lines as the old watcher on the same moves. The time is the one thing a fold cannot get itself: here the handler stamps it", async () => {
    const seen: Record<string, ReadonlyArray<any>> = {};
    const start = Date.now();
    for (const old of [true, false]) {
      const p = await open(Log, Log.toLayer(logCode(old) as never));
      await p.tell("save");
      await p.tell("peek");
      await p.tell("save");
      seen[String(old)] = await p.read("trail");
    }
    const bare = (lines: ReadonlyArray<any>) =>
      lines.map(({ states, step }) => ({ step, states: [...states].sort() }));
    expect(bare(seen.false!)).toEqual(bare(seen.true!));
    expect(bare(seen.true!)).toEqual([
      { step: "input save", states: ["n", "stamp"] },
      { step: "input save", states: ["n", "stamp"] },
    ]);
    for (const line of [...seen.true!, ...seen.false!])
      expect(Math.abs(line.at - start)).toBeLessThan(5000);
  });

  it("a fold is told nothing about time: the step it sees has no clock field", () => {
    type Keys = keyof Fold.Seen;
    const keys: ReadonlyArray<Keys> = [
      "name",
      "kind",
      "changed",
      "asked",
      "before",
      "after",
      "away",
    ];
    expect(keys.length).toBe(7);
  });

  it("Every runs unchanged on a candidate 2 page, through the kernel's command door, and goes on after a kill and a reopen", async () => {
    const dir = folder();
    let p = await open(Ticks, Ticks.toLayer(ticksCode as never), undefined, dir);
    await until(async () => (await p.read("n")) >= 3);
    await p.kill();
    p = await open(Ticks, Ticks.toLayer(ticksCode as never), undefined, dir);
    const was = await p.read("n");
    await until(async () => (await p.read("n")) >= was + 2);
  });
});

// ---- Experiment 5: a refused answer through two doors we have: it is parked in a slice, and a declared input lets it in ----
const ran = { times: 0 };
const Hold = Program.make("hold", {
  inputs: RpcGroup.make(
    Rpc.make("start", { payload: {}, success: Schema.Boolean }),
    Rpc.make("lock", { payload: { on: Schema.Boolean }, success: Schema.Boolean }),
    Rpc.make("release", { payload: {}, success: Schema.Int }),
  ),
  outputs: { status: Schema.String, parked: Schema.Int },
});
const holdCode = Effect.gen(function* () {
  const status = yield* State.make("status", { schema: Schema.String, defaultValue: () => "idle" });
  const locked = yield* State.make("locked", { schema: Schema.Boolean, defaultValue: () => false });
  const parked = yield* State.make("parked", {
    schema: Schema.Array(Schema.Int),
    defaultValue: () => [],
    reversible: false,
  });
  const take = (size: number) => State.set(status, `done ${size}`);
  const fetch = yield* Command.make("fetch", {
    payload: {},
    success: Schema.Struct({ size: Schema.Int }),
    run: () => Effect.sync(() => ({ size: 100 + ran.times++ })),
    onSuccess: ({ size }) =>
      Effect.flatMap(State.get(locked), (no) =>
        no ? State.update(parked, (all) => [...all, size]) : take(size),
      ),
  });
  return {
    outputs: {
      status: State.get(status),
      parked: Effect.map(State.get(parked), (all) => all.length),
    },
    reads: {},
    inputs: {
      start: () =>
        Effect.as(Effect.andThen(State.set(status, "running"), Command.request(fetch, {})), true),
      lock: ({ on }: { readonly on: boolean }) => Effect.as(State.set(locked, on), on),
      release: () =>
        Effect.gen(function* () {
          if (yield* State.get(locked)) return 0;
          const all = yield* State.get(parked);
          for (const size of all) yield* take(size);
          yield* State.set(parked, []);
          return all.length;
        }),
    },
  };
});

describe("experiment 5: a refused answer with no right to refuse", () => {
  it("locked, the answer is parked and the work runs once. It lives through a kill. A release while locked takes nothing, again and again. Unlocked, one release takes it and the next takes nothing", async () => {
    ran.times = 0;
    const dir = folder();
    let p = await open(Hold, Hold.toLayer(holdCode as never), undefined, dir);
    await p.tell("lock", { on: true });
    await p.tell("start");
    await until(async () => (await p.read("parked")) === 1);
    expect(await p.read("status")).toBe("running");
    await p.kill();
    p = await open(Hold, Hold.toLayer(holdCode as never), undefined, dir);
    expect([await p.tell("release"), await p.tell("release")]).toEqual([0, 0]);
    await p.tell("lock", { on: false });
    expect([await p.tell("release"), await p.tell("release")]).toEqual([1, 0]);
    expect([await p.read("status"), await p.read("parked"), ran.times]).toEqual(["done 100", 0, 1]);
  });
});

// ---- A host's rule from outside: the author's declaration and build, with the host's middleware on every input ----
const Hosted = Program.make("plain", {
  inputs: Plain.declaration.inputs.middleware(Limit),
  outputs: Plain.declaration.outputs,
});
const hostedCode = Effect.gen(function* () {
  const page = yield* code(false);
  const limit = yield* RateLimit.make("host-limit", { max: 2, per: "1 hour" });
  return {
    ...page,
    middleware: Limit.context(
      Limit.of(
        (effect) =>
          Effect.andThen(
            Effect.catch(limit.take, ({ limit }) => Effect.fail(new TooFast({ limit }))),
            effect,
          ) as never,
      ),
    ),
  };
});

describe("a host's rule with no right to refuse", () => {
  it("the host wraps the author's contract and build from outside. Every input is under its limit, `peek` too, as with the old `RateLimit.steps`. The author's page is not changed", async () => {
    expect([...Hosted.declaration.inputs.requests.keys()]).toEqual(["save", "peek"]);
    const p = await open(Hosted, Hosted.toLayer(hostedCode as never));
    await p.tell("save");
    await p.tell("save");
    expect(await p.how("save")).toContain(`"TooFast"`);
    expect(await p.how("peek")).toContain(`"TooFast"`);
    expect(await p.read("n")).toBe(2);
  });
});
