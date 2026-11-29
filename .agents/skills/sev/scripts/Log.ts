// Log: where the sev log's lines live, and the cancel loop's heartbeat. Level.ts reads and writes
// the log only through it, one JSON line per fact, never rewritten.
//
// Two stores. The default is the file `log.jsonl` in a folder (`home`), with the heartbeat in the
// file `heartbeat` beside it: the laws use it, and it needs nothing provided. `sev.ts` provides
// LogIssue.layer, which keeps the lines on one GitHub issue, so a sev outlives the container or
// laptop it began in and any session can read it, write it or take over its loop.
//
// Today's lead tooling; it is not product.
import { Array as Arr, String as Str, Context, Effect, FileSystem, Option, Path, Schema } from "effect";
import type { PlatformError } from "effect";

/** The log's store could not be read or written; the reason says why and what to do. */
export class LogError extends Schema.TaggedError<LogError, { readonly brand: unique symbol }>()("LogError", {
  reason: Schema.String,
}) {}

/** What a store's calls may need and fail with: the file store reads files, the issue store asks GitHub. */
type Io<A> = Effect.Effect<A, LogError | PlatformError.PlatformError, FileSystem.FileSystem | Path.Path>;

export type Store = {
  /** Every line of the log, oldest first; `fresh` asks anew, past any read the store keeps. */
  readonly lines: (home: string, fresh: boolean) => Io<ReadonlyArray<string>>;
  /** Adds one line, of the entry tagged `tag`, after every other. */
  readonly append: (home: string, line: string, tag: string) => Io<void>;
  /** The cancel loop says it is alive, `at` (ISO 8601). */
  readonly beat: (home: string, at: string) => Io<void>;
  /** The newest beat any cancel loop wrote; none before the first. */
  readonly lastBeat: (home: string) => Io<Option.Option<string>>;
};

/** The file store, in folder `home`. One small append is one write: a reader never sees half a line. */
export const file: Store = {
  lines: Effect.fnUntraced(function* (home: string) {
    const fs = yield* FileSystem.FileSystem;
    const at = (yield* Path.Path).join(home, "log.jsonl");

    if (!(yield* fs.exists(at))) {
      return [];
    }

    return Arr.filter(Str.split(yield* fs.readFileString(at), "\n"), (line) => line !== "");
  }),
  append: Effect.fnUntraced(function* (home: string, line: string) {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(home, { recursive: true });
    yield* fs.writeFileString((yield* Path.Path).join(home, "log.jsonl"), `${line}\n`, { flag: "a" });
  }),
  beat: Effect.fnUntraced(function* (home: string, at: string) {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(home, { recursive: true });
    yield* fs.writeFileString((yield* Path.Path).join(home, "heartbeat"), `${at}\n`);
  }),
  lastBeat: Effect.fnUntraced(function* (home: string) {
    const fs = yield* FileSystem.FileSystem;
    const at = (yield* Path.Path).join(home, "heartbeat");

    return (yield* fs.exists(at)) ? Option.some(Str.trim(yield* fs.readFileString(at))) : Option.none();
  }),
};

/** The store the sev commands use: the file one unless a layer gives another. */
export const Log = Context.Reference<Store>("sev/Log", { defaultValue: () => file });
