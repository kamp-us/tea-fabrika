// The worker's side of the suite root (`suite-root.global-setup.ts` says what it is). A fixture makes its
// temp home inside this suite root and notes each child process it starts there, so main Vitest ends
// and removes them even when this worker is killed. There is no fallback to a bare `/tmp`: a folder
// made there is one nobody sweeps.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { inject } from "vitest";
import { GRACE } from "./suite-root.sweep.ts";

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
}
