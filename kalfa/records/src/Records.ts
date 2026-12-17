/**
 * The Records service: the repo's record kinds, each kind's records with their summaries, and the records a search's
 * wordings are found in, read from disk.
 *
 * **Details**
 *
 * The kinds come from Records' settings, `records.kinds` in the repo's `.kalfa/kalfa.toml` and, for a search only, the
 * private kinds of `records.repos` in the user file, read once when the layer starts. A repo kind's records are found by
 * one walk from the repo root that skips `.git` and what the root `.gitignore` ignores, read through `FileSystem`, never
 * git: a search is handed the repo's remotes, it does not ask git for them. A private kind's records are found by a walk
 * of its own folder under home, with no ignore file. Each call runs in its own span, `records.kinds`, `records.list` or `records.search`, and no file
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
  PathFilter,
  IgnoreFile,
  Schema,
} from "effect";

import { type Files, RecordKind, Summary } from "./RecordKind.ts";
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
  /** The kind's folder on disk, an absolute path: the repo root for a globs kind. */
  readonly folder: string;
  /** Whether the folder is there and is a folder: always, for a globs kind. */
  readonly there: boolean;
  readonly hits: ReadonlyArray<Search.Hit>;
}

/** One record a search found: the file to read, and its path as a hit shows it. */
interface Found {
  readonly file: string;
  readonly shown: string;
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

/** A file's text, or none when it is not there. Any other fault is a defect. */
const readIfThere = (fs: FileSystem.FileSystem, file: string) =>
  fs.readFileString(file).pipe(
    Effect.asSome,
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
    Effect.orDie,
  );

/**
 * What a walk from the repo root skips: `.git`, a folder or a worktree's `.git` file, and what the root `.gitignore`
 * ignores, when there is one. Only the root's file is read.
 */
const ignored = (text: Option.Option<string>): PathFilter.PathFilter =>
  PathFilter.concat(
    PathFilter.make([PathFilter.exclude(".git")]),
    Option.match(text, {
      onNone: () => PathFilter.empty,
      // @effect-diagnostics-next-line experimentalApiUsage:off -- Effect's own gitignore reader, at the lockfile's version; laws L3 and L4 of ticket 3668 hold what it skips
      onSome: (rules) => IgnoreFile.gitignore(rules),
    }),
  );

/** Which files a kind from the settings names: its folder, or its globs, the one of the two it writes. */
const filesOf = (kind: Settings.KindSetting): Files =>
  kind.files === undefined
    ? { _tag: "folder", path: Settings.KindPath.make(kind.path) }
    : { _tag: "globs", globs: kind.files };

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
          files: filesOf(kind),
          prompt: kind.prompt,
          summary: Option.fromUndefinedOr(kind.summary),
        }),
    );

    /**
     * A repo kind's records, as paths from the root: one walk from the root, which skips what `ignored` names. A folder
     * that is not there, or is a file, holds no record: the walk gives none.
     */
    const walkRepo = (kind: RecordKind) =>
      Effect.gen(function* () {
        const text = yield* readIfThere(fs, path.join(repo, ".gitignore"));

        return yield* walk
          .glob(PathFilter.restrict(kind.select, ignored(text)), { root: repo })
          .pipe(Effect.orDie);
      });

    /** The private kinds of every entry whose remote names one of `remotes`, in the user file's order. */
    const privateKinds = (remotes: ReadonlyArray<string>) =>
      settings.repos
        .filter((entry) => remotes.some((remote) => Search.sameRepo(entry.remote, remote)))
        .flatMap((entry) =>
          entry.kinds.map(
            (kind) =>
              new RecordKind({
                name: kind.name,
                files: { _tag: "folder", path: Settings.HomePath.make(kind.path) },
                prompt: kind.prompt,
                summary: Option.fromUndefinedOr(kind.summary),
              }),
          ),
        );

    /**
     * Where a searched kind's records are: its folder, whether it is there, and each record. A repo kind's records come
     * from the one walk from the root and show their root paths; a globs kind's folder is the root, always there. A
     * private kind's come from a walk of its folder under `HOME` and show the folder as written before them. None for a
     * private kind with no home.
     */
    const searchedFiles = Effect.fnUntraced(function* (kind: RecordKind) {
      const { files } = kind;

      if (files._tag === "folder" && files.path.startsWith("~/")) {
        if (Option.isNone(home)) {
          return Option.none();
        }

        const folder = path.join(home.value, files.path.slice(2));
        const there = yield* isFolder(fs, folder);
        const found = there
          ? yield* walk.glob(RecordKind.folderRecords, { root: folder }).pipe(Effect.orDie)
          : [];

        return Option.some({
          folder,
          there,
          found: found.map((each): Found => ({
            file: path.join(folder, each),
            shown: `${files.path}${each}`,
          })),
        });
      }

      const folder = files._tag === "folder" ? path.join(repo, files.path) : repo;
      const there = files._tag === "globs" || (yield* isFolder(fs, folder));
      const found = there ? yield* walkRepo(kind) : [];

      return Option.some({
        folder,
        there,
        found: found.map((each): Found => ({ file: path.join(repo, each), shown: each })),
      });
    });

    /** One kind's hits: every record whose path, a line break and text hold a wording. */
    const searchKind = Effect.fnUntraced(function* (kind: RecordKind, wordings: Search.Folded) {
      const at = yield* searchedFiles(kind);

      if (Option.isNone(at)) {
        return { kind, folder: "", there: false, hits: [] } satisfies Searched;
      }

      const { folder, there, found } = at.value;

      const hits = yield* Effect.forEach(
        found,
        Effect.fnUntraced(function* ({ file, shown }: Found) {
          const text = yield* readRecord(fs, file);

          if (Option.isNone(text)) {
            return Option.none();
          }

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

      const found = yield* walkRepo(kind);

      const records = yield* Effect.forEach(
        found,
        Effect.fnUntraced(function* (relative: string) {
          const text = yield* readRecord(fs, path.join(repo, relative));

          if (Option.isNone(text)) {
            return Option.none();
          }

          const summary = yield* kind.summarize(text.value);

          return Option.some(new Record({ path: relative, summary }));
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
