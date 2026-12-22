// What a host that answers a program's calls is told about the body that makes one, and how it refuses that body: `ProcessLedger.acting` and
// `ProcessLedger.deny`. Every law runs real processes on the ledger's registry, and opens it again on the same ledger where a crash counts.
import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Cause, Effect, ErrorReporter, Exit, Fiber, Option, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { Process, Program, State, Tool } from "./index.ts";
import { pick, SEED } from "./laws/support.test-support.ts";
import { InboxLedger, ProcessLedger } from "./ledger.ts";
import { goodNames, nameOf, untilEffect } from "./Process.test-support.ts";
import { on, place, ready } from "./ProcessLedger.recover.test-support.ts";
import { entriesOf } from "./ProcessLedger.test-support.ts";

const depth = { arbitrary: { runs: 8, seed: SEED } };
type Name = typeof Process.Name.Type;
const starter = { sender: "starter" };

/** A host that lets every sender through. It alone knows who started a process, so only it can say whom an init acts for. */
const hosting = (
  ledger: RemoteLedger["Service"],
  admits: (delivery: string) => boolean,
  again: (sender: Program.Metadata) => boolean,
): ProcessLedger.InstallationGuard => ({
  forJob: (owner, parked) => ({
    owner,
    parked,
    begin: () => Effect.succeed(true),
    unsaved: () => Effect.succeed("failed"),
    timer: (origin) =>
      Effect.map(origin, (from) => (from === "init" ? starter : (from ?? { sender: "nobody" }))),
    input: () => Effect.succeed(true),
    retry: (metadata) => Effect.succeed(again(metadata)),
    handoff: ({ id }) => Effect.succeed(admits(id)),
  }),
  claim: (_owner, stream, key, entry, revision) =>
    ledger.append(stream, key, entry, { expectedRevision: revision }),
});

/** Who a body acts for, and which of its equal requests each of these calls is. */
const who = Effect.fnUntraced(function* (...asked: readonly string[]) {
  const found = yield* ProcessLedger.acting;
  if (!found) return undefined;
  const { call, ...acting } = found;
  return { ...acting, calls: asked.map(call) };
});
type Who = Effect.Success<ReturnType<typeof who>>;

const said = Schema.decodeUnknownOption(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        _tag: Schema.optionalKey(Schema.String),
        id: Schema.optionalKey(Schema.String),
      }),
    }),
  }),
);
/** One ledger, whose registry opens and closes on it as a host does that starts and stops. */
const world = Effect.fnUntraced(function* <const P extends readonly Program.Any[]>(
  programs: P,
  guarded = true,
  admits: (delivery: string) => boolean = () => true,
  again: (sender: Program.Metadata) => boolean = () => true,
) {
  const ledger = yield* RemoteLedger;
  const outer = yield* Effect.scope;
  const open = Effect.gen(function* () {
    const scope = yield* Scope.fork(outer);
    const p = yield* ProcessLedger.recover({
      place,
      programs,
      ...(guarded && { guard: hosting(ledger, admits, again) }),
    }).pipe(Scope.provide(scope));
    return { p, close: Scope.close(scope, Exit.void) };
  });
  const tell = (name: Name, id: string, body: Schema.Json) =>
    ledger.append(InboxLedger.streamOf(name), EntryId.make(id), {
      type: "message",
      body,
      metadata: { sender: id },
    });
  /** The messages a process saved in its journal. */
  const journal = (name: Name, id: string) =>
    Effect.map(entriesOf(ledger, "journal/" + name + "#" + id), (rows) =>
      rows.flatMap((row) => Option.toArray(said(row.body)).map(({ record }) => record.msg)),
    );
  return { open, tell, journal };
});

/** Run a law on a ledger in memory. */
const run = <A, E, R>(law: Effect.Effect<A, E, R>) =>
  Effect.flatMap(RemoteLedger, (ledger) => on(ledger, law)).pipe(Effect.provide(Memory.layer()));
/** Everything that can still happen by itself has. */
const settle = Effect.repeat(Effect.yieldNow, { times: 200 });

// ---- acting

// PA1. Plants: say that a step is an init; leave out the sender; or number every request 1, or from another start.
it.effect.prop(
  "PA1 property: a step acts for the sender of its own delivery, as its own process, and its equal requests are 1, 2, 3 and so on, each kind on its own",
  { drawn: goodNames, guarded: pick([true, true, false]) },
  ({ drawn, guarded }) =>
    run(
      Effect.gen(function* () {
        const seen: Who[] = [];
        const desk = Program.make("desk").pipe(
          Program.inputs(Schema.Int, function* () {
            seen.push(yield* who("a", "a", "b", "a", "b"));
          }),
        );
        const { open, tell } = yield* world([desk], guarded);
        const { p } = yield* open;
        const name = nameOf(drawn);
        const { id } = ready(yield* p.startChild({ name, program: desk }, { id: "desk" }));
        yield* tell(name, "one", 1);
        yield* tell(name, "two", 2);
        yield* untilEffect(
          Effect.sync(() => seen.length),
          (n) => n === 2,
          "both steps ran",
        );
        const calls = ["1", "2", "1", "3", "2"];
        expect(seen).toEqual(
          ["one", "two"].map((sender) => ({
            job: { name, id },
            delivery: sender,
            init: false,
            metadata: { sender },
            calls,
          })),
        );
      }),
    ),
  depth,
);

// PA2. Plants: give an init no authority; give one authority with no host to say whose it is; or take any body without a sender for an init.
it.effect.prop(
  "PA2 property: an init acts for the sender whose message started it, whom only its host knows, and nobody acts in an output, outside a body, or with no host",
  { drawn: goodNames, guarded: pick([true, false]) },
  ({ drawn, guarded }) =>
    run(
      Effect.gen(function* () {
        const seen: Who[] = [];
        const shown: Who[] = [];
        const desk = Program.make("desk").pipe(
          Program.init(function* () {
            seen.push(yield* who("a", "b", "a"));
          }),
          Program.inputs(Schema.Int, () => Effect.void),
          Program.outputs(Schema.Int, function* () {
            return shown.push(yield* who("a"));
          }),
        );
        const { open, tell } = yield* world([desk], guarded);
        const { p } = yield* open;
        const name = nameOf(drawn);
        const { id } = ready(yield* p.startChild({ name, program: desk }, { id: "desk" }));
        expect(seen).toEqual([
          guarded
            ? {
                job: { name, id },
                delivery: "init",
                init: true,
                metadata: starter,
                calls: ["1", "1", "2"],
              }
            : undefined,
        ]);
        yield* tell(name, "one", 1);
        yield* untilEffect(
          Effect.sync(() => shown.length),
          (n) => n > 0,
          "it shows its output",
        );
        expect(new Set(shown), "in an output").toEqual(new Set([undefined]));
        expect(yield* who("a"), "outside a body").toBeUndefined();
      }),
    ),
  depth,
);

// PA3. Plants: number a tool's requests in place of its key; drop the key in a retry; keep the count across runs; or let a started process keep it.
it.effect.prop(
  "PA3 property: a request made inside a tool is known by that use's key, in a deferred tool's retry too, a body that runs again counts from 1 again, and a process that a tool starts counts its own",
  { drawn: goodNames },
  ({ drawn }) =>
    run(
      Effect.gen(function* () {
        const seen: Array<readonly [string, Who, string?]> = [];
        let dies = true;
        const quick = Tool.make("quick", {
          parameters: Schema.Int,
          success: Schema.Int,
          execute: (n, key) =>
            Effect.gen(function* () {
              seen.push(["quick", yield* who("a", "a"), key]);
              return n;
            }),
        });
        const later = Tool.deferred("later", {
          parameters: Schema.Int,
          success: Schema.Int,
          execute: (_n, key) =>
            Effect.gen(function* () {
              seen.push(["later", yield* who("a", "a"), key]);
            }),
        });
        const kid = Program.make("kid").pipe(
          Program.init(function* () {
            seen.push(["kid", yield* who("a", "a")]);
          }),
          Program.inputs(Schema.Int, () => Effect.void),
        );
        const kidName = nameOf(drawn + "/kid");
        const desk = Program.make("desk").pipe(
          Program.inputs(Schema.Union([Schema.Int, later.answer]), function* (input) {
            if (typeof input !== "number") return;
            seen.push(["before", yield* who("a", "a")]);
            yield* quick(input);
            yield* quick(input);
            yield* Process.startChild({ name: kidName, program: kid });
            yield* later(input);
            seen.push(["after", yield* who("a")]);
            if (!dies) return;
            dies = false;
            return yield* Effect.die(new Error("cut"));
          }),
        );
        const { open, tell } = yield* world([desk, kid]);
        const name = nameOf(drawn);
        const first = yield* open;
        const { id } = ready(
          yield* first.p
            .startChild({ name, program: desk }, { id: "desk" })
            .pipe(Effect.provideService(Process, first.p)),
        );
        yield* tell(name, "one", 1);
        yield* untilEffect(
          Effect.sync(() => dies),
          (d) => !d,
          "the step died",
        );
        yield* settle;
        yield* first.close;
        const cut = seen.length;
        const second = yield* open;
        yield* untilEffect(
          Effect.sync(() => seen.slice(cut).some(([at]) => at === "after")),
          (done) => done,
          "the step ran again",
        );
        yield* settle;
        yield* second.close;
        const again = seen.length;
        yield* open;
        yield* untilEffect(
          Effect.sync(() => seen.length),
          (n) => n > again,
          "handed off again",
        );

        const acts = {
          job: { name, id },
          delivery: "one",
          init: false,
          metadata: { sender: "one" },
        };
        const plain = (at: string, ...calls: string[]) => [at, { ...acts, calls }];
        const inTool = (at: string, n: number) => {
          const key = "tool-" + n + ":one";
          return [at, { ...acts, calls: [key, key] }, key];
        };
        // A quick tool's answer and a hand-off that returned are kept, so a body that runs again asks only for itself. The hand-off has no later
        // answer yet, so it goes out again when the step is over, in every life.
        expect(seen.slice(0, cut).filter(([at]) => at !== "kid")).toEqual([
          plain("before", "1", "2"),
          inTool("quick", 1),
          inTool("quick", 2),
          inTool("later", 4),
          plain("after", "3"),
        ]);
        expect(seen.slice(cut, again)).toEqual([
          plain("before", "1", "2"),
          plain("after", "3"),
          inTool("later", 4),
        ]);
        expect(seen.slice(again), "a retry in a later life").toEqual([inTool("later", 4)]);
        const kids = seen.filter(([at]) => at === "kid");
        expect(kids).toHaveLength(1);
        expect(kids[0]![1]).toMatchObject({
          job: { name: kidName },
          init: true,
          calls: ["1", "2"],
        });
      }),
    ),
  depth,
);

// ---- deny

/** An error that the refusal itself fits, so only the refusal's own rule can keep it from being a tool's answer. */
const Tagged = Schema.Struct({ _tag: Schema.String });

// PD1. Plants: let the refusal be the tool's own answer; swallow it in a deferred tool; or let it end the process.
it.effect.prop(
  "PD1 property: a refusal from a plain call, a quick tool or a deferred tool's first run drops that one input, on whose record no answer is kept, and the process takes the next one, also after its host opens again",
  { drawn: goodNames, way: pick(["plain", "quick", "later"]) },
  ({ drawn, way }) =>
    run(
      Effect.gen(function* () {
        const asked: number[] = [];
        const done: number[] = [];
        const call = (n: number) =>
          Effect.gen(function* () {
            asked.push(n);
            if (n === 1) return yield* ProcessLedger.deny;
            return n;
          });
        const quick = Tool.make("quick", {
          parameters: Schema.Int,
          success: Schema.Int,
          error: Tagged,
          execute: call,
        });
        const later = Tool.deferred("later", {
          parameters: Schema.Int,
          success: Schema.Int,
          error: Tagged,
          execute: (n) => Effect.asVoid(call(n)),
        });
        const desk = Program.make("desk").pipe(
          Program.inputs(Schema.Union([Schema.Int, later.answer]), function* (n) {
            if (typeof n !== "number") return;
            yield* way === "plain" ? call(n) : way === "quick" ? quick(n) : later(n);
            done.push(n);
          }),
        );
        const { open, tell, journal } = yield* world([desk]);
        const name = nameOf(drawn);
        const first = yield* open;
        const { id } = ready(yield* first.p.startChild({ name, program: desk }, { id: "desk" }));
        yield* tell(name, "one", 1);
        yield* tell(name, "two", 2);
        yield* untilEffect(
          Effect.sync(() => done.length),
          (n) => n === 1,
          "the next input is taken",
        );
        yield* settle;
        expect({ asked, done }).toEqual({ asked: [1, 2], done: [2] });
        const kept = (yield* journal(name, id)).filter(({ _tag }) =>
          ["answered", "returned"].includes(_tag ?? ""),
        );
        expect(kept.map((answer) => answer.id)).toEqual(way === "plain" ? [] : ["two"]);
        yield* first.close;
        asked.length = 0;
        yield* open;
        yield* tell(name, "three", 3);
        yield* untilEffect(
          Effect.sync(() => done.length),
          (n) => n === 2,
          "and after an opening",
        );
        yield* settle;
        expect(done).toEqual([2, 3]);
        expect(asked.filter((n) => n === 1)).toEqual([]);
      }),
    ),
  depth,
);

// PD2. Plant: let a refusal in a retry end the process, as any other failure there does.
it.effect.prop(
  "PD2 property: a refusal when a hand-off is sent again, after its step is over, refuses that request alone: it is no answer, the others go out, and the process takes its next input",
  { drawn: goodNames, refused: pick([1, 2]) },
  ({ drawn, refused }) =>
    run(
      Effect.gen(function* () {
        let life = 1;
        const asked: Array<readonly [number, number]> = [];
        const heard: unknown[] = [];
        const later = Tool.deferred("later", {
          parameters: Schema.Int,
          success: Schema.Int,
          error: Tagged,
          execute: (n) =>
            Effect.gen(function* () {
              asked.push([life, n]);
              if (life === 2 && n === refused) return yield* ProcessLedger.deny;
            }),
        });
        const desk = Program.make("desk").pipe(
          Program.inputs(Schema.Union([Schema.Int, later.answer]), function* (n) {
            heard.push(n);
            if (n !== 1) return;
            yield* later(1);
            yield* later(2);
          }),
        );
        const { open, tell } = yield* world([desk]);
        const name = nameOf(drawn);
        const first = yield* open;
        ready(yield* first.p.startChild({ name, program: desk }, { id: "desk" }));
        yield* tell(name, "one", 1);
        yield* untilEffect(
          Effect.sync(() => asked.length),
          (n) => n === 2,
          "both went out",
        );
        yield* settle;
        yield* first.close;
        life = 2;
        yield* open;
        yield* tell(name, "two", 7);
        yield* untilEffect(
          Effect.sync(() => heard.includes(7)),
          (is) => is,
          "the next input",
        );
        yield* settle;
        expect(asked).toEqual([
          [1, 1],
          [1, 2],
          [2, 1],
          [2, 2],
        ]);
        expect(heard).toEqual([1, 7]);
      }),
    ),
  depth,
);

/** What a program may write around work that its host then refuses. */
const wraps = {
  "a catch": (one: Asking) => Effect.catch(one, () => Effect.succeed(-1)),
  "a catch of every cause": (one: Asking) => Effect.catchCause(one, () => Effect.succeed(-1)),
  "its exit": (one: Asking) => Effect.as(Effect.exit(one), -1),
  "a retry": (one: Asking) => Effect.retry(one, { times: 3 }),
  retryWhile: (one: Asking) =>
    Program.retryWhile(
      () => one,
      (n): n is never => n < 0,
    ),
  "a child": (one: Asking) =>
    Effect.gen(function* () {
      yield* Effect.forkChild(one, { startImmediately: true });
      yield* Effect.yieldNow;
      return -1;
    }),
  "a detached child": (one: Asking) =>
    Effect.gen(function* () {
      yield* Effect.exit(Fiber.join(yield* Effect.forkDetach(one)));
      return -1;
    }),
  "a race": (one: Asking) =>
    Effect.raceFirst(
      Effect.catchCause(one, () => Effect.never),
      Effect.as(settle, -1),
    ),
  "no interrupts": (one: Asking) =>
    Effect.uninterruptible(Effect.catchCause(one, () => Effect.succeed(-1))),
  // Below, a fiber that cannot be interrupted waits for another one that asks.
  "two at once, no interrupts": (one: Asking) =>
    Effect.uninterruptible(Effect.as(Effect.all([one, Effect.void], { concurrency: 2 }), -1)),
  "an acquire of two at once": (one: Asking) =>
    Effect.scoped(
      Effect.acquireRelease(Effect.all([one, Effect.void], { concurrency: 2 }), () => Effect.void),
    ).pipe(Effect.as(-1)),
  "a joined child, no interrupts": (one: Asking) =>
    Effect.uninterruptible(Effect.flatMap(Effect.forkChild(one), Fiber.join)),
  "a time limit, no interrupts": (one: Asking) =>
    Effect.uninterruptible(Effect.as(Effect.timeoutOption(one, "1 minute"), -1)),
  "a child of a child, no interrupts": (one: Asking) =>
    Effect.uninterruptible(
      Effect.flatMap(
        Effect.forkChild(Effect.flatMap(Effect.forkChild(one), Fiber.join), {
          uninterruptible: true,
        }),
        Fiber.join,
      ),
    ),
  "a detached child, no interrupts": (one: Asking) =>
    Effect.uninterruptible(
      Effect.as(
        Effect.flatMap(Effect.forkDetach(one), (fiber) => Fiber.await(fiber)),
        -1,
      ),
    ),
  "a child that cannot be interrupted either": (one: Asking) =>
    Effect.uninterruptible(
      Effect.as(
        Effect.flatMap(
          Effect.forkChild(
            Effect.catchCause(one, () => Effect.succeed(-1)),
            { uninterruptible: true },
          ),
          Fiber.join,
        ),
        -1,
      ),
    ),
  "a finalizer": (one: Asking) => Effect.as(Effect.ensuring(Effect.void, one), -1),
  "a finalizer of two at once": (one: Asking) =>
    Effect.as(Effect.ensuring(Effect.void, Effect.all([one, Effect.void], { concurrency: 2 })), -1),
} as const;
/** A refusal has no error type, so this is all that a program knows of its request. */
type Asking = Effect.Effect<number>;
const everyWrap = Object.keys(wraps) as ReadonlyArray<keyof typeof wraps>;

/** A program whose inputs ask a host that refuses the number 1, in one way and with one thing around the request, inside a tool or outside. */
const refusing = (
  way: "plain" | "quick" | "later",
  around: Partial<Record<"inside" | "outside", keyof typeof wraps>>,
  call: (n: number) => Effect.Effect<number>,
) => {
  const wrap = (at: "inside" | "outside", one: Asking) => {
    const found = around[at];
    return found ? wraps[found](one) : one;
  };
  const log: string[] = [];
  const written = State.make("written", { schema: Schema.Int, defaultValue: () => 0 });
  const inside = (n: number) => wrap("inside", call(n));
  const quick = Tool.make("quick", {
    parameters: Schema.Int,
    success: Schema.Int,
    execute: inside,
  });
  const later = Tool.deferred("later", {
    parameters: Schema.Int,
    success: Schema.Int,
    execute: (n) => Effect.asVoid(inside(n)),
  });
  // The program below lists the tool.
  const hand = (n: number) => Effect.as(later(n), n) as Asking;
  const desk = Program.make("desk").pipe(
    Program.inputs(Schema.Union([Schema.Int, later.answer]), function* (n) {
      if (typeof n !== "number") return;
      log.push("starts " + n + " with " + (yield* written));
      yield* written.set(n);
      yield* wrap("outside", way === "plain" ? call(n) : way === "quick" ? quick(n) : hand(n)).pipe(
        // Closing takes a while. The next input must not start before it is over.
        Effect.ensuring(
          Effect.andThen(
            settle,
            Effect.sync(() => log.push("closed " + n)),
          ),
        ),
      );
      log.push("done " + n);
    }),
  );
  return { desk, log };
};
type Around = Parameters<typeof refusing>[1];
const tools = ["quick", "later"] as const;
const outside: ReadonlyArray<readonly ["quick" | "later", Around]> = tools.flatMap((way) =>
  everyWrap.map((wrap) => [way, { outside: wrap }] as const),
);
const cases: ReadonlyArray<readonly ["plain" | "quick" | "later", Around]> = [
  ...everyWrap.map((wrap) => ["plain", { outside: wrap }] as const),
  ...outside,
  ...tools.flatMap((way) => [
    ...everyWrap.map((wrap) => [way, { inside: wrap }] as const),
    // Nothing can interrupt this tool, and it answers after the refusal.
    [way, { inside: "a catch of every cause", outside: "no interrupts" }] as const,
  ]),
];

// PD3. Plants: make the refusal an ordinary failure again; or interrupt only the step, not the fiber that asked.
it.effect.each(cases)(
  "PD3: whatever a program writes around a refused request, the request is made once, the step is refused and keeps nothing, it has closed before the next input starts, that one is taken, and the host can close: %s %o",
  ([way, around]) =>
    run(
      Effect.gen(function* () {
        const asked: number[] = [];
        const { desk, log } = refusing(way, around, (n) =>
          Effect.suspend(() => {
            asked.push(n);
            return n === 1 ? ProcessLedger.deny : Effect.succeed(n);
          }),
        );
        const { open, tell, journal } = yield* world([desk]);
        const { p, close } = yield* open;
        const name = nameOf("desk");
        const { id } = ready(yield* p.startChild({ name, program: desk }, { id: "desk" }));
        yield* tell(name, "one", 1);
        yield* tell(name, "two", 2);
        yield* untilEffect(
          Effect.sync(() => log.length),
          (n) => n >= 5,
          "the next input is taken",
        );
        yield* settle;
        expect({ asked, log }).toEqual({
          asked: [1, 2],
          log: ["starts 1 with 0", "closed 1", "starts 2 with 0", "closed 2", "done 2"],
        });
        const closed = yield* Effect.forkChild(close);
        yield* untilEffect(
          Effect.sync(() => closed.pollUnsafe() !== undefined),
          (is) => is,
          "the host closes",
        );
        const ends = (yield* journal(name, id)).filter(
          (row) => row.id === "one" && ["answered", "returned", "step_ok"].includes(row._tag ?? ""),
        );
        expect(ends).toEqual([]);
      }),
    ),
);

// PD4. Plant: let the program go on once its host refused one of its tools.
it.effect.each(outside)(
  "PD4: a tool that its host refuses before it runs refuses the step too, whatever is around it, also when the host would let the next one run: %s %o",
  ([way, around]) =>
    run(
      Effect.gen(function* () {
        const asked: number[] = [];
        const { desk, log } = refusing(way, around, (n) =>
          Effect.sync(() => {
            asked.push(n);
            return n;
          }),
        );
        let refuses = true;
        const { open, tell, journal } = yield* world([desk], true, (id) => {
          const admits = id !== "one" || !refuses;
          if (!admits) refuses = false;
          return admits;
        });
        const { p } = yield* open;
        const name = nameOf("desk");
        const { id } = ready(yield* p.startChild({ name, program: desk }, { id: "desk" }));
        yield* tell(name, "one", 1);
        yield* tell(name, "two", 2);
        yield* untilEffect(
          Effect.sync(() => log.includes("done 2")),
          (is) => is,
          "the next input is taken",
        );
        yield* settle;
        expect({ asked, second: log.find((line) => line.startsWith("starts 2")) }).toEqual({
          asked: [2],
          second: "starts 2 with 0",
        });
        const ends = (yield* journal(name, id)).filter(
          (row) => row.id === "one" && ["answered", "returned", "step_ok"].includes(row._tag ?? ""),
        );
        expect(ends).toEqual([]);
      }),
    ),
);

// PD5. Plant: make the refusal an ordinary failure again.
it.effect.each(everyWrap)(
  "PD5: a hand-off refused when it is sent again asks once, whatever is around the request, and refuses no later step: %s",
  (wrap) =>
    run(
      Effect.gen(function* () {
        const asked: string[] = [];
        let life = "first";
        const { desk, log } = refusing("later", { inside: wrap }, (n) =>
          Effect.suspend(() => {
            asked.push(life + " " + n);
            return life === "second" && n === 1 ? ProcessLedger.deny : Effect.succeed(n);
          }),
        );
        const { open, tell } = yield* world([desk]);
        const name = nameOf("desk");
        const first = yield* open;
        ready(yield* first.p.startChild({ name, program: desk }, { id: "desk" }));
        yield* tell(name, "one", 1);
        yield* untilEffect(
          Effect.sync(() => log.includes("done 1")),
          (is) => is,
          "it is handed off",
        );
        yield* settle;
        yield* first.close;
        life = "second";
        yield* open;
        yield* tell(name, "two", 2);
        yield* untilEffect(
          Effect.sync(() => log.includes("done 2")),
          (is) => is,
          "the next input is taken",
        );
        yield* settle;
        expect(asked).toEqual(["first 1", "second 1", "second 2"]);
      }),
    ),
);

// PD7. Plants: check nothing before the next try; or refuse every next try.
it.effect.each(
  (["plain", "quick", "later"] as const).flatMap((way) =>
    (["may", "may not", "no host"] as const).map((sender) => [way, sender] as const),
  ),
)(
  "PD7: a request that is still pending is tried again only while its sender may make it, and else the step is refused and the next input taken: %s, %s",
  ([way, sender]) =>
    run(
      Effect.gen(function* () {
        const asked: number[] = [];
        const { desk, log } = refusing(way, {}, (n) =>
          Program.retryWhile(
            () => Effect.sync(() => (asked.push(n) === 1 ? -1 : n)),
            (answer): answer is never => answer < 0,
          ),
        );
        const senders: unknown[] = [];
        const { open, tell } = yield* world([desk], sender !== "no host", undefined, (from) => {
          senders.push(from);
          return sender === "may";
        });
        const { p } = yield* open;
        const name = nameOf("desk");
        ready(yield* p.startChild({ name, program: desk }, { id: "desk" }));
        yield* tell(name, "one", 1);
        yield* tell(name, "two", 2);
        yield* settle;
        expect(asked).toEqual([1]);
        yield* TestClock.adjust("1 second");
        yield* untilEffect(
          Effect.sync(() => log.includes("done 2")),
          (is) => is,
          "the next input is taken",
        );
        const refused = sender === "may not";
        expect({ asked, senders, done: log.includes("done 1") }).toEqual({
          asked: refused ? [1, 2] : [1, 1, 2],
          senders: sender === "no host" ? [] : [{ sender: "one" }],
          done: !refused,
        });
      }),
    ),
);

it.effect("PD6 pinned: a host is told of a refused step by the tag HandoffDenied", () =>
  Effect.gen(function* () {
    const told: unknown[] = [];
    const { desk, log } = refusing("plain", {}, (n) =>
      n === 1 ? ProcessLedger.deny : Effect.succeed(n),
    );
    yield* run(
      Effect.gen(function* () {
        const { open, tell } = yield* world([desk]);
        const { p } = yield* open;
        const name = nameOf("desk");
        ready(yield* p.startChild({ name, program: desk }, { id: "desk" }));
        yield* tell(name, "one", 1);
        yield* tell(name, "two", 2);
        yield* untilEffect(
          Effect.sync(() => log.includes("done 2")),
          (is) => is,
          "the next input is taken",
        );
      }),
    ).pipe(
      Effect.provide(
        ErrorReporter.layer([
          ErrorReporter.make(({ cause }) => {
            told.push(Cause.squash(cause));
          }),
        ]),
      ),
    );
    expect(told).toMatchObject([{ _tag: "HandoffDenied" }]);
  }),
);
