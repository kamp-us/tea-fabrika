import { performance } from "node:perf_hooks";

import { type Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Result,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { blank, endedAs, served, type Way, world } from "./Bindings.test-support.ts";
import { type Borrowed, childName } from "./Bindings.ts";
import { read } from "./Send.test-support.ts";

type World = Effect.Success<ReturnType<typeof world>>;
type Options = NonNullable<Parameters<typeof world>[1]>;
type Draw = Parameters<typeof world>[0];

const wait = Duration.seconds(30);
const recheck = Duration.seconds(8);
/** How long a job waits, how often it looks, and how long before its limit it looks a last time. */
export const limit = Duration.toMillis(wait);
export const every = Duration.toMillis(recheck);
export const last = 100;
/** Each run of these laws tries every class it names, so more runs only draw other names. */
export const times = { arbitrary: { runs: runsFor({ fast: 3, full: 3 }) }, timeout: 240_000 };

/** Every way a leaf asks a process its job borrowed, and `own`: a plain call to a step of its own script. */
export const ways = ["call", "quick", "deferred", "timer", "init"] as const;
export const kinds = [...ways, "own"] as const;
type Kind = Way | "own";

const single = "from . use push\ninputs go p.go\npush as p";
const own = `from . use push, listener
inputs go p.go
       quit near.probe
listener as near
push with { changes: @near } as p`;
/** Two leaves with one borrowed provider. */
const pair = "from . use push\ninputs go p.go\n       more q.go\npush as p\npush as q";

/** A project service that dies once when told to, and starts again after each of `waits`, or never once they are spent. */
export const fragile = (waits: readonly number[]) => {
  let died = false;
  const declaration = Program.make("fragile", {
    ...blank,
    inputs: { probe: Schema.String.annotate({ actions: [] }) },
    provides: served,
  });
  const program = Program.supervise(
    Result.getOrThrow(
      Program.bind({
        declaration,
        implementation: Program.implement(declaration, {
          inputs: {
            // Its next life runs the same message again, and lives.
            probe: (text) =>
              Effect.suspend(() => {
                const dies = text === "die" && !died;
                died ||= dies;
                return dies ? Effect.die(new Error("gone")) : Effect.void;
              }),
          },
        }),
      }),
    ),
    { restart: ProcessLedger.restartAfter([...waits]) },
  );
  return {
    service: program,
    extra: {
      programs: [program],
      declared: [["fragile", declaration]] as const,
      services: Context.empty(),
    },
  };
};
/** What a client says when the process it sends to is not up. */
export const away = Effect.die({ _tag: "SendFailed", reason: "unavailable" });

/**
 * Let everything that can run at this time run. The clock stands still. It ends once the event loop had nothing to do for six turns, so a
 * busy machine only makes it longer. The bound is for a test that keeps the loop busy itself.
 */
export const still = Effect.promise(async () => {
  for (let i = 0, quiet = 0; i < 300 && quiet < 6; i++) {
    const before = performance.eventLoopUtilization();
    await new Promise<void>((done) => setTimeout(done, 3));
    quiet = performance.eventLoopUtilization(before).active < 0.5 ? quiet + 1 : 0;
  }
});
/** Real time, for something that should have happened and did not. A passing run never waits for it. */
const never = <A>(answer: A, millis = 10_000) =>
  Effect.promise(() => new Promise<A>((done) => setTimeout(() => done(answer), millis)));

/** Move the clock to `at` through every second on the way, and to `stops`, so each look runs at its own time. */
export const until = Effect.fnUntraced(function* (at: number, stops: readonly number[] = []) {
  // What was asked for before this belongs to the time before it.
  yield* still;
  for (;;) {
    const now = yield* Clock.currentTimeMillis;
    if (now >= at) return;
    const next = Math.min(at, now - (now % 1000) + 1000, ...stops.filter((s) => s > now));
    yield* TestClock.adjust(next - now);
    yield* still;
  }
});

/** Everything saved about calls to providers, oldest first. */
export const saved = (f: Pick<World, "ledger">) =>
  Effect.gen(function* () {
    const names = yield* Stream.runCollect(f.ledger.streams("os/provider-calls/"));
    const all = yield* Effect.forEach(names, (name) => read(f.ledger, name));
    return all
      .flat()
      .toSorted((a, b) => a.position - b.position)
      .map((row) => ({
        type: row.type,
        stream: row.stream,
        body: row.body as { readonly [key: string]: any },
      }));
  });
export const deadlines = (f: Pick<World, "ledger">) =>
  Effect.map(read(f.ledger, "os/binding-deadlines"), (rows) =>
    rows.map((row) => (row.body as { readonly deadline: number }).deadline),
  );

/**
 * One job with one leaf that asks its provider. `next` runs once, in the leaf just before it asks: after every check of the runner, so
 * whatever it does is first seen by the call itself.
 */
export const scene = Effect.fnUntraced(function* (
  draw: Draw,
  kind: Kind,
  {
    far = false,
    two = false,
    chosen = true,
    slot = kind === "own" ? 1 : 0,
    service,
    given,
    inside = false,
    job: { args, lend } = {},
    ...options
  }: Options & {
    far?: boolean;
    two?: boolean;
    chosen?: boolean;
    slot?: number;
    service?: Program.Any;
    /** What the first provider is started with. */
    given?: unknown;
    /** The leaf is the first step of the called script in its slot. */
    inside?: boolean;
    /** The arguments of the job, and what it borrows beside its provider. */
    job?: {
      readonly args?: unknown;
      readonly lend?: (f: World) => Effect.Effect<readonly Borrowed[], unknown, Scope.Scope>;
    };
  } = {},
) {
  /** Run what the world does from the test, not from inside the body that asks: what a body starts is that body's own. */
  const test = yield* Effect.context();
  const outside = (run: Effect.Effect<unknown, unknown>) =>
    Effect.suspend(() => Fiber.join(Effect.runForkWith(test)(run))).pipe(
      Effect.orDie,
      Effect.asVoid,
    );
  let job: Effect.Success<ReturnType<World["launch"]>> | undefined;
  let next: (n: number) => Effect.Effect<unknown, unknown> = () => Effect.void;
  const f = yield* world(draw, {
    wait,
    recheck,
    scripts: { root: "top", files: { top: kind === "own" ? own : two ? pair : single } },
    ...options,
    asks: {
      way: kind === "own" ? "call" : kind,
      before: (n) =>
        Effect.suspend(() => {
          const run = next;
          next = () => Effect.void;
          // An init can ask before the test holds its job.
          const ready = Effect.repeat(Effect.yieldNow, { until: () => job !== undefined });
          return outside(Effect.andThen(ready, run(n)));
        }),
      ...options.asks,
    },
  });
  // A room of the project's owner that the guest may use until it is taken away.
  if (far) {
    yield* f.add("public", "far", "far", "own");
    yield* f.setup("far");
    for (const relation of ["reader", "user"]) yield* f.grant("far", relation);
  }

  const place = far ? "far" : "public";
  const svc =
    kind === "own"
      ? undefined
      : yield* f.start("svc", service ?? true, place, service !== undefined, given);
  const more = lend ? yield* lend(f) : [];
  const launch = f.launch(
    [...(svc && chosen ? [{ _tag: "process", role: "changes", to: svc } as const] : []), ...more],
    undefined,
    { args },
  );
  const started = Effect.gen(function* () {
    job = yield* launch;
    return job;
  });
  let provider: { readonly name: typeof Process.Name.Type; readonly id: string } | undefined = svc;
  let within: typeof Process.Id.Type | undefined;
  if (kind !== "init") {
    const made = yield* started;
    // A leaf that asks in its init is not there before it is answered.
    const there = options.asks?.way !== "init";
    if (inside) within = (yield* f.child(made.step(slot))).id!;
    if (there) yield* f.child(within ? childName(within, 0) : made.step(slot));
    if (two) yield* f.child(made.step(1));
    if (!svc) provider = { name: made.step(0), id: (yield* f.child(made.step(0))).id! };
  }
  /** Make the leaf ask once: its first message, or for an init the start of its job. */
  const ask = (n = 1, by: "guest" | "owner" = "guest", input = "go") =>
    Effect.gen(function* () {
      if (kind === "init" && !job) return yield* Effect.asVoid(started);
      yield* job!.submit({ _tag: input, data: { n } }, by);
    });
  /** The provider ends for good. */
  const leave = Effect.gen(function* () {
    if (kind !== "own") return yield* f.stop(provider!.name);
    yield* job!.submit({ _tag: "quit", data: "quit" }, "owner");
    yield* f.released(provider!.name);
  });
  /** The provider dies and its host starts it again later, or holds it. It is the same process throughout. */
  const die = Effect.gen(function* () {
    yield* f.tell(svc!, { _tag: "probe", data: "die" });
    yield* f.observe(ProcessLedger.streamOf(svc!.name), f.rows(svc!.name), (rows) =>
      rows.some((row) => row.type === "exited"),
    );
  });
  /** Another process takes the provider's name: it serves the leaf, or it does not. */
  const come = (serves: boolean | Program.Any = true, args?: unknown) =>
    f.start("svc", serves, place, false, args);
  /** Pause or resume the job. */
  const hold = (action: "pause" | "resume") => Effect.suspend(() => f.hold(job!.to, action));
  /** Stop the job, as far as the saved row that says so. Its steps are told after that. */
  const stopping = Effect.gen(function* () {
    yield* Effect.forkDetach(
      Effect.ignoreCause(f.registry().terminateChild(f.job, { ...f.installed, id: "stop-job" })),
    );
    yield* f.observe(ProcessLedger.streamOf(f.job), f.rows(f.job), (rows) =>
      rows.some((row) => row.type === "closing"),
    );
  });
  /** Why the job ends: what the leaf's call asked for, and what a runner saved. */
  const reasons = Effect.gen(function* () {
    const all = new Set(f.asked.map((one) => one.reason));
    if (job)
      for (const reason of ["BindingLost", "BindingExpired", "BindingRefused"])
        if (yield* endedAs(f, job.to, reason)) all.add(reason);
    return [...all].toSorted();
  });
  return {
    f,
    /** The first provider. */
    provider: provider!,
    job: () => job!,
    leaf: (at = slot) => (within ? childName(within, 0) : job!.step(at)),
    ask,
    leave,
    die,
    come,
    reasons,
    hold,
    stopping,
    /** Do this once, just before the leaf asks next. */
    before: (run: typeof next) => {
      next = run;
    },
    outside,
    lose: f.grant("far", "user", f.them, "Delete"),
    regain: f.grant("far", "user"),
  };
});

/** Run every case in a world of its own, whose clock starts at 0. */
export const each = <A, R>(cases: readonly A[], run: (one: A) => Effect.Effect<void, unknown, R>) =>
  Effect.forEach(
    cases,
    (one) => Effect.scoped(run(one)).pipe(Effect.provide(TestClock.layer(), { local: true })),
    { discard: true },
  );
/** Every pair, so no class depends on a draw. */
export const cross = <A, B>(as: readonly A[], bs: readonly B[]) =>
  as.flatMap((a) => bs.map((b) => [a, b] as const));
/** A point a test waits for, where a step then hangs until its host goes down. It hangs once. */
export const stop = Effect.gen(function* () {
  const reached = yield* Deferred.make<void>();
  let done = false;
  const here = Effect.suspend(() => {
    if (done) return Effect.void;
    done = true;
    return Effect.andThen(Deferred.succeed(reached, undefined), Effect.never);
  });
  return { here, reached: Effect.raceFirst(Deferred.await(reached), never(undefined)) };
});
/** How a process ended by its saved facts: the reason of each exit, then whether its name was released. */
export const ends = (f: Pick<World, "rows">, name: Parameters<World["rows"]>[0]) =>
  Effect.map(f.rows(name), (rows) =>
    rows.flatMap(({ type, body }) => {
      if (type === "released") return [type];
      const { reason } = body as { reason?: { _tag: string; class?: string } };
      return type === "exited" ? [reason?.class ?? reason?._tag ?? "no reason"] : [];
    }),
  );
/** Whose calls these are: the first provider's, or another's. */
export const whose = (s: Scene) =>
  s.f.calls.map((call) => (call.id === s.provider.id ? "first" : "another"));
export type Scene = Effect.Success<ReturnType<typeof scene>>;

/** Wait until the job's calls reach `total`, or answer how it failed to. */
export const answered = (f: World, total: number) =>
  Effect.raceFirst(Effect.as(f.called(total), "called"), never("no call"));
/** Open the host again with the clock still. A step that waits must not hold it. */
export const reopen = (f: World) =>
  Effect.raceFirst(Effect.as(f.restart, "open"), never("the host does not open"));
