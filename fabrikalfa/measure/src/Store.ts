/** The one saved file: read whole, and replaced whole by a rename, readable by its owner only. */
import { Effect, type FileSystem, type Option, type Path, Schema } from "effect";

import type { Saved } from "./Snapshot.ts";

/** Why the file could not be read or written. It names the file and none of what is in it. */
export class StoreError extends Schema.TaggedError<StoreError>()("StoreError", {
  message: Schema.String,
}) {}

type Disk = FileSystem.FileSystem | Path.Path;

/** The saved file, or none when there is none yet. A file that does not read is a failure, never an empty answer. */
export const load = (_file: string): Effect.Effect<Option.Option<Saved>, StoreError, Disk> =>
  Effect.die(new Error("not built"));

/** Writes beside the file, then renames over it, so a reader never sees half a file. */
export const save = (_file: string, _saved: Saved): Effect.Effect<void, StoreError, Disk> =>
  Effect.die(new Error("not built"));
