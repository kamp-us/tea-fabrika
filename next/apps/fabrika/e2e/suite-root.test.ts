// The worker's side of the suite root (`suite-root.test-support.ts`): a fixture reads its suite root from
// what main Vitest provided, and a value that is not one fails loudly. A fixture that fell back to a
// bare `/tmp` home would make a folder no sweep removes. R6 holds `SuiteRoot.spawn`'s order on a
// stand-in spawner, which starts no process and sends no signal.
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import {
  Array as Arr,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  PlatformError,
  Schema,
  Scope,
  Sink,
  Stream,
} from "effect";
import { type ChildProcess, ChildProcessSpawner } from "effect/process";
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

it.effect("scenario: under the package's config, main Vitest provides a suite root that exists", () =>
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
  PlatformError.systemError({ _tag: "NotFound", module: "ChildProcess", method, pathOrDescriptor: name });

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
        isRunning: Effect.succeed(true),
        kill: (options) =>
          Deferred.succeed(value.asked, options).pipe(
            Effect.andThen(value.gated ? Deferred.await(value.gate) : Effect.void),
            // Let any work the release started beside the stop run before the stop looks at its note.
            Effect.andThen(Effect.forEach(Arr.range(1, 10), () => Effect.yieldNow, { discard: true })),
            Effect.andThen(Effect.suspend(() => Deferred.succeed(value.notedAtStop, noted(value)))),
            Effect.andThen(value.ends === "exited" ? Effect.fail(failure("kill", value.name)) : Effect.void),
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
        yield* Effect.addFinalizer(() => Effect.forEach(kids, (kid) => Deferred.succeed(kid.gate, undefined)));
        const spawner = standIn(kids, noted);
        const scope = yield* Scope.make();

        for (const kid of kids) {
          const started = yield* Effect.exit(
            root
              .spawn("stand-in", [kid.name], { cwd: kid.cwd, env: kid.env })
              .pipe(Scope.provide(scope), Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)),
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
            expect(Exit.isSuccess(started) ? started.value.pid : undefined, `${kid.name}: the handle`).toBe(kid.pid);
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
        expect(Exit.isSuccess(closed), "closing the scope does not fail, even on a child that had exited").toBe(true);
        expect(Arr.map(kids, noted), "every note is gone after the close").toEqual(Arr.map(kids, () => false));

        for (const kid of running) {
          expect(yield* Deferred.await(kid.notedAtStop), `${kid.name}: still noted as its stop ended`).toBe(true);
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
