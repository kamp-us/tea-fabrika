/** The one saved file: read whole, and replaced whole by a rename, readable by its owner only. */
import { Effect, FileSystem, Option, Path, Schema } from "effect";

import { Saved } from "./Snapshot.ts";

/** Why the file could not be read or written. It names the file and none of what is in it. */
export class StoreError extends Schema.TaggedError<StoreError>()("StoreError", {
  message: Schema.String,
}) {}

type Disk = FileSystem.FileSystem | Path.Path;

const Text = Schema.fromJsonString(Saved);

/** The saved file, or none when there is none yet. A file that does not read is a failure, never an empty answer. */
export const load = Effect.fn("measure.load")(function* (
  file: string,
): Effect.fn.Return<Option.Option<Saved>, StoreError, Disk> {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(file).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
    Effect.mapError(() => new StoreError({ message: "The saved file could not be opened." })),
  );
  if (Option.isNone(text)) {
    return Option.none();
  }
  // The schema's own words may quote the file, so they are dropped.
  return yield* Schema.decodeEffect(Text)(text.value).pipe(
    Effect.map(Option.some),
    Effect.mapError(
      () =>
        new StoreError({
          message:
            "The saved file does not read. Delete delivery.json in the measure folder, then run again with --refresh.",
        }),
    ),
  );
});

/** Writes beside the file, then renames over it, so a reader never sees half a file. */
export const save = Effect.fn("measure.save")(function* (
  file: string,
  saved: Saved,
): Effect.fn.Return<void, StoreError, Disk> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* Schema.encodeEffect(Text)(saved).pipe(Effect.orDie);
  const beside = `${file}.${process.pid}.new`;

  yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 }).pipe(
    Effect.andThen(fs.writeFileString(beside, text, { mode: 0o600 })),
    Effect.andThen(fs.rename(beside, file)),
    // Half a file does not stay behind. If it cannot be removed either, the error below already says the disk refused.
    Effect.onError(() => Effect.ignore(fs.remove(beside, { force: true }))),
    Effect.mapError(() => new StoreError({ message: "The saved file could not be written." })),
  );
});
