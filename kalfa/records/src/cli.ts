/**
 * `./cli`: the `records` subcommand that `kalfa` finds through this package's `kalfa.cli` field:
 *
 *   kalfa records                         the record kinds, one line each: name, folder or globs, prompt
 *   kalfa records <kind>                  the kind's prompt, then one line per record: path, summary
 *   kalfa records list <kind>             the kind's record lines, without the prompt
 *   kalfa records search <wording>...     the records the wordings are found in, by kind, then the deleted ones
 *
 * The listing verbs read the kinds through the Records service, started from the repo's `.kalfa/kalfa.toml` and from the
 * one in each folder down to the folder `kalfa` ran in, and print through `Console`. A record with no summary, a kind
 * whose folder is not there and a name no kind has are each reported through Diagnostics as an error. They never ask
 * git. `search` also reads the private kinds of the user file for this repo, and asks git, through `History`, for the
 * repo's remotes and its deleted records; it reports a kind with no folder, and history git could not give, as a
 * warning, so a search on settings that load never fails. No verb prints a diagnostic itself or fails for one: `kalfa`
 * prints each report and ends 1 when one is an error.
 */
import * as Subcommand from "@kalfa/cli/Subcommand";
import type { SettingGroup } from "@kalfa/config";
import * as Cli from "@kalfa/config/Cli";
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import {
  Array as Arr,
  Config,
  Console,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Result,
  Schema,
} from "effect";
import { Argument, Command } from "effect/cli";

import pkg from "../package.json" with { type: "json" };
import { History } from "./History.ts";
import {
  deletedLine,
  escape,
  headingLine,
  hitLine,
  kindLine,
  moreLine,
  recordLine,
} from "./Listing.ts";
import type { RecordKind } from "./RecordKind.ts";
import { Records, type Searched } from "./Records.ts";
import * as Search from "./Search.ts";
import * as Settings from "./Settings.ts";

const NoSummary = Diagnostic.make("records/no-summary", {
  explain:
    "A record has no summary. A record's summary is its one line in its kind's list, so an agent can pick a record without opening it. It comes from the frontmatter value its kind names in `.kalfa/kalfa.toml`, or, when the kind names none, from the record's first level-one heading. `kalfa records <kind>` reports it for that kind's records.",
});

const NoFolder = Diagnostic.make("records/no-folder", {
  explain:
    "A record kind's folder, the `path` its `[[records.kinds]]` block names in `.kalfa/kalfa.toml`, is not there, or names a file. Its kind can hold no record until the folder is made, or the block names the folder its records are in.",
});

const NoHistory = Diagnostic.make("records/no-history", {
  explain:
    "`kalfa records search` could not ask git something it needed: git did not start, or did not answer. With no remotes it cannot tell which of your private kinds are for this repo, so it leaves them out. With no deleted files, from this repo or a private kind's, it leaves out its deleted group. The message names what was left out. The search still lists every other record it found. A warning: it never fails the search.",
});

const UnknownKindCode = Diagnostic.make("records/unknown-kind", {
  explain:
    "`kalfa records <kind>` was given a name no record kind has. The names are the `name` of each `[[records.kinds]]` block in `.kalfa/kalfa.toml`, matched exactly, case too; `kalfa records` lists them.",
});

/**
 * Where a report points, and what its message adds. A path `Diagnostic.Place` refuses, such as one that holds a `\`,
 * points at the whole repo instead and the message names the path, so the report is still made.
 */
const at = (path: string): { readonly place: Diagnostic.Place; readonly named: string } => {
  const place = { _tag: "repo" as const, path };

  return Schema.is(Diagnostic.Place)(place)
    ? { place, named: "" }
    : { place: { _tag: "repo", path: "." }, named: ` (in \`${path}\`)` };
};

/** The kinds' names, for a hint: each in backticks, joined with commas. */
const named = (kinds: ReadonlyArray<RecordKind>) =>
  kinds.map((kind) => `\`${kind.name}\``).join(", ");

/** Reports a name no kind has, at the whole repo, since no file is wrong. */
const unknown = (name: string, kinds: ReadonlyArray<RecordKind>) =>
  Diagnostics.report(UnknownKindCode, {
    severity: "error",
    message: `No record kind is named \`${name}\`.`,
    place: { _tag: "repo", path: "." },
    hint:
      kinds.length === 0
        ? "This repo names no record kinds: add a `[[records.kinds]]` block to `.kalfa/kalfa.toml`."
        : `The kinds are ${named(kinds)}.`,
  });

/** True when the folder is there and is a folder. A path that is not there, or names a file, is not. */
const hasFolder = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  return yield* fs.stat(path.resolve(folder)).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
    Effect.orDie,
  );
});

/** Where a kind reads its records' summaries, for a report's message and hint. */
const source = (kind: RecordKind) =>
  Option.match(kind.summary, {
    onNone: () => ({
      message: "its kind reads it from the first level-one heading",
      hint: "Start the record with a `# ` heading that says in one line what it is.",
    }),
    onSome: (field) => ({
      message: `its kind reads it from the frontmatter field \`${field}\``,
      hint: `Add a \`${field}\` field to its frontmatter that says in one line what the record is.`,
    }),
  });

/** `records`: one line per kind, in the settings file's order. */
const showKinds = Effect.gen(function* () {
  const records = yield* Records;

  yield* Effect.forEach(yield* records.kinds, (kind) => Console.log(kindLine(kind)), {
    discard: true,
  });
});

/**
 * `records <kind>`: the kind's prompt, then its records in path order, then a report for each one with no summary.
 * `records list <kind>` is the same without the prompt.
 */
const showKind = Effect.fnUntraced(function* (name: string, prompt: boolean) {
  const records = yield* Records;
  const kinds = yield* records.kinds;
  const kind = kinds.find((each) => each.name === name);

  if (kind === undefined) {
    return yield* unknown(name, kinds);
  }

  // A globs kind has no folder to check: no file matching is an empty list.
  const missing = yield* Option.match(kind.folder, {
    onNone: () => Effect.succeedNone,
    onSome: (folder) =>
      Effect.map(hasFolder(folder), (there) => (there ? Option.none() : Option.some(folder))),
  });

  if (prompt) {
    yield* Console.log(escape(kind.prompt));
  }

  if (Option.isSome(missing)) {
    return yield* Diagnostics.report(NoFolder, {
      severity: "error",
      message: `The folder of the record kind \`${kind.name}\` is not there, or is a file.`,
      // A kind's folder ends in `/`, which a place does not.
      place: at(missing.value.slice(0, -1)).place,
      hint: "Make the folder, or name the folder its records are in as the kind's `path` in `.kalfa/kalfa.toml`.",
    });
  }

  // The name is one of `kinds`, so `list` cannot answer UnknownKind.
  const listed = yield* records.list(kind.name).pipe(Effect.orDie);
  const { message, hint } = source(kind);

  yield* Effect.forEach(listed, (record) => Console.log(recordLine(record)), { discard: true });
  yield* Effect.forEach(
    listed.filter((record) => Option.isNone(record.summary)),
    (record) => {
      const { place, named: path } = at(record.path);

      return Diagnostics.report(NoSummary, {
        severity: "error",
        message: `The record has no summary: ${message}${path}.`,
        place,
        hint,
      });
    },
    { discard: true },
  );
});

/**
 * The Records service for the listing verbs, on the folders `kalfa` gives every subcommand: the repo's root, which
 * resolves a relative path, and the folder it ran in, from which Records reads each nested settings file down to it.
 * Started with Records' own version, since `kalfa` hands a subcommand no version of its own.
 */
const recordsLayer = (
  flags?: SettingGroup.FlagValues<typeof Settings.all>,
): Layer.Layer<
  Records,
  SettingGroup.SettingsError,
  FileSystem.FileSystem | Path.Path | Subcommand.Folders
> =>
  Layer.unwrap(
    Effect.map(Subcommand.Folders, ({ root, here }) =>
      Records.layer({
        version: pkg.version,
        repo: root,
        here,
        ...(flags === undefined ? {} : { flags }),
      }),
    ),
  );

/** `records list <kind>`: the kind's record lines, as `records <kind>` prints them after its prompt. */
const list = Command.make(
  "list",
  {
    kind: Argument.String("kind").pipe(
      Argument.withDescription("A record kind's name: prints its record lines, without its prompt"),
    ),
  },
  ({ kind }) => showKind(kind, false).pipe(Effect.provide(recordsLayer())),
).pipe(Command.withDescription("One kind's record lines, without the prompt line"));

/** The deleted group's heading: two words, so no kind name can be it. */
const DELETED = "deleted records";

/**
 * A folder as a person reads it: `~/...` when under home, else as it is. `homes` is home as `HOME` names it and its real
 * path: git names a repo's top by its real path, so a home reached through a link is matched by the folder it points to.
 */
const shownFolder = (folder: string, homes: ReadonlyArray<string>): string => {
  const home = homes.find((at) => folder === at || folder.startsWith(`${at}/`));

  return home === undefined ? folder : `~${folder.slice(home.length)}`;
};

/** What a search left out because git could not answer, as a message says it. */
const leftOutText = (privateKinds: boolean, deleted: boolean): string =>
  privateKinds && deleted
    ? "your private kinds and its deleted records"
    : privateKinds
      ? "your private kinds, since it could not tell which are for this repo"
      : "its deleted records";

/** Reports a searched kind whose folder, `folder` as written, is not there, as a warning: a search goes on. */
const missingFolder = (kind: RecordKind, folder: string) => {
  const bare = folder.slice(0, -1);
  const place: Diagnostic.Place = bare.startsWith("~/")
    ? Diagnostic.Place.cases.home.make({ path: bare })
    : at(bare).place;

  return Diagnostics.report(NoFolder, {
    severity: "warning",
    message: `The folder of the record kind \`${kind.name}\` is not there, or is a file, so the search read none of its records.`,
    place,
    hint: "Make the folder, or name the folder its records are in as the kind's `path`.",
  });
};

/** One deleted line to print, from the root's repo or another top. */
interface GoneLine {
  readonly path: string;
  readonly commit: string;
  readonly show: string;
}

/** Prints one group: its heading, at most `max` lines, then how many were left out. */
const printGroup = (name: string, lines: ReadonlyArray<string>, max: number) =>
  Effect.gen(function* () {
    const { shown, more } = Search.cut(lines, max);

    yield* Console.log(headingLine(name));
    yield* Effect.forEach(shown, (line) => Console.log(line), { discard: true });

    if (more > 0) {
      yield* Console.log(moreLine(more));
    }
  });

/** `records search <wording>...`: each kind's hits, then the deleted records whose path holds a wording. */
const runSearch = Effect.fnUntraced(function* (wordings: ReadonlyArray<Search.Wording>) {
  const { root } = yield* Subcommand.Folders;
  const records = yield* Records;
  const history = yield* History;
  const values = records.searching;
  const fs = yield* FileSystem.FileSystem;
  const home = yield* Config.option(Config.String("HOME")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  // Home as `HOME` names it, and its real path, which git names a top by when home is reached through a link.
  const homes = Option.isNone(home)
    ? []
    : Arr.dedupe([
        home.value,
        yield* fs.realPath(home.value).pipe(Effect.orElseSucceed(() => home.value)),
      ]);
  const folded = Search.folded(wordings);
  const nothing = Effect.succeed(Result.succeed<ReadonlyArray<never>>([]));

  // The root's remotes, then the reads, while git lists the root's deletions.
  const [{ found, remotesRead }, rootGone] = yield* Effect.all(
    [
      // The remotes only tell which private kinds are this repo's: with none named, git is not asked.
      (values.privateKinds ? Effect.result(history.remotes(root)) : nothing).pipe(
        Effect.flatMap((remotes) =>
          records
            .search(
              wordings,
              Result.getOrElse(remotes, () => []),
            )
            .pipe(
              Effect.map((searched) => ({
                found: searched,
                remotesRead: Result.isSuccess(remotes),
              })),
            ),
        ),
      ),
      values.deleted ? Effect.result(history.deleted(root)) : nothing,
    ],
    { concurrency: 2 },
  );

  // Each private kind's repo, once, then its deletions: the root's repo is read already.
  const privateFolders = found.filter(
    ({ kind, there }) => there && Option.exists(kind.folder, (folder) => folder.startsWith("~/")),
  );
  const tops = values.deleted
    ? yield* Effect.forEach(privateFolders, ({ folder }) => Effect.result(history.top(folder)), {
        concurrency: "unbounded",
      })
    : [];
  const others = Arr.dedupe(
    tops.flatMap((top) => (Result.isSuccess(top) ? Option.toArray(top.success) : [])),
  ).filter((top) => top !== root);
  const otherGone = yield* Effect.forEach(
    others,
    (top) => Effect.result(history.deleted(top)).pipe(Effect.map((gone) => ({ top, gone }))),
    { concurrency: "unbounded" },
  );

  // What git's failures left out: the private kinds when the remotes failed, and the deleted group when any read it
  // needs failed. A private kind's deleted records cannot be known without its kind, so failed remotes take both.
  const privateOut = !remotesRead;
  const deletedOut =
    values.deleted &&
    (privateOut ||
      Result.isFailure(rootGone) ||
      !tops.every(Result.isSuccess) ||
      !otherGone.every(({ gone }) => Result.isSuccess(gone)));

  const kept = (path: string) =>
    Search.holds(path, folded) && !Search.leftOut(path, values.leftOut);
  const gone: ReadonlyArray<GoneLine> =
    values.deleted && !deletedOut
      ? [
          ...Result.getOrElse(rootGone, () => [])
            .filter(({ path }) => kept(path))
            .map(({ path, commit }) => ({ path, commit, show: `git show ${commit}^:${path}` })),
          ...otherGone.flatMap(({ top, gone: list }) => {
            const shown = shownFolder(top, homes);

            return Result.getOrElse(list, () => [])
              .filter(({ path }) => kept(path))
              .map(({ path, commit }) => ({
                path: `${shown}/${path}`,
                commit,
                show: `git -C ${shown} show ${commit}^:${path}`,
              }));
          }),
        ]
      : [];

  yield* Effect.forEach(
    found.filter(({ hits }) => hits.length > 0),
    ({ kind, hits }: Searched) => printGroup(kind.name, hits.map(hitLine), values.lines),
    { discard: true },
  );

  if (gone.length > 0) {
    yield* printGroup(
      DELETED,
      gone.map(({ path, commit, show }) => deletedLine(path, commit, show)),
      values.lines,
    );
  }

  // Only a folder kind can be missing its folder: a globs kind is always there.
  yield* Effect.forEach(
    found.flatMap(({ kind, there }) =>
      there ? [] : Option.toArray(Option.map(kind.folder, (folder) => ({ kind, folder }))),
    ),
    ({ kind, folder }) => missingFolder(kind, folder),
    { discard: true },
  );

  if (privateOut || deletedOut) {
    yield* Diagnostics.report(NoHistory, {
      severity: "warning",
      message: `Git could not be read, so the search left out ${leftOutText(privateOut, deletedOut)}.`,
      place: { _tag: "repo", path: "." },
      hint: deletedOut
        ? "Check that git runs here, then search again; `--search.deleted false` skips the deleted records."
        : "Check that git runs here and this repo has a remote, then search again.",
    });
  }
});

/** `records search <wording>...`. */
const search = Command.make(
  "search",
  {
    wordings: Argument.String("wording").pipe(
      Argument.withSchema(Search.Wording),
      Argument.atLeast(1),
      Argument.withDescription(
        "Plain text to find, case ignored. A record is listed when its path or text holds any wording",
      ),
    ),
    settings: Cli.flags(Settings.group),
  },
  ({ wordings, settings }) => runSearch(wordings).pipe(Effect.provide(recordsLayer(settings))),
).pipe(
  Command.withDescription(
    "Find the records whose path or text holds a wording, by kind, then the deleted records whose path holds one",
  ),
);

/**
 * The `records` command: the repo's record kinds, one kind's records, and a search of them.
 *
 * @category utils
 */
export const records = Command.make(
  "records",
  {
    kind: Argument.String("kind").pipe(
      Argument.withDescription("A record kind's name: lists its records. Every kind when left out"),
      Argument.optional,
    ),
  },
  ({ kind }) =>
    Option.match(kind, { onNone: () => showKinds, onSome: (name) => showKind(name, true) }).pipe(
      Effect.provide(recordsLayer()),
    ),
).pipe(
  Command.withDescription("The repo's record kinds, one kind's records, and a search of them"),
  Command.withSubcommands([list, search]),
);

/**
 * The `records` subcommand for `kalfa`, with the history read through `git log`. Only `search` reads the history, and
 * each verb starts the Records service itself, so a broken `[records]` table stops only the verb that reads it.
 *
 * @category utils
 */
export const subcommand = Subcommand.make(records, {
  layer: History.layer,
  diagnostics: [NoHistory, NoSummary, NoFolder, UnknownKindCode],
});
