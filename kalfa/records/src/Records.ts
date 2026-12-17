/**
 * The Records service: the repo's record kinds, and each kind's records with their summaries, read from the kind's
 * folder on disk.
 *
 * **Details**
 *
 * The kinds come from Records' one setting, `records.kinds` in the repo's `.kalfa/kalfa.toml`, read once when the layer
 * starts. A kind's records are read through `FileSystem`, never git, so a file the repo ignores is listed too. Each call
 * runs in its own span, `records.kinds` or `records.list`, and no file text, prompt or summary goes in a span.
 */
import { SettingGroup } from "@kalfa/config";
import {
  Array as Arr,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Order,
  Path,
  Schema,
} from "effect";

import { RecordKind, Summary } from "./RecordKind.ts";
import * as Settings from "./Settings.ts";

/**
 * One record: its path from the repo root, and its summary, or none when it has none.
 *
 * @category models
 */
export class Record extends Schema.Class<Record, { readonly brand: unique symbol }>(
  "@kalfa/records/Record",
)({
  path: Schema.String,
  summary: Schema.Option(Summary),
}) {}

/**
 * No record kind has this name. `kind` is the name asked for, as it was typed.
 *
 * @category errors
 */
export class UnknownKind extends Schema.TaggedError<
  UnknownKind,
  { readonly brand: unique symbol }
>()("UnknownKind", {
  kind: Schema.String,
}) {}

// How many records are read at once, as the old checks' tracked reads do.
const READS = 16;

const byPath = Order.mapInput(Order.String, (record: Record) => record.path);

/** A record's text, or none when its file went away after the folder was walked. Any other fault is a defect. */
const readRecord = (fs: FileSystem.FileSystem, file: string) =>
  fs.readFileString(file).pipe(
    Effect.asSome,
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
    Effect.orDie,
  );

/**
 * The file system the folder walk runs on: `fs`, but a folder whose listing is refused dies. Effect's `glob` skips such
 * a folder found while walking, and a record list that leaves records out without a word is wrong.
 */
const strictWalk = (fs: FileSystem.FileSystem): FileSystem.FileSystem =>
  FileSystem.make({
    ...fs,
    readDirectoryEntries: (folder) =>
      fs
        .readDirectoryEntries(folder)
        .pipe(Effect.catchReason("PlatformError", "PermissionDenied", Effect.die)),
  });

const make = (repo: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const walk = strictWalk(fs);
    const path = yield* Path.Path;
    const { kinds: settings } = yield* Settings.group;

    const kinds = settings.map(
      (kind) =>
        new RecordKind({
          name: kind.name,
          path: Settings.KindPath.make(kind.path),
          prompt: kind.prompt,
          summary: Option.fromUndefinedOr(kind.summary),
        }),
    );

    const list = Effect.fn("records.list")(function* (name: string) {
      yield* Effect.annotateCurrentSpan("kalfa.records.kind", name);

      const kind = kinds.find((each) => each.name === name);

      if (kind === undefined) {
        return yield* new UnknownKind({ kind: name });
      }

      // A folder that is not there, or is a file, holds no record: the walk gives none.
      const found = yield* walk
        .glob(RecordKind.files, { root: path.join(repo, kind.path) })
        .pipe(Effect.orDie);

      const records = yield* Effect.forEach(
        found,
        Effect.fnUntraced(function* (relative: string) {
          const text = yield* readRecord(fs, path.join(repo, kind.path, relative));

          if (Option.isNone(text)) {
            return Option.none();
          }

          const summary = yield* kind.summarize(text.value);

          return Option.some(new Record({ path: `${kind.path}${relative}`, summary }));
        }),
        { concurrency: READS },
      );

      return Arr.sort(Arr.getSomes(records), byPath);
    });

    return Records.of({
      // Each run of this one effect opens its own span.
      kinds: Effect.succeed(kinds).pipe(Effect.withSpan("records.kinds")),
      list,
    });
  });

/**
 * The repo's record kinds and their records.
 *
 * @category services
 */
export class Records extends Context.Service<
  Records,
  {
    /** The kinds, in the order the settings file writes them. */
    readonly kinds: Effect.Effect<ReadonlyArray<RecordKind>>;
    /** A kind's records in path order, each with its summary. Fails only for a name no kind has. */
    readonly list: (kind: string) => Effect.Effect<ReadonlyArray<Record>, UnknownKind>;
  }
>()("@kalfa/records/Records") {
  /**
   * Starts Records: reads its setting group from `<repo>/.kalfa/kalfa.toml` and from the same file in each folder down
   * to `here`, `repo` being the current folder by default and `here` being `repo`, with `version` the running app's
   * version, and stops with the group's `SettingsError` on a fault.
   */
  static readonly layer = (options: {
    readonly version: string;
    readonly repo?: string;
    readonly here?: string;
  }): Layer.Layer<Records, SettingGroup.SettingsError, FileSystem.FileSystem | Path.Path> =>
    Layer.effect(Records, make(options.repo ?? ".")).pipe(
      Layer.provide(SettingGroup.layer(Settings.group, options)),
    );
}
