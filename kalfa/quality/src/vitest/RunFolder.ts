/**
 * The run folder: the one temp folder main Vitest makes for a project when it starts (`GlobalSetup.ts`). Every fresh
 * home of the run is inside it, and main removes it when it ends. A worker reads it with `provided(inject("runFolder"))`.
 * This module runs nothing when it loads, and imports nothing from `vitest` at run time.
 */
import { isAbsolute } from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

declare module "vitest" {
  export interface ProvidedContext {
    /** The run folder of this main Vitest process: every fresh home of the run is inside it. */
    readonly runFolder: string;
  }
}

/**
 * Schema for a run folder: an absolute path. Only main Vitest makes one; `freshHome` takes only this.
 *
 * @category models
 */
export const RunFolder = Schema.String.check(
  Schema.makeFilter((path: string) => isAbsolute(path)),
).pipe(Schema.brand("RunFolder"));

export type RunFolder = typeof RunFolder.Type;

/**
 * A worker got no run folder: its Vitest config lost the base's `globalSetup`.
 *
 * @category errors
 */
export class RunFolderMissing extends Schema.TaggedError<
  RunFolderMissing,
  { readonly brand: unique symbol }
>()("RunFolderMissing", { provided: Schema.Unknown }) {
  override get message(): string {
    return (
      `main Vitest provided no run folder (got ${String(this.provided)}): spread \`base.test\` or use ` +
      "`mergeConfig(base, ...)`; a config that sets its own `globalSetup` must keep the base's"
    );
  }
}

/**
 * Returns the run folder main Vitest provided, or throws `RunFolderMissing`. Never falls back to the temp folder: a
 * home made there is one nobody removes.
 *
 * @category decoding
 */
export const provided = (value: unknown): RunFolder =>
  Option.getOrThrowWith(
    Schema.decodeUnknownOption(RunFolder)(value),
    () => new RunFolderMissing({ provided: value }),
  );
