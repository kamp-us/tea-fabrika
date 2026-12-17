// The worker's side of the suite root (`suite-root.global-setup.ts` says what it is). A fixture makes its
// temp home inside this suite root and notes each child process it starts there, so main Vitest ends
// and removes them even when this worker is killed. There is no fallback to a bare `/tmp`: a folder
// made there is one nobody sweeps.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { RuntimeLifecycle, type RuntimeEvent } from "@alchemy.run/cloudflare-runtime/core/Runtime";
import { Array as Arr, Clock, Context, Effect, Match, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { inject } from "vitest";

import { localInstance } from "../src/local-instance.ts";
import { alive, GRACE } from "./suite-root.sweep.ts";

/** A pid that names one process: a whole number above zero. */
const isStarted = Schema.is(Schema.Int.check(Schema.isGreaterThan(0)));

/** Runs a note or a forget from inside Alchemy's callback, which must never throw. A failure means the
 *  root was already swept, which is expected once main Vitest is going, so it is dropped. It is logged
 *  first at debug level with the caller's own services: a caller that turns its log level down to
 *  debug sees it, and a normal run is not filled with one stack per late note. */
const quietly = (services: Context.Context<never>) => (work: Effect.Effect<void>) =>
  Effect.runSyncWith(services)(
    work.pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("suite root: a late note or forget was dropped", cause),
      ),
    ),
  );

/** Main Vitest provided no suite root: the package config lost its globalSetup. */
export class SuiteRootMissing extends Schema.TaggedError<
  SuiteRootMissing,
  { readonly brand: unique symbol }
>()("SuiteRootMissing", {}) {}

/** The suite root of this main Vitest process, an absolute path. */
export class SuiteRoot extends Schema.Class<SuiteRoot, { readonly brand: unique symbol }>(
  "SuiteRoot",
)({
  path: Schema.String.check(Schema.isPattern(/^\//)),
}) {
  /** The root at `path`, or SuiteRootMissing when `path` is not an absolute path. */
  static readonly from = (path: unknown) =>
    Schema.decodeUnknownEffect(SuiteRoot)({ path }).pipe(
      Effect.mapError(() => SuiteRootMissing.make({})),
    );

  /** The root main Vitest provided this worker. */
  static readonly provided = Effect.suspend(() => SuiteRoot.from(inject("suiteRoot")));

  /** `instance` on the root main Vitest provided this worker: `localInstance`, with every workerd it
   *  starts noted, so main Vitest's sweep ends it if this worker is killed. */
  static readonly instance = (...args: Parameters<typeof localInstance>) =>
    SuiteRoot.provided.pipe(Effect.flatMap((root) => root.instance(...args)));

  /** A new folder in the root, named `prefix` and six random characters. */
  folder(prefix: string) {
    return Effect.sync(() => mkdtempSync(join(this.path, prefix)));
  }

  /** Notes `pid` for the sweep, which ends it if it still runs when main Vitest exits. The `pids`
   *  folder is the globalSetup's, so a note after the sweep dies rather than remake the root. */
  note(pid: number) {
    return Effect.sync(() => writeFileSync(join(this.path, "pids", String(pid)), ""));
  }

  /** Drops the note once the fixture's own scope has stopped the process, so the sweep never signals a
   *  pid the system may have handed to another process. */
  forget(pid: number) {
    return Effect.sync(() => rmSync(join(this.path, "pids", String(pid)), { force: true }));
  }

  /** Starts `command` as a child noted in this root, so main Vitest's sweep ends it if this worker is
   *  killed. When the scope closes it stops the child (SIGTERM to its group, SIGKILL after the sweep's
   *  GRACE) and only then drops the note: a child that outlives its release stays noted. */
  spawn(command: string, args: ReadonlyArray<string>, options?: ChildProcess.CommandOptions) {
    return Effect.gen({ self: this }, function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const child = yield* spawner.spawn(ChildProcess.make(command, args, options));
      // Registered after the spawner's own release, so it runs first. A kill fails only once the child
      // has exited, so forgetting then never drops a live pid.
      yield* Effect.acquireRelease(this.note(child.pid), () =>
        child
          .kill({ forceKillAfter: GRACE })
          .pipe(Effect.ignore, Effect.andThen(this.forget(child.pid))),
      );

      return child;
    });
  }

  /** A listener for Alchemy's lifecycle hook that notes each workerd it hears start. On an exit or a
   *  stop it forgets each pid it heard whose process is gone, whichever Worker's event it is: a pid
   *  that ended needs no note, and only the sweep's signal to a pid the system handed on could harm.
   *  When the scope closes it waits up to the sweep's GRACE for the rest to end and forgets those; a pid
   *  still running stays noted, so the sweep can end it. `workerd` reads the pids heard and not yet
   *  known gone. */
  watch(running: (pid: number) => boolean = alive) {
    return Effect.acquireRelease(
      Effect.gen({ self: this }, function* () {
        const quiet = quietly(yield* Effect.context<never>());
        const heard: Array<number> = [];

        const forgetEnded = () => {
          for (const pid of Arr.filter(heard, (pid) => !running(pid))) {
            heard.splice(heard.indexOf(pid), 1);
            quiet(this.forget(pid));
          }
        };

        const listener = Match.type<RuntimeEvent>().pipe(
          Match.discriminatorsExhaustive("type")({
            start: ({ pid }) => {
              if (isStarted(pid)) {
                heard.push(pid);
                quiet(this.note(pid));
              }
            },
            exit: forgetEnded,
            // A restart is heard as the next start; the old process was forgotten on its exit.
            restart: () => {},
            // After an exit, or after a start that failed once workerd listened: Alchemy closed that one
            // with no exit event (Runtime.ts, `restart_failed`).
            stop: forgetEnded,
          }),
        );

        return { heard, forgetEnded, listener, workerd: (): ReadonlyArray<number> => [...heard] };
      }),
      ({ heard, forgetEnded }) =>
        Effect.gen(function* () {
          const deadline = (yield* Clock.currentTimeMillis) + GRACE;

          while (Arr.some(heard, running) && (yield* Clock.currentTimeMillis) < deadline) {
            yield* Effect.sleep(50);
          }

          forgetEnded();
        }),
    ).pipe(Effect.map(({ listener, workerd }) => ({ listener, workerd })));
  }

  /** `localInstance`, with every workerd it starts noted in this root while it runs, so main Vitest's
   *  sweep ends it if this worker is killed. `workerd` reads the pids of the ones running now. */
  instance(...args: Parameters<typeof localInstance>) {
    return Effect.gen({ self: this }, function* () {
      // Opened before the instance, so its release runs after the instance's own (finalizers run in reverse).
      const { listener, workerd } = yield* this.watch();
      const instance = yield* localInstance(...args).pipe(
        Effect.provideService(RuntimeLifecycle, listener),
      );

      return { instance, workerd };
    });
  }
}
