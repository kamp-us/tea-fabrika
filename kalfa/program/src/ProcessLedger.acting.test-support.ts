// A host that answers a program's calls, for the laws of `acting`, `deny` and `endFlow`: one ledger whose registry opens and closes on it, and
// what a program may write around a request.
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Effect, Exit, Fiber, Option, Schema, Scope } from "effect";

import { Process, Program, State, Tool } from "./index.ts";
import type { Guard } from "./internal/guard.ts";
import { SEED } from "./laws/support.test-support.ts";
import { InboxLedger, ProcessLedger } from "./ledger.ts";
import { on, place } from "./ProcessLedger.recover.test-support.ts";
import { entriesOf } from "./ProcessLedger.test-support.ts";

export const depth = { arbitrary: { runs: 8, seed: SEED } };
export type Name = typeof Process.Name.Type;
export const starter = { sender: "starter" };

type Finish = Parameters<NonNullable<ProcessLedger.InstallationGuard["consume"]>>[0];
const isStarting = Schema.is(ProcessLedger.Starting);

/** A host that lets every sender through. It alone knows who started a process, so only it can say whom an init acts for. */
const hosting = (
  ledger: RemoteLedger["Service"],
  admits: (delivery: string) => boolean,
  again: (sender: Program.Metadata) => boolean,
  consumed: (finish: Finish) => void,
  unsaved: Guard["unsaved"],
): ProcessLedger.InstallationGuard => ({
  consume: (finish) =>
    Effect.andThen(
      Effect.sync(() => consumed(finish)),
      Effect.never,
    ),
  forJob: (owner, parked) => ({
    owner,
    parked,
    begin: () => Effect.succeed(true),
    unsaved,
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
export const who = Effect.fnUntraced(function* (...asked: readonly string[]) {
  const found = yield* ProcessLedger.acting;
  if (!found) return undefined;
  const { call, ...acting } = found;
  return { ...acting, calls: asked.map(call) };
});
export type Who = Effect.Success<ReturnType<typeof who>>;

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
export const world = Effect.fnUntraced(function* <const P extends readonly Program.Any[]>(
  programs: P,
  guarded = true,
  admits: (delivery: string) => boolean = () => true,
  again: (sender: Program.Metadata) => boolean = () => true,
  versions: ReadonlyMap<Program.Any, string> = new Map(),
  unsaved: Guard["unsaved"] = () => Effect.succeed("failed"),
) {
  const ledger = yield* RemoteLedger;
  let finish: Finish | undefined;
  const outer = yield* Effect.scope;
  const open = Effect.gen(function* () {
    const scope = yield* Scope.fork(outer);
    const p = yield* ProcessLedger.recover({
      place,
      programs,
      versions,
      ...(guarded && {
        guard: hosting(ledger, admits, again, (found) => (finish = found), unsaved),
      }),
    }).pipe(Scope.provide(scope));
    return { p, close: Effect.asVoid(Scope.close(scope, Exit.void)) };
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
  const facts = (name: Name) => entriesOf(ledger, ProcessLedger.streamOf(name));
  /** Save a person's stop or kill of this process, as the host does. `carry` hands it to the registry, which hears of it only then. */
  const decide = Effect.fnUntraced(function* (name: Name) {
    const start = (yield* facts(name)).map((row) => row.body).findLast(isStarting)!;
    const { process, id } = start;
    yield* ledger.append(ProcessLedger.streamOf(name), EntryId.make("stopping:" + id), {
      type: "stopping",
      body: { _tag: "stopping", process, id, operation: "asked" },
    });
    return { carry: (action: "stop" | "kill") => finish!(start, "asked", action) };
  });
  return { ledger, open, tell, journal, facts, decide };
});

/** Run a law on a ledger in memory. */
export const run = <A, E, R>(
  law: Effect.Effect<A, E, R>,
  around: (ledger: RemoteLedger["Service"]) => RemoteLedger["Service"] = (ledger) => ledger,
) =>
  Effect.flatMap(RemoteLedger, (ledger) => on(around(ledger), law)).pipe(
    Effect.provide(Memory.layer()),
  );
/** Everything that can still happen by itself has. */
export const settle = Effect.repeat(Effect.yieldNow, { times: 200 });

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
export const everyWrap = Object.keys(wraps) as ReadonlyArray<keyof typeof wraps>;

/** A program whose inputs ask a host that refuses the number 1, in one way and with one thing around the request, inside a tool or outside. */
export const refusing = (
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
