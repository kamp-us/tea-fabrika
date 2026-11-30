// The worker's side of the suite root (`suite-root.global-setup.ts` says what it is). A fixture makes its
// temp home inside this suite root and notes each child process it starts there, so main Vitest ends
// and removes them even when this worker is killed. There is no fallback to a bare `/tmp`: a folder
// made there is one nobody sweeps.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RuntimeLifecycle, type RuntimeEvent } from "@alchemy.run/cloudflare-runtime/core/Runtime";
import { Array as Arr, Clock, Effect, Match, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { inject } from "vitest";
import { localInstance } from "../src/local-instance.ts";
import { alive, GRACE } from "./suite-root.sweep.ts";

/** A pid that names one process: a whole number above zero. */
const isStarted = Schema.is(Schema.Int.check(Schema.isGreaterThan(0)));

/** One workerd a listener heard start: the Worker it serves and its OS pid. */
type Heard = { readonly worker: string; readonly pid: number };

/** Runs a note or a forget from inside Alchemy's callback, which must never throw. A failure means the
 *  root was already swept, which is expected once main Vitest is going: it is logged at debug level,
 *  seen when debugging, and dropped. */
const quietly = (work: Effect.Effect<void>) =>
  Effect.runSync(work.pipe(Effect.catchCause((cause) => Effect.logDebug("suite root: a note failed", cause))));

/** Main Vitest provided no suite root: the package config lost its globalSetup. */
export class SuiteRootMissing extends Schema.TaggedError<SuiteRootMissing, { readonly brand: unique symbol }>()(
  "SuiteRootMissing",
  {},
) {}

/** The suite root of this main Vitest process, an absolute path. */
export class SuiteRoot extends Schema.Class<SuiteRoot, { readonly brand: unique symbol }>("SuiteRoot")({
  path: Schema.String.check(Schema.isPattern(/^\//)),
}) {
  /** The root at `path`, or SuiteRootMissing when `path` is not an absolute path. */
  static readonly from = (path: unknown) =>
    Schema.decodeUnknownEffect(SuiteRoot)({ path }).pipe(Effect.mapError(() => SuiteRootMissing.make({})));

  /** The root main Vitest provided this worker. */
  static readonly provided = Effect.suspend(() => SuiteRoot.from(inject("suiteRoot")));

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
        child.kill({ forceKillAfter: GRACE }).pipe(Effect.ignore, Effect.andThen(this.forget(child.pid))),
      );

      return child;
    });
  }

  /** A listener for Alchemy's lifecycle hook that notes each workerd it hears start. On an exit or a
   *  stop it forgets each pid it heard for that Worker whose process is gone. When the scope closes it
   *  waits up to the sweep's GRACE for the rest to end and forgets those; a pid still running stays
   *  noted, so the sweep can end it. `workerd` reads the pids heard and not yet known gone. */
  watch(running: (pid: number) => boolean = alive) {
    return Effect.acquireRelease(
      Effect.sync(() => {
        const heard: Array<Heard> = [];

        // Each pid heard for `worker` (for every Worker when none is named) whose process is gone.
        const ended = (worker?: string) =>
          Arr.filter(heard, (e) => (worker === undefined || e.worker === worker) && !running(e.pid));

        const forgetEnded = (worker?: string) => {
          for (const entry of ended(worker)) {
            heard.splice(heard.indexOf(entry), 1);
            quietly(this.forget(entry.pid));
          }
        };

        const listener = Match.type<RuntimeEvent>().pipe(
          Match.discriminatorsExhaustive("type")({
            start: ({ worker, pid }) => {
              if (isStarted(pid)) {
                heard.push({ worker, pid });
                quietly(this.note(pid));
              }
            },
            exit: ({ worker }) => forgetEnded(worker),
            // A restart is heard as the next start; the old process was forgotten on its exit.
            restart: () => {},
            stop: ({ worker }) => forgetEnded(worker),
          }),
        );

        return { heard, forgetEnded, listener, workerd: (): ReadonlyArray<number> => Arr.map(heard, (e) => e.pid) };
      }),
      ({ heard, forgetEnded }) =>
        Effect.gen(function* () {
          const deadline = (yield* Clock.currentTimeMillis) + GRACE;

          while (Arr.some(heard, (e) => running(e.pid)) && (yield* Clock.currentTimeMillis) < deadline) {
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
      const instance = yield* localInstance(...args).pipe(Effect.provideService(RuntimeLifecycle, listener));

      return { instance, workerd };
    });
  }
}
