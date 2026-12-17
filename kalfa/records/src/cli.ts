/**
 * `./cli`: the `records` subcommand that `kalfa` finds through this package's `kalfa.cli` field:
 *
 *   kalfa records                         the record kinds, one line each: name, folder, prompt
 *   kalfa records <kind>                  the kind's prompt, then one line per record: path, summary
 *   kalfa records list <kind>             the kind's record lines, without the prompt
 *   kalfa records search <wording>...     the records the wordings are found in, by kind, then the deleted ones
 *   kalfa records check [map|runbook]     the checks on our records
 *
 * The listing verbs read the kinds through the Records service, started from the repo's `.kalfa/kalfa.toml` and from the
 * one in each folder down to the folder `kalfa` ran in, and print through `Console`. A record with no summary, a kind
 * whose folder is not there and a name no kind has are each reported through Diagnostics as an error. They never ask
 * git. `search` also reads the private kinds of the user file for this repo, and asks git, through `History`, for the
 * repo's remotes and its deleted records; it reports a kind with no folder, and history git could not give, as a
 * warning, so a search on settings that load never fails. `check` runs the map check, or the one named, in the folder it is run in
 * (the repo's root), and reads no settings. The runbook check runs only by its name. Each finding is reported through
 * Diagnostics, in path order, then line order: a runbook finding is an error and a map finding a warning. No verb
 * prints a diagnostic itself or fails for one: `kalfa` prints each report and ends 1 when one is an error.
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
import type { Finding } from "./Finding.ts";
import { Finding as Findings, type RunbookRule } from "./Finding.ts";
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
import * as MapSize from "./MapSize.ts";
import type { RecordKind } from "./RecordKind.ts";
import { Records, type Searched } from "./Records.ts";
import * as Runbooks from "./Runbooks.ts";
import * as Search from "./Search.ts";
import * as Settings from "./Settings.ts";
import { Tracked } from "./Tracked.ts";

const MapTooLong = Diagnostic.make("records/map-too-long", {
  explain:
    "An `AGENTS.md`, at the root or one folder down, has more than 200 lines. Claude Code's memory guide says to keep each such file under 200 lines (https://code.claude.com/docs/en/memory), and a short map is followed better. A warning: it never fails the check.",
});

const NoSummary = Diagnostic.make("records/no-summary", {
  explain:
    "A record has no summary. A record's summary is its one line in its kind's list, so an agent can pick a record without opening it. It comes from the frontmatter value its kind names in `.kalfa/kalfa.toml`, or, when the kind names none, from the record's first level-one heading. `kalfa records <kind>` reports it for that kind's records, and `kalfa records check runbook` for a runbook in `.kalfa/runbooks/` with no `summary` in its frontmatter.",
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

const MissingHeading = Diagnostic.make("records/missing-heading", {
  explain:
    "A sev runbook, `.kalfa/runbooks/sev-*.md`, lacks one of its five level-two headings: Trigger, Roles, Steps, Exit and Comms.",
});

const UnlinkedRunbook = Diagnostic.make("records/unlinked-runbook", {
  explain:
    "The sev skill, `.agents/skills/sev/SKILL.md`, does not link this sev runbook, so no one is led to it.",
});

const DanglingLink = Diagnostic.make("records/dangling-link", {
  explain: "The sev skill links a sev runbook that is not a tracked file.",
});

/** Each runbook rule's code, and its message (without the closing period) and hint. */
const RULES = {
  summary: {
    code: NoSummary,
    message: () => "The runbook has no `summary` in its frontmatter",
    hint: "Add a `summary` that says in one line what happened and when to open this file.",
  },
  heading: {
    code: MissingHeading,
    message: (raw: string) => `The sev runbook has no \`## ${raw}\` heading`,
    hint: "Give it Trigger, Roles, Steps, Exit and Comms, each a level-two heading.",
  },
  unlinked: {
    code: UnlinkedRunbook,
    message: () => "The sev skill does not link this runbook",
    hint: "Add it to the list in `.agents/skills/sev/SKILL.md`.",
  },
  dangling: {
    code: DanglingLink,
    message: (raw: string) => `The sev skill links \`${raw}\`, which is no tracked runbook`,
    hint: "Link a runbook that is there, or write the one it names.",
  },
} as const satisfies Record<typeof RunbookRule.Type, unknown>;

/** The checks, in the order `check` runs them. */
const NAMES = ["map", "runbook"] as const;

/** The checks a bare `check` runs. The runbook check runs by its name. */
const ALL = ["map"] as const;

const checks = {
  map: MapSize.check,
  runbook: Runbooks.check,
} as const;

/**
 * Where a finding points, and what its message adds. A path `Diagnostic.Place` refuses, such as one that holds a `\`,
 * points at the whole repo instead and the message names the path, so the report is still made.
 */
const at = (
  path: string,
  line?: number,
): { readonly place: Diagnostic.Place; readonly named: string } => {
  const place =
    line === undefined ? { _tag: "repo" as const, path } : { _tag: "repo" as const, path, line };

  return Schema.is(Diagnostic.Place)(place)
    ? { place, named: "" }
    : { place: { _tag: "repo", path: "." }, named: ` (in \`${path}\`)` };
};

/** Reports one finding: a map finding as a warning, a runbook finding as an error. */
const report = (finding: Finding) =>
  Findings.match(finding, {
    map: ({ path, lines, max }) => {
      const { place, named } = at(path);

      return Diagnostics.report(MapTooLong, {
        severity: "warning",
        message: `The map has ${lines} lines, over ${max}${named}.`,
        place,
        hint: "Move text to its home until the map fits: a shorter map is followed better.",
      });
    },
    runbook: ({ path, line, rule, raw }) => {
      const { place, named } = at(path, line);
      const { code, message, hint } = RULES[rule];

      return Diagnostics.report(code, {
        severity: "error",
        message: `${message(raw)}${named}.`,
        place,
        hint,
      });
    },
  });

/** Path order: the place a finding starts at, then its line. A map finding has no line. */
const place = (finding: Finding) =>
  Findings.match(finding, {
    map: ({ path }) => [path, 0] as const,
    runbook: ({ path, line }) => [path, line] as const,
  });

const order = (a: Finding, b: Finding) => {
  const [pathA, lineA] = place(a);
  const [pathB, lineB] = place(b);

  return pathA < pathB ? -1 : pathA > pathB ? 1 : lineA - lineB;
};

const check = Command.make(
  "check",
  {
    name: Argument.Literals("name", NAMES).pipe(
      Argument.withDescription("One check to run: map or runbook. The map when left out"),
      Argument.optional,
    ),
  },
  Effect.fnUntraced(function* ({ name }) {
    const path = yield* Path.Path;
    const root = path.resolve();
    const chosen = Option.match(name, { onNone: () => ALL, onSome: (one) => [one] });
    const found = (yield* Effect.forEach(chosen, (each) => checks[each](root), { concurrency: 1 }))
      .flat()
      .sort(order);

    yield* Effect.forEach(found, report, { discard: true });
  }),
).pipe(Command.withDescription("Check the instruction files' size; the runbooks by name"));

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

/** True when the kind's folder is there and is a folder. A path that is not there, or names a file, is not. */
const hasFolder = Effect.fnUntraced(function* (kind: RecordKind) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  return yield* fs.stat(path.resolve(kind.path)).pipe(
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

  const there = yield* hasFolder(kind);

  if (prompt) {
    yield* Console.log(escape(kind.prompt));
  }

  if (!there) {
    return yield* Diagnostics.report(NoFolder, {
      severity: "error",
      message: `The folder of the record kind \`${kind.name}\` is not there, or is a file.`,
      // A kind's folder ends in `/`, which a place does not.
      place: at(kind.path.slice(0, -1)).place,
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

/** Reports a searched kind whose folder is not there, as a warning: a search goes on. */
const missingFolder = (kind: RecordKind) => {
  const bare = kind.path.slice(0, -1);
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
  const privateFolders = found.filter(({ kind, there }) => there && kind.path.startsWith("~/"));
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

  yield* Effect.forEach(
    found.filter(({ there }) => !there),
    ({ kind }) => missingFolder(kind),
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
 * The `records` command: the repo's record kinds, one kind's records, and the checks on our records.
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
  Command.withDescription(
    "The repo's record kinds, one kind's records, and the checks on our records",
  ),
  Command.withSubcommands([check, list, search]),
);

/**
 * The `records` subcommand for `kalfa`, with the tracked files read through `git ls-files` and the history through
 * `git log`. Only `check` reads the tracked files and only `search` the history, and the listing verbs and `search`
 * start the Records service themselves, so a broken `[records]` table never stops `check`.
 *
 * @category utils
 */
export const subcommand = Subcommand.make(records, {
  layer: Layer.mergeAll(Tracked.layer, History.layer),
  diagnostics: [
    NoHistory,
    MapTooLong,
    NoSummary,
    MissingHeading,
    UnlinkedRunbook,
    DanglingLink,
    NoFolder,
    UnknownKindCode,
  ],
});
