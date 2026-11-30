// The worker's side of the run root (`run-root.global-setup.ts` says what it is). A fixture makes its
// temp home inside this run's root and notes each child process it starts there, so main Vitest ends
// and removes them even when this worker is killed. There is no fallback to a bare `/tmp`: a folder
// made there is one nobody sweeps.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { inject } from "vitest";

/** Main Vitest provided no run root: the package config lost its globalSetup. */
export class RunRootMissing extends Schema.TaggedError<RunRootMissing, { readonly brand: unique symbol }>()(
  "RunRootMissing",
  {},
) {}

/** This run's root, an absolute path. */
export class RunRoot extends Schema.Class<RunRoot, { readonly brand: unique symbol }>("RunRoot")({
  path: Schema.String.check(Schema.isPattern(/^\//)),
}) {
  /** The root at `path`, or RunRootMissing when `path` is not an absolute path. */
  static readonly from = (path: unknown) =>
    Schema.decodeUnknownEffect(RunRoot)({ path }).pipe(Effect.mapError(() => RunRootMissing.make({})));

  /** The root main Vitest provided this run. */
  static readonly provided = Effect.suspend(() => RunRoot.from(inject("runRoot")));

  /** A new folder in the root, named `prefix` and six random characters. */
  folder(prefix: string) {
    return Effect.sync(() => mkdtempSync(join(this.path, prefix)));
  }

  /** Notes `pid` for the sweep, which ends it if it still runs when main Vitest exits. */
  note(pid: number) {
    return Effect.sync(() => {
      mkdirSync(join(this.path, "pids"), { recursive: true });
      writeFileSync(join(this.path, "pids", String(pid)), "");
    });
  }

  /** Drops the note once the fixture's own scope has stopped the process, so the sweep never signals a
   *  pid the system may have handed to another process. */
  forget(pid: number) {
    return Effect.sync(() => rmSync(join(this.path, "pids", String(pid)), { force: true }));
  }
}
