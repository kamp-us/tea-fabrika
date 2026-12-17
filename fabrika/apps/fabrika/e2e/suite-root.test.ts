// The worker's side of the suite root (`suite-root.test-support.ts`): a fixture reads its suite root from
// what main Vitest provided, and a value that is not one fails loudly. A fixture that fell back to a
// bare `/tmp` home would make a folder no sweep removes. R6 holds `SuiteRoot.spawn`'s order on a
// stand-in spawner, which starts no process and sends no signal. W1 holds `SuiteRoot.watch`, the
// listener the suite root hands Alchemy's lifecycle hook, on generated workerd events and a stand-in
// for "is this pid running", so no pid it notes names a real process.
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { RuntimeEvent } from "@alchemy.run/cloudflare-runtime/core/Runtime";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import {
  Array as Arr,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Match,
  Option,
  Order,
  PlatformError,
  Schema,
  Scope,
  Sink,
  Stream,
} from "effect";
import { type ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";

import { GRACE } from "./suite-root.sweep.ts";
import { SuiteRoot, SuiteRootMissing } from "./suite-root.test-support.ts";

const SEED = 119120;

/** Anything main Vitest could hand a worker that is not an absolute path: nothing, a number, a flag,
 *  an empty or relative path. */
const NotRoot = Schema.Union([
  Schema.Undefined,
  Schema.Null,
  Schema.Finite,
  Schema.Boolean,
  Schema.Literal(""),
  Schema.String.check(Schema.isPattern(/^[^/]/)),
]);

it.effect.prop(
  "R3: a provided value that is not an absolute path fails with SuiteRootMissing, so no folder can be made",
  { provided: NotRoot },
  ({ provided }) =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(SuiteRoot.from(provided));
      expect(failed).toBeInstanceOf(SuiteRootMissing);
    }),
  { arbitrary: { seed: SEED, runs: runsFor({ fast: 50, full: 200 }) } },
);

it.effect(
  "scenario: under the package's config, main Vitest provides a suite root that exists",
  () =>
    Effect.gen(function* () {
      const root = yield* SuiteRoot.provided;
      expect(existsSync(root.path), `${root.path} exists`).toBe(true);
    }),
);

/** How a stand-in child's stop ends: it stops, it had already exited (the kill fails), or the spawn
 *  itself fails and there is no child. A gated stop waits until the law lets it end. `cwd` and `env`
 *  are options the caller gives `spawn`, which must reach the spawner unchanged. */
const Child = Schema.Struct({
  ends: Schema.Literals(["stops", "exited", "unstarted"]),
  gated: Schema.Boolean,
  cwd: Schema.String,
  env: Schema.Record(Schema.String, Schema.String),
});

type Child = typeof Child.Type;

/** One stand-in child: its pid, how its stop ends, the command the spawner got, the options its kill
 *  got, the law's gate, and whether its note was still there when its stop ended. */
interface Kid extends Child {
  readonly name: string;
  readonly pid: number;
  readonly got: Deferred.Deferred<ChildProcess.StandardCommand>;
  readonly asked: Deferred.Deferred<ChildProcess.KillOptions | undefined>;
  readonly gate: Deferred.Deferred<void>;
  readonly notedAtStop: Deferred.Deferred<boolean>;
}

const failure = (method: string, name: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "ChildProcess",
    method,
    pathOrDescriptor: name,
  });

/** A spawner that plays the kid named by the command's one argument, and records the command. Its
 *  kill records its options, waits for the gate when the kid is gated, records whether the kid's note
 *  is still there as the stop ends, then ends as the kid says. */
const standIn = (kids: ReadonlyArray<Kid>, noted: (kid: Kid) => boolean) =>
  ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (command._tag !== "StandardCommand") {
        return yield* Effect.die("the stand-in plays one command, never a pipeline");
      }

      const kid = Arr.findFirst(kids, (k) => k.name === command.args[0]);

      if (Option.isNone(kid)) {
        return yield* Effect.die("the stand-in plays one named kid per command");
      }

      const { value } = kid;
      yield* Deferred.succeed(value.got, command);

      if (value.ends === "unstarted") {
        return yield* failure("spawn", value.name);
      }

      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(value.pid),
        exitCode: Effect.never,
        exitStatus: Effect.never,
        isRunning: Effect.succeed(true),
        kill: (options) =>
          Deferred.succeed(value.asked, options).pipe(
            Effect.andThen(value.gated ? Deferred.await(value.gate) : Effect.void),
            // Let any work the release started beside the stop run before the stop looks at its note.
            Effect.andThen(
              Effect.forEach(Arr.range(1, 10), () => Effect.yieldNow, { discard: true }),
            ),
            Effect.andThen(Effect.suspend(() => Deferred.succeed(value.notedAtStop, noted(value)))),
            Effect.andThen(
              value.ends === "exited" ? Effect.fail(failure("kill", value.name)) : Effect.void,
            ),
          ),
        stdin: Sink.drain,
        stdout: Stream.empty,
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );

it.effect.prop(
  "R6: SuiteRoot.spawn passes its command and options through, notes the pid before it returns, keeps the note while the stop runs, forgets it only after the stop ends, stops with the sweep's GRACE, and writes no note when the spawn fails",
  {
    children: Schema.Array(Child).check(Schema.isMaxLength(3)),
    // Above 4,000,000: past Linux's largest pid, so a stray note can name no real process.
    base: Schema.Int.check(Schema.isBetween({ minimum: 4_000_001, maximum: 4_100_000 })),
  },
  ({ children, base }) =>
    Effect.scoped(
      Effect.gen(function* () {
        // A sub-root of its own inside the provided one, so the real sweep never reads these fake pids.
        const suite = yield* SuiteRoot.provided;
        const path = yield* Effect.acquireRelease(suite.folder("r6."), (dir) =>
          Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
        );
        mkdirSync(join(path, "pids"));
        const root = yield* SuiteRoot.from(path);
        const noted = (kid: Kid) => existsSync(join(path, "pids", String(kid.pid)));

        const kids = yield* Effect.forEach(children, (child, n) =>
          Effect.gen(function* () {
            const kid: Kid = {
              ...child,
              name: `kid-${n}`,
              pid: base + n,
              got: yield* Deferred.make<ChildProcess.StandardCommand>(),
              asked: yield* Deferred.make<ChildProcess.KillOptions | undefined>(),
              gate: yield* Deferred.make<void>(),
              notedAtStop: yield* Deferred.make<boolean>(),
            };

            return kid;
          }),
        );

        // A failed check leaves a gated stop waiting, and a scope's close cannot be interrupted: open
        // every gate on the way out, so a red case ends red rather than hang.
        yield* Effect.addFinalizer(() =>
          Effect.forEach(kids, (kid) => Deferred.succeed(kid.gate, undefined)),
        );
        const spawner = standIn(kids, noted);
        const scope = yield* Scope.make();

        for (const kid of kids) {
          const started = yield* Effect.exit(
            root
              .spawn("stand-in", [kid.name], { cwd: kid.cwd, env: kid.env })
              .pipe(
                Scope.provide(scope),
                Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
              ),
          );

          const got = yield* Deferred.await(kid.got);
          expect(
            { command: got.command, args: got.args, cwd: got.options.cwd, env: got.options.env },
            `${kid.name}: the spawner got the command and options spawn was given`,
          ).toEqual({ command: "stand-in", args: [kid.name], cwd: kid.cwd, env: kid.env });

          if (kid.ends === "unstarted") {
            expect(Exit.isFailure(started), `${kid.name}: a failed spawn fails`).toBe(true);
            expect(noted(kid), `${kid.name}: a failed spawn writes no note`).toBe(false);
          } else {
            expect(
              Exit.isSuccess(started) ? started.value.pid : undefined,
              `${kid.name}: the handle`,
            ).toBe(kid.pid);
            expect(noted(kid), `${kid.name}: noted the moment spawn returns`).toBe(true);
          }
        }

        const running = Arr.filter(kids, (kid) => kid.ends !== "unstarted");
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));

        // The scope stops its children in reverse. While a gated stop waits, it and every child started
        // before it are still noted, and every child started after it is already forgotten.
        for (const [n, kid] of Arr.reverse(Arr.map(running, (kid, n) => [n, kid] as const))) {
          if (kid.gated) {
            yield* Deferred.await(kid.asked);
            // Let any work the release started beside the stop run before the law looks.
            yield* Effect.forEach(Arr.range(1, 10), () => Effect.yieldNow, { discard: true });
            expect(
              Arr.map(running, noted),
              `while ${kid.name}'s stop runs, only it and the children before it are noted`,
            ).toEqual(Arr.map(running, (_, m) => m <= n));
            yield* Deferred.succeed(kid.gate, undefined);
          }
        }

        const closed = yield* Effect.exit(Fiber.join(closing));
        expect(
          Exit.isSuccess(closed),
          "closing the scope does not fail, even on a child that had exited",
        ).toBe(true);
        expect(Arr.map(kids, noted), "every note is gone after the close").toEqual(
          Arr.map(kids, () => false),
        );

        for (const kid of running) {
          expect(
            yield* Deferred.await(kid.notedAtStop),
            `${kid.name}: still noted as its stop ended`,
          ).toBe(true);
          const options = yield* Deferred.await(kid.asked);
          const after = options?.forceKillAfter;
          expect(
            after === undefined ? undefined : Duration.toMillis(Duration.fromInputUnsafe(after)),
            `${kid.name}: stopped with the sweep's grace`,
          ).toBe(GRACE);
        }
      }),
    ),
  { arbitrary: { seed: SEED, runs: runsFor({ fast: 50, full: 200 }) } },
);

/** How long a workerd lives once the scope closes, in ms of the test clock: it ends within the wait,
 *  or never (null), so it outlives the release and must stay noted. */
const Lifetime = Schema.NullOr(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: GRACE - 200 })),
);

/** A whole number from `minimum` to `maximum`. */
const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

/** One Worker's workerd generations and how each ends: it exits and Alchemy restarts it, or a new
 *  start comes with no exit while it still runs (it ends only after the scope closes). The last
 *  generation exits and Alchemy stops the Worker; or it is still running when the scope closes; or
 *  it fails its start after it listened, so Alchemy closes it with no exit event and sends a stop
 *  (Runtime.ts, `restart_failed`: a plugin's start fails after workerd's `onStart`). */
const Worker = Schema.Struct({
  earlier: Schema.Array(
    Schema.Struct({ ends: Schema.Literals(["exits", "replaced"]), lifetime: Lifetime }),
  ).check(Schema.isMaxLength(3)),
  last: Schema.Struct({ ends: Schema.Literals(["stopped", "open", "failed"]), lifetime: Lifetime }),
});

/** A start whose pid names no process: zero, negative, fractional or not a number, put at `at`. */
const Bad = Schema.Struct({
  at: between(0, 100),
  worker: between(0, 1),
  kind: Schema.Literals(["zero", "negative", "fraction", "nan"]),
  n: between(1, 100_000),
});

const badPid = ({ kind, n }: typeof Bad.Type) =>
  Match.value(kind).pipe(
    Match.when("zero", () => 0),
    Match.when("negative", () => -n),
    Match.when("fraction", () => n + 0.5),
    Match.orElse(() => Number.NaN),
  );

const Watched = Schema.Struct({
  workers: Schema.Array(Worker).check(Schema.isMinLength(1), Schema.isMaxLength(2)),
  // Which Worker's next event comes next, so two Workers' events interleave.
  merge: Schema.Array(between(0, 1)).check(Schema.isMaxLength(30)),
  bad: Schema.Array(Bad).check(Schema.isMaxLength(3)),
  // Where the root's `pids` folder is removed, as after a sweep, if it is.
  removeAt: Schema.NullOr(between(0, 100)),
  // Above 4,000,000: past Linux's largest pid, so a stray note can name no real process.
  base: between(4_000_001, 4_100_000),
});

/** One event as Alchemy sends it, and the pid whose process has ended just before it, if any. */
type Step = { readonly event: RuntimeEvent; readonly ends?: number };

const EXIT = { exitCode: null, signal: "SIGKILL", stderr: "" } as const;

/** Each Worker's events in Alchemy's own order (Runtime.ts: a start; then an exit and a restart, or an
 *  exit and a stop, or a new start), the pids' lifetimes, and the steps merged into one list. */
const plan = (watched: typeof Watched.Type) => {
  let next = watched.base;
  const lives = new Map<number, number | null>();

  const queues = Arr.map(watched.workers, (w, n) => {
    const worker = `worker-${n}`;
    const steps: Array<Step> = [];

    for (const gen of [...w.earlier, w.last]) {
      const pid = next++;
      lives.set(pid, gen.lifetime);
      steps.push({ event: { type: "start", worker, pid } });

      if (gen.ends === "exits") {
        steps.push({ event: { type: "exit", worker, exit: EXIT }, ends: pid });
        steps.push({ event: { type: "restart", worker, exit: EXIT, delay: 250 } });
      } else if (gen.ends === "stopped") {
        steps.push({ event: { type: "exit", worker, exit: EXIT }, ends: pid });
        steps.push({ event: { type: "stop", worker, exit: EXIT, reason: "intensity" } });
      } else if (gen.ends === "failed") {
        steps.push({
          event: { type: "stop", worker, exit: EXIT, reason: "restart_failed" },
          ends: pid,
        });
      }
    }

    return steps;
  });

  const steps: Array<Step> = [];

  for (const pick of watched.merge) {
    const open = Arr.filter(queues, (q) => q.length > 0);
    const queue = open[pick % Math.max(open.length, 1)];
    const step = queue?.shift();

    if (step !== undefined) {
      steps.push(step);
    }
  }

  steps.push(...Arr.flatten(queues));

  for (const bad of watched.bad) {
    const worker = `worker-${bad.worker % watched.workers.length}`;
    steps.splice(bad.at % (steps.length + 1), 0, {
      event: { type: "start", worker, pid: badPid(bad) },
    });
  }

  return {
    steps,
    lives,
    removeAt: watched.removeAt === null ? null : watched.removeAt % (steps.length + 1),
  };
};

it.effect.prop(
  "W1: after every workerd event the root notes exactly the started pids not known gone; on release a pid is forgotten only once it ended, one still running stays noted; a pid that names no process is never noted; a failed note never throws",
  { watched: Watched },
  ({ watched }) =>
    Effect.scoped(
      Effect.gen(function* () {
        // A sub-root of its own inside the provided one, so the real sweep never reads these fake pids.
        const suite = yield* SuiteRoot.provided;
        const path = yield* Effect.acquireRelease(suite.folder("w1."), (dir) =>
          Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
        );
        mkdirSync(join(path, "pids"));
        const root = yield* SuiteRoot.from(path);
        const { steps, lives, removeAt } = plan(watched);

        const noted = () =>
          existsSync(join(path, "pids"))
            ? Arr.sort(readdirSync(join(path, "pids")), Order.String)
            : [];

        // The stand-in for "is this pid running": until the scope closes, a pid runs until its exit;
        // once it closes, each pid left ends when its lifetime on the test clock has passed.
        const gone = new Set<number>();
        let closing: { elapsed: number } | null = null;

        const running = (pid: number) => {
          if (!lives.has(pid) || gone.has(pid)) {
            return false;
          }

          const life = lives.get(pid) ?? null;

          return closing === null || life === null || closing.elapsed < life;
        };

        const scope = yield* Scope.make();
        const { listener, workerd } = yield* root.watch(running).pipe(Scope.provide(scope));
        const heard: Array<number> = [];
        let removed = false;

        for (const [n, step] of steps.entries()) {
          if (n === removeAt) {
            rmSync(join(path, "pids"), { recursive: true, force: true });
            removed = true;
          }

          if (step.ends !== undefined) {
            gone.add(step.ends);
            heard.splice(heard.indexOf(step.ends), 1);
          }

          const { event } = step;

          if (event.type === "start" && Number.isSafeInteger(event.pid) && event.pid > 0) {
            heard.push(event.pid);
          }

          expect(() => listener(event), `step ${n}: the listener never throws`).not.toThrow();
          const label = `after step ${n} (${event.type} ${event.worker}${event.type === "start" ? ` ${event.pid}` : ""})`;
          expect(noted(), `${label}: the notes`).toEqual(
            removed ? [] : Arr.sort(Arr.map(heard, String), Order.String),
          );
          expect(Arr.sort(workerd(), Order.Number), `${label}: workerd`).toEqual(
            Arr.sort(heard, Order.Number),
          );
        }

        // Close the scope, and walk the test clock through the sweep's GRACE and past it.
        closing = { elapsed: 0 };
        const release = yield* Effect.forkChild(Scope.close(scope, Exit.void));
        yield* Effect.yieldNow;

        for (let at = 0; at <= GRACE + 500; at += 50) {
          closing.elapsed = at;
          yield* TestClock.adjust(50);
        }

        yield* Fiber.join(release);
        const outlived = Arr.filter(heard, (pid) => (lives.get(pid) ?? null) === null);
        expect(noted(), "after release: only the pids still running stay noted").toEqual(
          removed ? [] : Arr.sort(Arr.map(outlived, String), Order.String),
        );
      }),
    ),
  { arbitrary: { seed: SEED, runs: runsFor({ fast: 50, full: 200 }) } },
);
