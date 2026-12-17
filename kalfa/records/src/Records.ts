/**
 * The Records service: the repo's record kinds, each kind's records with their summaries, and the records a search's
 * wordings are found in, read from each kind's folder on disk.
 *
 * **Details**
 *
 * The kinds come from Records' settings, `records.kinds` in the repo's `.kalfa/kalfa.toml` and, for a search only, the
 * private kinds of `records.repos` in the user file, read once when the layer starts. A kind's records are read through
 * `FileSystem`, never git, so a file the repo ignores is listed too: a search is handed the repo's remotes, it does not
 * ask git for them. Each call runs in its own span, `records.kinds`, `records.list` or `records.search`, and no file
 * text, prompt, summary or wording goes in a span.
 */
import { SettingGroup } from "@kalfa/config";
import {
  Array as Arr,
  Config,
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
import * as Search from "./Search.ts";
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

/**
 * What a search shows, from the `[search]` settings: whether it lists deleted records, the folders whose deleted records
 * it leaves out, and the most lines a group shows.
 *
 * @category models
 */
export interface Searching {
  /** Whether the user file names any private kind, so a search asks git for the repo's remotes. */
  readonly privateKinds: boolean;
  readonly deleted: boolean;
  readonly leftOut: ReadonlyArray<string>;
  readonly lines: number;
}

/**
 * One kind a search read: the kind, whether its folder is there, and its hits, ranked. A kind with no hit has none.
 *
 * @category models
 */
export interface Searched {
  readonly kind: RecordKind;
  /** The kind's folder on disk, an absolute path. */
  readonly folder: string;
  /** Whether the folder is there and is a folder. */
  readonly there: boolean;
  readonly hits: ReadonlyArray<Search.Hit>;
}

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

/** The error a search starts with when two of its kinds share a name: the user file's `records.repos` is refused, at
 * the line that holds it when the engine knows it. */
const clash = (origin: SettingGroup.Origins<typeof Settings.all>["records.repos"]) =>
  new SettingGroup.SettingsError({
    reason: "invalid",
    fault:
      "records.repos is not a valid value. Expected record kinds of different names here and in the files above it.",
    closing: "kalfa did not start.",
    ...(origin._tag === "file"
      ? { place: { _tag: "home" as const, path: origin.file, line: origin.line } }
      : {}),
  });

/** Whether a folder is there and is a folder. */
const isFolder = (fs: FileSystem.FileSystem, folder: string) =>
  fs.stat(folder).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
    Effect.orDie,
  );

const make = (repo: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const walk = strictWalk(fs);
    const path = yield* Path.Path;
    const settings = yield* Settings.group;
    const origins = yield* SettingGroup.origins(Settings.group);
    const home = yield* Config.option(Config.String("HOME")).pipe(
      Effect.orElseSucceed(() => Option.none<string>()),
    );

    const kinds = settings.kinds.map(
      (kind) =>
        new RecordKind({
          name: kind.name,
          path: Settings.KindPath.make(kind.path),
          prompt: kind.prompt,
          summary: Option.fromUndefinedOr(kind.summary),
        }),
    );

    /** The private kinds of every entry whose remote names one of `remotes`, in the user file's order. */
    const privateKinds = (remotes: ReadonlyArray<string>) =>
      settings.repos
        .filter((entry) => remotes.some((remote) => Search.sameRepo(entry.remote, remote)))
        .flatMap((entry) =>
          entry.kinds.map(
            (kind) =>
              new RecordKind({
                name: kind.name,
                path: Settings.HomePath.make(kind.path),
                prompt: kind.prompt,
                summary: Option.fromUndefinedOr(kind.summary),
              }),
          ),
        );

    /** A kind's folder on disk: from the repo root, or under `HOME` for a private kind. None with no home. */
    const folderOf = (kind: RecordKind): Option.Option<string> =>
      kind.path.startsWith("~/")
        ? Option.map(home, (folder) => path.join(folder, kind.path.slice(2)))
        : Option.some(path.join(repo, kind.path));

    /** One kind's hits: every record whose path, a line break and text hold a wording. */
    const searchKind = Effect.fnUntraced(function* (kind: RecordKind, wordings: Search.Folded) {
      const at = folderOf(kind);

      if (Option.isNone(at)) {
        return { kind, folder: "", there: false, hits: [] } satisfies Searched;
      }

      const folder = at.value;
      const there = yield* isFolder(fs, folder);
      const found = there
        ? yield* walk.glob(RecordKind.files, { root: folder }).pipe(Effect.orDie)
        : [];

      const hits = yield* Effect.forEach(
        found,
        Effect.fnUntraced(function* (relative: string) {
          const text = yield* readRecord(fs, path.join(folder, relative));

          if (Option.isNone(text)) {
            return Option.none();
          }

          const shown = `${kind.path}${relative}`;
          const count = Search.count(`${shown}\n${text.value}`, wordings);

          if (count === 0) {
            return Option.none();
          }

          // Only a record that hits pays for its summary.
          const summary = yield* kind.summarize(text.value);
          const named = Option.match(summary, {
            onNone: () => false,
            onSome: (said) => Search.holds(said, wordings),
          });

          return Option.some(new Search.Hit({ path: shown, count, summary, named }));
        }),
        { concurrency: READS },
      );

      return { kind, folder, there, hits: Search.rank(Arr.getSomes(hits)) } satisfies Searched;
    });

    const search = Effect.fn("records.search")(function* (
      wordings: ReadonlyArray<Search.Wording>,
      remotes: ReadonlyArray<string>,
    ) {
      const searched = [...kinds, ...privateKinds(remotes)];
      const names = searched.map((kind) => kind.name);

      if (new Set(names).size !== names.length) {
        return yield* clash(origins["records.repos"]);
      }

      const folded = Search.folded(wordings);

      return yield* Effect.forEach(searched, (kind) => searchKind(kind, folded), {
        concurrency: "unbounded",
      });
    });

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
      search,
      searching: {
        privateKinds: settings.repos.some((entry) => entry.kinds.length > 0),
        deleted: settings.deleted,
        leftOut: settings.leftOut,
        lines: settings.lines,
      },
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
    /**
     * Every kind a search reads, with the records the wordings are found in: the repo's kinds in order, then the private
     * kinds of each user-file entry whose remote names one of `remotes`. Fails only when two of those kinds share a name.
     */
    readonly search: (
      wordings: ReadonlyArray<Search.Wording>,
      remotes: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<Searched>, SettingGroup.SettingsError>;
    /** What a search shows, from the `[search]` settings. */
    readonly searching: Searching;
  }
>()("@kalfa/records/Records") {
  /**
   * Starts Records: reads its setting group from `<repo>/.kalfa/kalfa.toml` and from the same file in each folder down
   * to `here`, `repo` being the current folder by default and `here` being `repo`, with `version` the running app's
   * version and `flags` what the command got for `Cli.flags(Settings.group)`, and stops with the group's
   * `SettingsError` on a fault.
   */
  static readonly layer = (options: {
    readonly version: string;
    readonly repo?: string;
    readonly here?: string;
    readonly flags?: SettingGroup.FlagValues<typeof Settings.all>;
  }): Layer.Layer<Records, SettingGroup.SettingsError, FileSystem.FileSystem | Path.Path> =>
    Layer.effect(Records, make(options.repo ?? ".")).pipe(
      Layer.provide(SettingGroup.layer(Settings.group, options)),
    );
}
