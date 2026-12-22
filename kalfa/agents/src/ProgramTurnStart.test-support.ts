import { type Entry, Ledger, Revision, type StorageFailed } from "@kalfa/ledger";
import { Context, Deferred, Effect, Exit, Layer, Queue, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Agents } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { layer, peer, type Wire } from "./Peer.test-support.ts";
import type { inputs } from "./Program.test-support.ts";
import { all, fixture, pause, reach, settle } from "./ProgramTurn.test-support.ts";

type Draw = { [K in keyof typeof inputs]: (typeof inputs)[K]["Type"] };
type Fixture = Effect.Success<ReturnType<typeof fixture>>;
type Changes = NonNullable<Parameters<Fixture["connect"]>[1]>;

/** One place a worker can stop: around a saved row, or around a message. */
export type Point =
  | `${"before" | "after"} ${"life" | "ready" | "dispatch" | "ended" | "cancel" | "spending"}`
  | "no worker"
  | "ask on its way"
  | "answer on its way"
  | "report on its way"
  | "report saved"
  | "step told"
  | "opening";

class Cut extends Error {
  readonly by: object;
  constructor(by: object) {
    super();
    this.by = by;
  }
}

/** Holds one worker once it reaches its point: every later call, or only the one at the point. */
const valve = (at: Point | undefined, only: boolean) => {
  let held: Deferred.Deferred<void> | undefined;
  let hit = false;
  const wait = Effect.suspend(() => (held ? Deferred.await(held) : Effect.void));
  const pass = only ? Effect.void : wait;
  const hold = Effect.sync(() => {
    held ??= Deferred.makeUnsafe<void>();
  });
  const here = (point: Point) =>
    Effect.suspend(() => {
      if (hit || point !== at) return pass;
      hit = true;
      return Effect.andThen(hold, wait);
    });
  return {
    pass,
    hold,
    here,
    at,
    done: () => hit,
    letGo: Effect.suspend(() => {
      const open = held;
      held = undefined;
      return open ? Deferred.succeed(open, undefined) : Effect.void;
    }),
  };
};

const behind = (book: Ledger["Service"], v: ReturnType<typeof valve>) =>
  Ledger.of({
    ...book,
    append: (name, id, row, options) =>
      Effect.gen(function* () {
        if (v.at === "before " + row.type) yield* v.here(v.at as Point);
        yield* v.pass;
        const placed = yield* book.append(name, id, row, options);
        if (v.at === "after " + row.type) yield* v.here(v.at as Point);
        yield* v.pass;
        return placed;
      }),
    read: (...args) => Stream.unwrap(Effect.as(v.pass, book.read(...args))),
    wait: (...args) => Effect.andThen(v.pass, book.wait(...args)).pipe(Effect.tap(() => v.pass)),
    follow: (...args) =>
      Stream.unwrap(Effect.as(v.pass, book.follow(...args))).pipe(Stream.tap(() => v.pass)),
    transaction: (step) => {
      const kinds = new Set<string>();
      const run = Effect.andThen(
        v.pass,
        Effect.suspend(() =>
          book.transaction((tx) => {
            kinds.clear();
            return step({
              ...tx,
              append: (name, id, row) => {
                if (v.at === "before " + row.type && !v.done()) throw new Cut(v);
                kinds.add(row.type);
                return tx.append(name, id, row);
              },
            });
          }),
        ),
      );
      return run.pipe(
        Effect.catchDefect((defect) =>
          defect instanceof Cut && defect.by === v
            ? Effect.andThen(v.here(v.at as Point), run)
            : Effect.die(defect),
        ),
        Effect.tap(() =>
          v.at?.startsWith("after ") && kinds.has(v.at.slice("after ".length))
            ? v.here(v.at)
            : v.pass,
        ),
      );
    },
  });

/** One agent process, one stand-in harness, and any number of worker lives over one private book.
 * The harness counts work it still does. A crash closes its connection and leaves that work running
 * until the test ends it. */
export const world = Effect.fnUntraced(function* (draw: Draw) {
  const prompts: { wire: Wire; text: string }[] = [];
  const prompted = yield* Queue.unbounded<Wire>();
  const load = { running: 0, overlap: false, stuckEarly: false };
  let connection: Wire | undefined;
  let crashed = false;
  const p = peer(draw.n, [
    (wire) =>
      wire.respond({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { resume: {} } },
      }),
    (wire) => {
      connection = wire;
      wire.respond({ sessionId: p.remote });
    },
    ...Array.from({ length: 12 }, () => (wire: Wire) => {
      const text: string = Object(p.calls.at(-1)?.params).prompt[0].text;
      if (load.running > 0) load.overlap = true;
      load.running++;
      prompts.push({ wire, text });
      Queue.offerUnsafe(prompted, wire);
    }),
  ]);
  const f = yield* fixture(draw, p);
  // Every worker here is one the law starts.
  yield* Scope.close(f.born, Exit.void);
  f.paid.parts.after = (report) =>
    Effect.sync(() => {
      if (report._tag === "stuck" && load.running > 0) load.stuckEarly = true;
    });
  /** Start one more worker over the same book. */
  const life = Effect.fnUntraced(function* (
    options: {
      at?: Point;
      only?: boolean;
      exited?: () => boolean;
      changes?: Changes;
      book?: Ledger["Service"];
      /** A second point, for the prompt alone. Nothing else of the worker waits there. */
      prompt?: Point;
    } = {},
  ) {
    const v = valve(options.at, options.only ?? false);
    const start = valve(options.prompt, true);
    const here = (point: Point) => Effect.andThen(v.here(point), start.here(point));
    const connections = yield* Scope.make();
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        yield* v.letGo;
        yield* start.letGo;
        yield* Scope.close(connections, Exit.void);
        yield* Scope.close(scope, Exit.void);
      }),
    );
    const agents = Context.get(
      yield* Layer.build(layer({ first: p.row })).pipe(Scope.provide(connections)),
      Agents,
    );
    const { exited } = options;
    const counts = { exited: 0, sent: 0 };
    const host = yield* f
      .connect(
        behind(behind(options.book ?? f.local, start), v),
        {
          authorize: (origin, action, as) =>
            Effect.andThen(
              as === "starting" && action === "accept" ? here("no worker") : Effect.void,
              f.callbacks.authorize(origin, action, as),
            ),
          project: {
            admit: (ask) =>
              Effect.gen(function* () {
                yield* here("ask on its way");
                const decision = yield* f.paid.host.admit(ask);
                yield* here("answer on its way");
                return decision;
              }),
            changed: f.paid.host.changed,
            record: (report) =>
              Effect.gen(function* () {
                yield* here("report on its way");
                yield* f.paid.host.record(report);
                yield* here("report saved");
              }),
          },
          transport: (server) => Effect.andThen(here("opening"), f.callbacks.transport(server)),
          send: (receipt, message) =>
            Effect.gen(function* () {
              yield* v.pass;
              const sent = yield* f.callbacks.send(receipt, message);
              if (sent) counts.sent++;
              yield* here("step told");
              return sent;
            }),
          ...(exited
            ? {
                exited: () =>
                  Effect.sync(() => {
                    counts.exited++;
                    return exited();
                  }),
              }
            : {}),
          ...options.changes,
        },
        agents,
      )
      .pipe(Scope.provide(scope));
    f.route.to = host.provider;
    if (crashed) Deferred.doneUnsafe(f.route.moved, Effect.void);
    return {
      ...v,
      host,
      agents,
      counts,
      reached: reach(options.at ?? "no point", v.done),
      start: { ...start, reached: reach(options.prompt ?? "no point", start.done) },
      /** Nothing of this worker runs again. Its harness loses the connection and may work on. */
      crash: Effect.gen(function* () {
        crashed = true;
        yield* v.hold;
        yield* Scope.close(connections, Exit.void);
        yield* Effect.forkDetach(Scope.close(scope, Exit.void));
      }),
      /** Program sends its unfinished steps to a new worker again. */
      again: Effect.gen(function* () {
        const unfinished = new Map(
          f.calls.flatMap((call) => (call._tag === "prompt" ? [[call.reference, call]] : [])),
        );
        for (const call of unfinished.values()) yield* host.provider.call(call);
      }),
    };
  });
  /** Let the harness answer one prompt. */
  const answer = (wire: Wire, result: Parameters<Wire["respond"]>[0] = normal) =>
    Effect.sync(() => {
      load.running--;
      if (result === "reject") wire.reject(-32603);
      else wire.respond(result);
    });
  const spend = (wire: Wire, amount: number | null, currency = "USD") =>
    wire.notify({
      sessionUpdate: "usage_update",
      used: draw.n,
      size: draw.n + 1,
      ...(amount === null ? {} : { cost: { amount, currency } }),
    });
  const next = Effect.gen(function* () {
    yield* reach("a prompt on the wire", () => Queue.sizeUnsafe(prompted) > 0);
    return yield* Queue.take(prompted);
  });
  const queued = () => Queue.sizeUnsafe(prompted);
  /** Every answer the step took, in its own words. */
  const told = (reference: string) =>
    f.heard.flatMap((result) => {
      const value = result._tag === "success" ? result.value : result.error;
      if (value.reference !== reference) return [];
      if (!("outcome" in value)) return ["refused"];
      return [value.outcome === "ended" ? value.reason : value.outcome];
    });
  /** Give a row time to be saved, and leave the clock alone. The law itself says what must follow. */
  const landed = Effect.fnUntraced(function* (type: string, count = 1) {
    for (let i = 0; i < 100; i++) {
      if ((yield* all(f.local)).filter((row) => row.type === type).length >= count) return;
      yield* settle;
      yield* pause;
    }
  });
  return {
    ...f,
    p,
    landed,
    prompts: () => prompts.map(({ text }) => text),
    load,
    life,
    answer,
    spend,
    next,
    queued,
    told,
    connection: () => {
      if (!connection) throw new Error("no harness yet");
      return connection;
    },
    hangUp: Effect.sync(() => connection?.respond("eof")),
    hears: (reference: string) =>
      reach("the step hears how the turn went", () => told(reference).length > 0),
    shows: (reference: string) =>
      reach("the project hears how the turn went", () => f.paid.shown(reference).ends.length > 0),
  };
});

/** A book as it looked before turns had attempts, less any rows the law leaves out. */
export const older = (rows: readonly Entry[], leave: readonly string[] = []) => {
  const added = ["agents/attempts", "agents/lives"];
  return rows
    .filter((row) => !added.some((name) => row.stream.startsWith(name)))
    .filter((row) => row.type !== "cost" && !leave.includes(row.type))
    .map((row) => {
      const { attempt: _, reason: __, ...body } = Object(row.body);
      return row.type === "dispatch" || row.type === "reply" ? { ...row, body } : row;
    });
};
export const copy = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  rows: ReturnType<typeof older>,
) {
  for (const { stream, id, type, body } of rows) yield* book.append(stream, id, { type, body });
  return Revision.make(rows.length);
});

/** A book whose storage is away until the law brings it back. */
export const away = (book: Ledger["Service"], reason: StorageFailed) => {
  const at = { away: true };
  return {
    at,
    book: Ledger.of({
      ...book,
      transaction: (step) =>
        Effect.suspend(() => (at.away ? Effect.fail(reason) : book.transaction(step))),
    }),
  };
};

/** Give everything that is ready real time to finish, and leave the clock alone. */
export const rest = Effect.gen(function* () {
  for (let i = 0; i < 12; i++) {
    yield* settle;
    yield* pause;
  }
});

/** Long enough for every wait a worker has, with nothing else to wake it. */
export const quiet = Effect.gen(function* () {
  for (let i = 0; i < 6; i++) {
    yield* TestClock.adjust("40 seconds");
    yield* settle;
    yield* pause;
    yield* settle;
  }
});
