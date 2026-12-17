import type * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
// Stand-ins, a model and generators for the laws of `kalfa records search` (ticket 3667,
// .kalfa/quests/records-search-PLAN.md): the repo held in memory (Records.files.test-support.ts), and a `History` stand-in
// that answers from a table, records every call, and fails the calls it is told to. No law here starts git.
//
// The model is written from the plan's calls, never from the code: a wording and a record's searched text (its path, a
// line break, its whole file) are folded with `toLowerCase`, a hit count is the sum of each wording's non-overlapping
// occurrences, and a group is ranked summary hits first, then count high to low, then path in code-unit order.
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Schema,
} from "effect";
import { Command } from "effect/cli";
import { TestConsole } from "effect/testing";

import { HOME_FOLDER, listLayers, yamlQuote } from "./cli.list.test-support.ts";
import { records } from "./cli.ts";
import { Deletion, History, HistoryError } from "./History.ts";
import { type Disk, type KindText, pick, ROOT } from "./Records.files.test-support.ts";

// ---- the History stand-in

/** What git holds for the stand-in to answer from. */
export interface Git {
  /** The root repo's remote URLs. */
  readonly remotes?: ReadonlyArray<string>;
  /** Each folder's git top, by the folder with no last `/`. A folder not named is in no repo. */
  readonly tops?: Readonly<Record<string, string>>;
  /** Each top's deletions, newest first, one per path, as `History.deleted` promises. A top not named has none. */
  readonly deleted?: Readonly<Record<string, ReadonlyArray<Deletion>>>;
  /** The calls that fail with a `HistoryError`. */
  readonly fails?: ReadonlyArray<"top" | "remotes" | "deleted">;
}

/** Every call the stand-in was asked, by method, with its folder. */
export interface Calls {
  readonly top: Array<string>;
  readonly remotes: Array<string>;
  readonly deleted: Array<string>;
}

const bare = (folder: string) =>
  folder.length > 1 && folder.endsWith("/") ? folder.slice(0, -1) : folder;

/** A `History` that answers from `git` and writes each call into the `Calls` it gives back. */
export const standIn = (git: Git) => {
  const calls: Calls = { top: [], remotes: [], deleted: [] };
  const fails = (call: "top" | "remotes" | "deleted") => (git.fails ?? []).includes(call);
  const failure = (call: string) => new HistoryError({ message: `git ${call} exited with 128` });

  const layer = Layer.succeed(History)(
    History.of({
      top: (folder) =>
        Effect.suspend(() => {
          calls.top.push(bare(folder));

          if (fails("top")) {
            return Effect.fail(failure("rev-parse"));
          }

          const top = git.tops?.[bare(folder)];

          return Effect.succeed(top === undefined ? Option.none() : Option.some(top));
        }),
      remotes: (top) =>
        Effect.suspend(() => {
          calls.remotes.push(bare(top));

          return fails("remotes")
            ? Effect.fail(failure("config"))
            : Effect.succeed(bare(top) === ROOT ? (git.remotes ?? []) : []);
        }),
      deleted: (top) =>
        Effect.suspend(() => {
          calls.deleted.push(bare(top));

          return fails("deleted")
            ? Effect.fail(failure("log"))
            : Effect.succeed(git.deleted?.[bare(top)] ?? []);
        }),
    }),
  );

  return { layer, calls };
};

// ---- running the command

/** A report without its words: its code, severity and place. */
export const shape = ({ code, severity, place }: Diagnostic.Reported) => ({
  code,
  severity,
  place,
});

/**
 * Runs `records ...args` on a disk with a `History` and the variables given: its exit, the lines it wrote, and what it
 * reported. A line holding a raw line break counts as two, so a field that breaks its line is seen.
 */
export const run = (
  args: ReadonlyArray<string>,
  disk: Disk,
  history: Layer.Layer<History>,
  env: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    const logs = (yield* TestConsole.logLines).length;

    const { exit, reported } = yield* Effect.gen(function* () {
      const exit = yield* Effect.exit(Command.runWith(records, { version: "0.0.0" })(args));

      return { exit, reported: yield* TestDiagnostics.reported };
    }).pipe(
      Effect.provide(Layer.merge(listLayers(disk, ROOT, { history, env }), TestDiagnostics.layer)),
    );

    const printed = (yield* TestConsole.logLines)
      .slice(logs)
      .flatMap((line) => String(line).split(/\r\n|\n|\r/u));

    return { exit, printed, reported };
  });

/** Every error tag in a run's failure, the errors effect/cli wraps in its help included. */
export const tags = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<string> =>
  Exit.isFailure(exit)
    ? exit.cause.reasons.flatMap((reason) => {
        const stop = Cause.isFailReason(reason)
          ? reason.error
          : Cause.isDieReason(reason)
            ? reason.defect
            : undefined;
        const inner: ReadonlyArray<unknown> =
          Predicate.hasProperty(stop, "errors") && Array.isArray(stop.errors) ? stop.errors : [];

        return [stop, ...inner].flatMap((each) =>
          Predicate.hasProperty(each, "_tag") && Predicate.isString(each._tag) ? [each._tag] : [],
        );
      })
    : [];

/** The first error a run failed with, for its message. */
export const failure = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

/** One group of a search's output: its heading line, its lines split into fields, and its `N more` count. */
export interface Printed {
  readonly heading: string;
  readonly lines: ReadonlyArray<ReadonlyArray<string>>;
  readonly more: number;
}

/** Undoes the listing's escape of one field: JSON's escapes, a raw `"` escaped first. */
const unescape = (field: string): string => JSON.parse(`"${field.replaceAll('"', '\\"')}"`);

const MORE = /^(\d+) more$/u;

/** A search's lines read back into groups. A line before any heading is a fault, kept under an empty heading. */
export const groups = (printed: ReadonlyArray<string>): ReadonlyArray<Printed> => {
  const found: Array<{ heading: string; lines: Array<ReadonlyArray<string>>; more: number }> = [];

  for (const line of printed) {
    const more = MORE.exec(line);

    if (line.startsWith("[") && line.endsWith("]") && !line.includes("\t")) {
      found.push({ heading: line, lines: [], more: 0 });
    } else {
      if (found.length === 0) {
        found.push({ heading: "", lines: [], more: 0 });
      }

      const last = Arr.lastNonEmpty(found as Arr.NonEmptyArray<(typeof found)[number]>);

      if (more === null) {
        last.lines.push(line.split("\t").map(unescape));
      } else {
        last.more = Number(more[1]);
      }
    }
  }

  return found;
};

// ---- the model

export const fold = (text: string) => text.toLowerCase();

/** How many times `wording` occurs in `text`, none overlapping, both as given. */
export const occurrences = (text: string, wording: string): number => {
  let count = 0;

  for (let at = text.indexOf(wording); at !== -1; at = text.indexOf(wording, at + wording.length)) {
    count += 1;
  }

  return count;
};

/** A record's hit count: the sum over the wordings of its occurrences in the folded path, line break and text. */
export const countOf = (path: string, text: string, wordings: ReadonlyArray<string>) => {
  const searched = fold(`${path}\n${text}`);

  return wordings.reduce((sum, wording) => sum + occurrences(searched, fold(wording)), 0);
};

/** Whether a text holds some wording, case folded. */
export const holds = (text: string, wordings: ReadonlyArray<string>) =>
  wordings.some((wording) => fold(text).includes(fold(wording)));

/** One record the model expects in a kind's group. */
export interface Expected {
  readonly path: string;
  readonly count: number;
  readonly summary: string;
  readonly named: boolean;
}

const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The plan's order (C3): summary hits first, then count high to low, then path. */
export const ranked = (hits: ReadonlyArray<Expected>): ReadonlyArray<Expected> =>
  hits.toSorted(
    (a, b) => Number(b.named) - Number(a.named) || b.count - a.count || byCodeUnits(a.path, b.path),
  );

// ---- record text and generators

/** The wordings a law draws from: plain words, a phrase, non-ASCII letters, regex characters, and one that overlaps itself. */
export const WORDINGS = [
  "notes",
  "tea",
  "shelf",
  "order",
  "drafts",
  "tea shelf",
  "çay",
  "Ünlü",
  "a.b",
  "x*",
  "[y]",
  "(z)",
  "a\\b",
  "xx",
] as const;

/** Words a heading summary may hold: none that Markdown reads as markup. */
const PLAIN = ["notes", "tea", "shelf", "order", "drafts", "çay", "Ünlü", "a.b", "plain"] as const;

/**
 * Text that a regex built from a wording would match and the wording itself does not, and `xxx`, where `xx` occurs once
 * without overlap and twice with it.
 */
const DECOYS = [
  "axb",
  "xx",
  "xxx",
  "y",
  "z",
  "ab",
  "teashelf",
  "cay",
  "unlu",
  "plain",
  "words",
] as const;

/** A word in one of three cases. */
const cased = <const A extends string>(words: ReadonlyArray<A>) =>
  Arbitrary.all({ word: pick(words), how: pick(["lower", "upper", "first"] as const) }).pipe(
    Arbitrary.map(({ word, how }) =>
      how === "lower"
        ? word.toLowerCase()
        : how === "upper"
          ? word.toUpperCase()
          : `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`,
    ),
  );

/** (a) 1 to 3 wordings, each in a random case. */
export const wordings = Arbitrary.array(cased(WORDINGS), { minLength: 1, maxLength: 3 });

/** Some words of the record pool, joined with spaces: maybe empty. */
const words = (pool: ReadonlyArray<string>, maxLength: number) =>
  Arbitrary.array(cased(pool), { maxLength }).pipe(Arbitrary.map((drawn) => drawn.join(" ")));

/** One record as drawn: where words sit in it, and whether it has a summary. */
export interface DrawnRecord {
  readonly stem: string;
  readonly summary: string;
  readonly front: string;
  readonly body: string;
  readonly titled: boolean;
}

const drawnRecord: Arbitrary.Arbitrary<DrawnRecord> = Arbitrary.all({
  stem: pick(["notes", "tea", "shelf", "order", "plain", "çay", "words"] as const),
  summary: Arbitrary.all({ first: pick(PLAIN), rest: words(PLAIN, 3) }).pipe(
    Arbitrary.map(({ first, rest }) => (rest === "" ? first : `${first} ${rest}`)),
  ),
  front: words([...WORDINGS, ...DECOYS], 3),
  body: words([...WORDINGS, ...DECOYS], 8),
  titled: pick([true, true, true, false]),
});

/** A record's file: its words in a frontmatter value, its summary where its kind reads it, then its body. */
export const recordText = (kind: KindText, record: DrawnRecord): string => {
  const front = `tags: ${yamlQuote(record.front)}`;
  const body = `${record.body === "" ? "plain" : record.body}\n`;

  if (kind.summary === undefined) {
    return record.titled
      ? `---\n${front}\n---\n\n# ${record.summary}\n\n${body}`
      : `---\n${front}\n---\n\n${body}`;
  }

  return record.titled
    ? `---\n${front}\n${kind.summary}: ${yamlQuote(record.summary)}\n---\n\n${body}`
    : `---\n${front}\n---\n\n${body}`;
};

/** The kind names a search law draws from: none of them holds a wording, and so neither does any folder. */
const KIND_NAMES = ["alpha", "beta", "gamma", "delta"] as const;

/** One kind as drawn: a heading kind or a field kind, and its records. */
export interface DrawnKind {
  readonly kind: KindText;
  readonly records: ReadonlyArray<DrawnRecord>;
}

/** (b) 0 to 4 kinds in folders `k<n>/`, heading kinds and field kinds, with 0 to 12 records each. */
export const drawnKinds: Arbitrary.Arbitrary<ReadonlyArray<DrawnKind>> = Arbitrary.array(
  Arbitrary.all({
    field: pick([true, false]),
    records: Arbitrary.array(drawnRecord, { maxLength: 12 }),
  }),
  { maxLength: 4 },
).pipe(
  Arbitrary.map((drawn) =>
    drawn.map(({ field, records: list }, n) => ({
      kind: {
        name: Arr.getUnsafe(KIND_NAMES, n),
        path: `k${n}/`,
        prompt: `Kind ${n}.`,
        summary: field ? "summary" : undefined,
      },
      records: list,
    })),
  ),
);

/** A record's path: its kind's folder, its stem, and its place among the kind's records. */
export const recordPath = (kind: KindText, record: DrawnRecord, n: number) =>
  `${kind.path}${record.stem}-${n}.md`;

/** The disk of drawn kinds: their files, the settings text being the caller's. */
export const kindFiles = (drawn: ReadonlyArray<DrawnKind>): Record<string, string> =>
  Object.fromEntries(
    drawn.flatMap(({ kind, records: list }) =>
      list.map((record, n) => [recordPath(kind, record, n), recordText(kind, record)] as const),
    ),
  );

/** What the model expects of one kind's group: every record that holds a wording, ranked. */
export const expectedHits = (
  { kind, records: list }: DrawnKind,
  wordingList: ReadonlyArray<string>,
): ReadonlyArray<Expected> =>
  ranked(
    list.flatMap((record, n) => {
      const path = recordPath(kind, record, n);
      const text = recordText(kind, record);
      const count = countOf(path, text, wordingList);
      const summary = record.titled ? record.summary : "";

      return count === 0
        ? []
        : [{ path, count, summary, named: record.titled && holds(summary, wordingList) }];
    }),
  );

/** A deletion's commit: seven hex digits from a number. */
export const commitOf = (n: number) => n.toString(16).padStart(7, "0").slice(-7);

/** (d) Deleted paths: folders and names from the wording pool and its decoys, some with spaces, tabs or non-ASCII. */
export const deletedPaths = Arbitrary.array(
  Arbitrary.all({
    folder: pick(["old/", ".kalfa/decisions/", "notes/", "a b/", ""] as const),
    name: cased([...WORDINGS, ...DECOYS, "tab\there", "Ünlü ölü"]),
    commit: Arbitrary.schema(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xfffffff })),
    ),
  }),
  { maxLength: 30 },
).pipe(
  Arbitrary.map((drawn) =>
    Arr.dedupeWith(
      drawn.map(
        ({ folder, name, commit }, n) =>
          new Deletion({ path: `${folder}${name}-${n}.md`, commit: commitOf(commit) }),
      ),
      (a, b) => a.path === b.path,
    ),
  ),
);

/** The home folder as `~` names it, with no last `/`. */
export const HOME = HOME_FOLDER;

/** One private kind as the user file writes it. */
export interface PrivateKind {
  readonly name: string;
  readonly path: string;
  readonly prompt: string;
}

/** The user file's `records.repos`: one `[[records.repos]]` block per entry, then its kinds. */
export const reposText = (
  entries: ReadonlyArray<{ readonly remote: string; readonly kinds: ReadonlyArray<PrivateKind> }>,
) =>
  entries
    .map(
      ({ remote, kinds }) =>
        `[[records.repos]]\nremote = ${JSON.stringify(remote)}\n${kinds
          .map(
            (kind) =>
              `\n[[records.repos.kinds]]\nname = ${JSON.stringify(kind.name)}\npath = ${JSON.stringify(kind.path)}\nprompt = ${JSON.stringify(kind.prompt)}\n`,
          )
          .join("")}`,
    )
    .join("\n");

/** (f) One repo's parts, and the spellings a remote of it may have. */
export interface RepoName {
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
}

export const repoNames: Arbitrary.Arbitrary<RepoName> = Arbitrary.all({
  host: pick(["github.com", "GitHub.com", "git.example.org", "GITLAB.COM"] as const),
  owner: pick(["kamp-us", "me", "Team"] as const),
  repo: pick(["tea-fabrika", "notes", "Shelf"] as const),
});

export const SPELLINGS = [
  "bare",
  "https",
  "https .git",
  "https /",
  "scp",
  "ssh",
  "ssh .git",
] as const;

/** One spelling of a repo's remote. The host's case is the repo's; a law draws it mixed. */
export const spell = ({ host, owner, repo }: RepoName, how: (typeof SPELLINGS)[number]) => {
  switch (how) {
    case "bare":
      return `${host}/${owner}/${repo}`;
    case "https":
      return `https://${host}/${owner}/${repo}`;
    case "https .git":
      return `https://${host}/${owner}/${repo}.git`;
    case "https /":
      return `https://${host}/${owner}/${repo}/`;
    case "scp":
      return `git@${host}:${owner}/${repo}.git`;
    case "ssh":
      return `ssh://git@${host}/${owner}/${repo}`;
    case "ssh .git":
      return `ssh://git@${host}/${owner}/${repo}.git`;
  }
};

/** The host in another case: lower when it has a capital, upper when it has none. */
export const otherCase = (name: RepoName): RepoName => ({
  ...name,
  host: name.host === name.host.toLowerCase() ? name.host.toUpperCase() : name.host.toLowerCase(),
});

/** (f') Near misses: a repo that is not this one, though its spelling is close. */
export const NEAR = [
  "repo -x",
  "repo doubled",
  "other host",
  "no repo",
  "repo in capitals",
] as const;

export const nearMiss = (name: RepoName, how: (typeof NEAR)[number]): string => {
  switch (how) {
    case "repo -x":
      return `${name.host}/${name.owner}/${name.repo}-x`;
    case "repo doubled":
      return `${name.host}/${name.owner}/${name.repo}${name.repo.slice(-1)}`;
    case "other host":
      return `other${name.host}/${name.owner}/${name.repo}`;
    case "no repo":
      return `${name.host}/${name.owner}`;
    case "repo in capitals":
      return `${name.host}/${name.owner}/${name.repo.toUpperCase() === name.repo ? name.repo.toLowerCase() : name.repo.toUpperCase()}`;
  }
};
