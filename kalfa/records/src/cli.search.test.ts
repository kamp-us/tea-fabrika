// `kalfa records search` (ticket 3667, .kalfa/quests/records-search-PLAN.md, laws L1 to L10, L13 to L16 and L20 to
// L22). Each law runs the `records` command with `Command.runWith` on a repo held in memory, with a `History` stand-in
// (cli.search.test-support.ts), and compares what it printed and reported with the plan's model. No law reads the real
// repo, starts git or names a real record.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Effect, Exit, Schema } from "effect";

import { HOME_FOLDER, unsafeStem, unsafeText, withSummary } from "./cli.list.test-support.ts";
import {
  commitOf,
  countOf,
  deletedPaths,
  drawnKinds,
  type DrawnKind,
  expectedHits,
  failure,
  type Git,
  groups,
  holds,
  kindFiles,
  NEAR,
  nearMiss,
  otherCase,
  type PrivateKind,
  repoNames,
  reposText,
  run,
  shape,
  spell,
  SPELLINGS,
  standIn,
  tags,
  wordings,
} from "./cli.search.test-support.ts";
import { Deletion } from "./History.ts";
import {
  fieldKind,
  type KindText,
  blocks,
  pick,
  ROOT,
  SETTINGS,
  USER_SETTINGS,
  WORDS,
} from "./Records.files.test-support.ts";
import { globsKind, wordingDraw } from "./Records.globs.test-support.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { seed: 3667, runs: runsFor({ fast, full }) },
});

/** No cap: every hit is shown, so a law on matching and counting sees them all. */
const ALL_LINES = { KALFA_SEARCH_LINES: "100000" } as const;

const NO_FOLDER = "records/no-folder";
const NO_HISTORY = "records/no-history";
const DELETED = "[deleted records]";

/** The repo settings of drawn kinds, with more text after them. */
const settings = (drawn: ReadonlyArray<DrawnKind>, more = "") =>
  `${blocks(drawn.map(({ kind }) => kind))}${more}`;

/** The disk of drawn kinds and their settings. */
const diskOf = (
  drawn: ReadonlyArray<DrawnKind>,
  more = "",
  extra: Record<string, string> = {},
): { files: Record<string, string> } => ({
  files: { [SETTINGS]: settings(drawn, more), ...kindFiles(drawn), ...extra },
});

/** The kinds whose group the model expects, in config order, each with its ranked hits. */
const expectedGroups = (drawn: ReadonlyArray<DrawnKind>, words: ReadonlyArray<string>) =>
  drawn.flatMap((each) => {
    const hits = expectedHits(each, words);

    return hits.length === 0 ? [] : [{ heading: `[${each.kind.name}]`, hits }];
  });

/** A run's groups, but the deleted one. */
const kindGroups = (printed: ReadonlyArray<string>) =>
  groups(printed).filter((group) => group.heading !== DELETED);

const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Plants: match only the first wording; compare without folding.
it.effect.prop(
  "L1 property: a record is in its kind's group exactly when its path or text holds some wording, case folded",
  { drawn: drawnKinds, words: wordings },
  ({ drawn, words }) =>
    Effect.gen(function* () {
      const { exit, printed } = yield* run(
        ["search", ...words],
        diskOf(drawn),
        standIn({}).layer,
        ALL_LINES,
      );

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(
        kindGroups(printed).map(({ heading, lines }) => [
          heading,
          lines.map((line) => line[0] ?? "").toSorted(byCodeUnits),
        ]),
      ).toEqual(
        expectedGroups(drawn, words).map(({ heading, hits }) => [
          heading,
          hits.map((hit) => hit.path).toSorted(byCodeUnits),
        ]),
      );
    }),
  check(40, 200),
);

// Plants: count records, not occurrences; count overlapping occurrences.
it.effect.prop(
  "L2 property: each line's count is the sum over the wordings of their non-overlapping occurrences in the folded path and text",
  { drawn: drawnKinds, words: wordings },
  ({ drawn, words }) =>
    Effect.gen(function* () {
      const { printed } = yield* run(
        ["search", ...words],
        diskOf(drawn),
        standIn({}).layer,
        ALL_LINES,
      );
      const counts = new Map(
        expectedGroups(drawn, words).flatMap(({ hits }) =>
          hits.map((hit) => [hit.path, String(hit.count)] as const),
        ),
      );

      for (const { lines } of kindGroups(printed)) {
        for (const [path = "", count] of lines) {
          expect(count, path).toBe(counts.get(path));
        }
      }
    }),
  check(40, 200),
);

/** One private kind at `~/notes/` whose one record always holds `tea`, for the repo the root's remote names. */
const MINE: PrivateKind = { name: "mine", path: "~/notes/", prompt: "My notes." };
const REMOTE = "github.com/kamp-us/tea-fabrika";
const mineFiles = {
  [USER_SETTINGS]: reposText([{ remote: REMOTE, kinds: [MINE] }]),
  [`${HOME_FOLDER}/notes/tea-note.md`]: "# Tea, mine\n\ntea\n",
};

// Plants: sort the groups by name; print the heading of an empty group.
it.effect.prop(
  "L3 property: groups come in config order, then private kinds, then the deleted group; a kind with no hit prints no heading",
  { drawn: drawnKinds, words: wordings, deletions: deletedPaths },
  ({ drawn, words, deletions }) =>
    Effect.gen(function* () {
      const all = [...words, "tea"];
      const gone = [...deletions, new Deletion({ path: "old/tea-gone.md", commit: commitOf(7) })];
      const history = standIn({
        remotes: [`git@github.com:kamp-us/tea-fabrika.git`],
        deleted: { [ROOT]: gone },
      });
      const { exit, printed } = yield* run(
        ["search", ...all],
        diskOf(drawn, "", mineFiles),
        history.layer,
        ALL_LINES,
      );

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(groups(printed).map((group) => group.heading)).toEqual([
        ...expectedGroups(drawn, all).map((group) => group.heading),
        "[mine]",
        DELETED,
      ]);
      expect(groups(printed).every((group) => group.lines.length > 0)).toBe(true);
    }),
  check(30, 150),
);

// Plant: drop the summary-first key.
it.effect.prop(
  "L4 property: within a group, records whose summary holds a wording come first, then by count high to low, then by path",
  { drawn: drawnKinds, words: wordings },
  ({ drawn, words }) =>
    Effect.gen(function* () {
      const { printed } = yield* run(
        ["search", ...words],
        diskOf(drawn),
        standIn({}).layer,
        ALL_LINES,
      );

      expect(kindGroups(printed).map(({ lines }) => lines.map((line) => line[0]))).toEqual(
        expectedGroups(drawn, words).map(({ hits }) => hits.map((hit) => hit.path)),
      );
    }),
  check(40, 200),
);

/** (e) Where a setting is set: the repo file, the user file, a variable, a flag, or nowhere. */
const SOURCES = ["repo", "user", "variable", "flag", "none"] as const;

/** The disk, variables and flags that set `search.<key>` to `value` from `source`. */
const setFrom = (
  source: (typeof SOURCES)[number],
  key: string,
  value: string,
): { repo: string; user: string; env: Record<string, string>; flags: ReadonlyArray<string> } => {
  const variable = `KALFA_SEARCH_${key.toUpperCase().replaceAll("-", "_")}`;

  switch (source) {
    case "repo":
      return { repo: `\n[search]\n${key} = ${value}\n`, user: "", env: {}, flags: [] };
    case "user":
      return { repo: "", user: `[search]\n${key} = ${value}\n`, env: {}, flags: [] };
    case "variable":
      return { repo: "", user: "", env: { [variable]: value }, flags: [] };
    case "flag":
      return { repo: "", user: "", env: {}, flags: [`--search.${key}`, value] };
    case "none":
      return { repo: "", user: "", env: {}, flags: [] };
  }
};

// Plants: `n >= lines` for the more line; a fixed 15 ignoring the setting.
it.effect.prop(
  "L5 property: a group shows `min(n, search.lines)` lines, then `N more` with `N = n - shown` only when `n > search.lines`, wherever the setting is set",
  {
    hits: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))),
    gone: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))),
    lines: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 45 }))),
    source: pick(SOURCES),
  },
  ({ hits, gone, lines, source }) =>
    Effect.gen(function* () {
      const kind: KindText = { name: "alpha", path: "k0/", prompt: "Kind 0." };
      const set = setFrom(source, "lines", String(lines));
      const max = source === "none" ? 15 : lines;
      const files: Record<string, string> = { [SETTINGS]: `${blocks([kind])}${set.repo}` };

      if (set.user !== "") {
        files[USER_SETTINGS] = set.user;
      }

      for (let n = 0; n < hits; n += 1) {
        files[`k0/r-${String(n).padStart(2, "0")}.md`] = "# A record\n\ntea\n";
      }

      const deleted = Array.from(
        { length: gone },
        (_, n) => new Deletion({ path: `old/tea-${n}.md`, commit: commitOf(n) }),
      );
      const history = standIn({ deleted: { [ROOT]: deleted } });
      const { exit, printed } = yield* run(
        ["search", ...set.flags, "tea"],
        { files },
        history.layer,
        set.env,
      );

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);

      const expected = [
        { heading: "[alpha]", n: hits },
        { heading: DELETED, n: gone },
      ].filter(({ n }) => n > 0);

      expect(
        groups(printed).map(({ heading, lines: shown, more }) => ({
          heading,
          shown: shown.length,
          more,
        })),
      ).toEqual(
        expected.map(({ heading, n }) => ({
          heading,
          shown: Math.min(n, max),
          more: n > max ? n - max : 0,
        })),
      );
      // The more line is there only when lines were left out.
      expect(printed.filter((line) => line.endsWith(" more")).length).toBe(
        expected.filter(({ n }) => n > max).length,
      );
    }),
  check(40, 200),
);

// Plant: report the missing folder as an error.
it.effect.prop(
  "L6 property: a search on settings that load reports no error and succeeds; each kind whose folder is not there, or is a file, gives one `records/no-folder` warning",
  { drawn: drawnKinds, words: wordings, gone: pick([0, 1, 2, 3]), asFile: pick([true, false]) },
  ({ drawn, words, gone, asFile }) =>
    Effect.gen(function* () {
      const disk = diskOf(drawn);
      const removed = drawn[gone];

      if (removed !== undefined) {
        for (const path of Object.keys(disk.files)) {
          if (path.startsWith(removed.kind.path)) {
            delete disk.files[path];
          }
        }

        if (asFile) {
          disk.files[removed.kind.path.slice(0, -1)] = "I am a file.\n";
        }
      }

      const { exit, reported } = yield* run(["search", ...words], disk, standIn({}).layer);
      const missing = drawn.filter(
        ({ kind }) => !Object.keys(disk.files).some((path) => path.startsWith(kind.path)),
      );

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(reported.map(shape)).toEqual(
        missing.map(({ kind }) => ({
          code: NO_FOLDER,
          severity: "warning",
          place: { _tag: "repo", path: kind.path.slice(0, -1) },
        })),
      );
    }),
  check(30, 150),
);

/** (a) The wordings a regex would read as a pattern, and text each such pattern matches that the wording is not in. */
const PATTERNS = ["a.b", "x*", "[y]", "(z)", "a\\b"] as const;
const DECOY_BODY = "axb xx y z pizza\n";

// Plant: build `new RegExp(wording, "i")`.
it.effect.prop(
  "L7 property: a wording is literal: `.`, `*`, `[`, `(` and `\\` match only themselves",
  { wording: pick(PATTERNS), literal: pick([true, false]) },
  ({ wording, literal }) =>
    Effect.gen(function* () {
      const kind: KindText = { name: "alpha", path: "k0/", prompt: "Kind 0." };
      const files: Record<string, string> = {
        [SETTINGS]: blocks([kind]),
        "k0/plain.md": `# Plain\n\n${DECOY_BODY}${literal ? `${wording}\n` : ""}`,
      };
      const { printed } = yield* run(["search", wording], { files }, standIn({}).layer);

      expect(groups(printed).map((group) => group.heading)).toEqual(literal ? ["[alpha]"] : []);
    }),
  check(20, 50),
);

/** One kind with one record, so the kinds' groups are there and the deleted group is what a law reads. */
const ONE_KIND: KindText = { name: "alpha", path: "k0/", prompt: "Kind 0." };

const deletedGroup = (printed: ReadonlyArray<string>) =>
  groups(printed).find((group) => group.heading === DELETED);

// Plants: keep the oldest deletion of a path (caught by L11, where the newest is chosen); drop the `^`.
it.effect.prop(
  "L8 property: the deleted group is on by default, each line's path holds a wording, in git's order, and the line is `path<TAB>commit<TAB>git show <commit>^:<path>`",
  { words: wordings, deletions: deletedPaths },
  ({ words, deletions }) =>
    Effect.gen(function* () {
      const files = { [SETTINGS]: blocks([ONE_KIND]), "k0/plain.md": "# Plain\n" };
      const history = standIn({ deleted: { [ROOT]: deletions } });
      const { exit, printed } = yield* run(
        ["search", ...words],
        { files },
        history.layer,
        ALL_LINES,
      );
      const expected = deletions
        .filter((each) => holds(each.path, words))
        .map((each) => [each.path, each.commit, `git show ${each.commit}^:${each.path}`]);

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(deletedGroup(printed)?.lines ?? []).toEqual(expected);
      expect(history.calls.deleted).toEqual([ROOT]);
    }),
  check(40, 200),
);

// Plant: read the setting from the repo file only (`Setting.files(["repo"])`).
it.effect.prop(
  "L9 property: `search.deleted = false` from the repo file, the user file, a variable or a flag leaves the deleted group out and never asks git for deletions",
  { source: pick(["repo", "user", "variable", "flag"] as const), deletions: deletedPaths },
  ({ source, deletions }) =>
    Effect.gen(function* () {
      const set = setFrom(source, "deleted", "false");
      const files: Record<string, string> = {
        [SETTINGS]: `${blocks([ONE_KIND])}${set.repo}`,
        "k0/tea.md": "# Tea\n",
      };

      if (set.user !== "") {
        files[USER_SETTINGS] = set.user;
      }

      const gone = [...deletions, new Deletion({ path: "old/tea-gone.md", commit: commitOf(1) })];
      const history = standIn({ deleted: { [ROOT]: gone } });
      const { exit, printed } = yield* run(
        ["search", ...set.flags, "tea"],
        { files },
        history.layer,
        set.env,
      );

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(groups(printed).map((group) => group.heading)).toEqual(["[alpha]"]);
      expect(history.calls.deleted).toEqual([]);
    }),
  check(20, 60),
);

/** (d') Folders a deleted path sits in: a left-out folder, below it, and look-alikes that share its text. */
const NEAR_FOLDERS = [
  ".kalfa/quests/",
  ".kalfa/quests/deep/",
  ".kalfa/quests-old/",
  ".kalfa/questsx/",
  "x/.kalfa/quests/",
  ".kalfa/",
] as const;

// Plant: `path.startsWith(folder.slice(0, -1))`.
it.effect.prop(
  "L10 property: a deleted path under a `search.left-out` folder is left out; one under a look-alike folder is kept",
  {
    placed: Arbitrary.array(pick(NEAR_FOLDERS), { minLength: 1, maxLength: 12 }),
    source: pick(["repo", "user", "variable", "flag"] as const),
  },
  ({ placed, source }) =>
    Effect.gen(function* () {
      const set = setFrom(source, "left-out", '[".kalfa/quests/"]');
      const files: Record<string, string> = {
        [SETTINGS]: `${blocks([ONE_KIND])}${set.repo}`,
        "k0/plain.md": "# Plain\n",
      };

      if (set.user !== "") {
        files[USER_SETTINGS] = set.user;
      }

      const deletions = placed.map(
        (folder, n) => new Deletion({ path: `${folder}tea-${n}.md`, commit: commitOf(n) }),
      );
      const history = standIn({ deleted: { [ROOT]: deletions } });
      const { printed } = yield* run(["search", ...set.flags, "tea"], { files }, history.layer, {
        ...ALL_LINES,
        ...set.env,
      });

      expect((deletedGroup(printed)?.lines ?? []).map((line) => line[0])).toEqual(
        deletions.map((each) => each.path).filter((path) => !path.startsWith(".kalfa/quests/")),
      );
    }),
  check(30, 150),
);

// Plants: match by `includes`; compare without dropping `.git`.
it.effect.prop(
  "L13 property: a private kind is searched exactly when its entry's remote names one of the root's remotes, in any spelling, the host in any case; a near miss is not",
  {
    name: repoNames,
    root: pick(SPELLINGS),
    entry: pick(SPELLINGS),
    flip: pick([true, false]),
    near: pick([undefined, ...NEAR]),
  },
  ({ name, root, entry, flip, near }) =>
    Effect.gen(function* () {
      const remote =
        near === undefined ? spell(flip ? otherCase(name) : name, entry) : nearMiss(name, near);
      const files = {
        [SETTINGS]: blocks([ONE_KIND]),
        "k0/plain.md": "# Plain\n",
        [USER_SETTINGS]: reposText([{ remote, kinds: [MINE] }]),
        [`${HOME_FOLDER}/notes/tea-note.md`]: "# Tea\n",
      };
      const history = standIn({ remotes: ["https://elsewhere.example/a/b", spell(name, root)] });
      const { exit, printed } = yield* run(["search", "tea"], { files }, history.layer);

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(groups(printed).map((group) => group.heading)).toEqual(
        near === undefined ? ["[mine]"] : [],
      );
    }),
  check(60, 300),
);

/** (g) Private paths the user file may not write: not under `~/`, not ending in `/`, or with a bad part. */
const BAD_HOME_PATHS = [
  "notes/",
  `${HOME_FOLDER}/notes/`,
  "~notes/",
  "~/notes",
  "~/a/../b/",
  "$HOME/notes/",
  "~/a\\b/",
] as const;

// Plants: skip the name check across the two settings; take any folder as a private path.
it.effect.prop(
  "L14 property: a searched private kind named like a repo kind, or like another searched private kind, stops the start with the different-names settings error; a private path not under `~/`, and a repo path that starts with `~`, each stop the start",
  { bad: pick(BAD_HOME_PATHS), twice: pick([true, false]) },
  ({ bad, twice }) =>
    Effect.gen(function* () {
      const history = standIn({ remotes: [REMOTE] });
      const clash: Record<string, string> = {
        [SETTINGS]: blocks([ONE_KIND]),
        "k0/tea.md": "# Tea\n",
        [`${HOME_FOLDER}/notes/tea.md`]: "# Tea\n",
        [USER_SETTINGS]: twice
          ? reposText([
              { remote: REMOTE, kinds: [MINE] },
              { remote: `https://${REMOTE}.git`, kinds: [{ ...MINE, path: "~/more/" }] },
            ])
          : reposText([{ remote: REMOTE, kinds: [{ ...MINE, name: ONE_KIND.name }] }]),
      };
      const named = yield* run(["search", "tea"], { files: clash }, history.layer);

      expect(tags(named.exit)).toContain("SettingsError");
      expect(String((failure(named.exit) as { message?: string } | undefined)?.message)).toContain(
        "Expected record kinds of different names",
      );
      expect(named.printed).toEqual([]);

      const badPath = {
        [SETTINGS]: blocks([ONE_KIND]),
        "k0/tea.md": "# Tea\n",
        [USER_SETTINGS]: reposText([{ remote: REMOTE, kinds: [{ ...MINE, path: bad }] }]),
      };

      for (const args of [["search", "tea"], []]) {
        const stopped = yield* run(args, { files: badPath }, history.layer);

        expect(tags(stopped.exit), `${bad}: ${args.join(" ")}`).toContain("SettingsError");
        expect(stopped.printed, bad).toEqual([]);
      }

      const tilde = yield* run(
        ["search", "tea"],
        { files: { [SETTINGS]: blocks([{ ...ONE_KIND, path: "~/notes/" }]) } },
        history.layer,
      );

      expect(tags(tilde.exit)).toContain("SettingsError");
    }),
  check(14, 40),
);

// Plant: print the resolved absolute path.
it.effect.prop(
  "L15 property: a private kind's folder is read under `HOME`, and its lines name each record `~/...`, never by an absolute path",
  {
    stems: Arbitrary.array(pick(WORDS), { minLength: 1, maxLength: 6 }),
    deep: pick([true, false]),
  },
  ({ stems, deep }) =>
    Effect.gen(function* () {
      const kind = { ...MINE, path: deep ? "~/notes/deep/" : "~/notes/" };
      const files: Record<string, string> = {
        [SETTINGS]: blocks([ONE_KIND]),
        "k0/plain.md": "# Plain\n",
        [USER_SETTINGS]: reposText([{ remote: REMOTE, kinds: [kind] }]),
      };
      const expected = stems.map(
        (stem, n) => `${kind.path}${n % 2 === 0 ? "" : "sub/"}${stem}-${n}.md`,
      );

      for (const path of expected) {
        files[`${HOME_FOLDER}/${path.slice(2)}`] = `# ${path}\n\ntea\n`;
      }

      const { exit, printed } = yield* run(
        ["search", "tea"],
        { files },
        standIn({ remotes: [REMOTE] }).layer,
      );

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(
        groups(printed)
          .find((group) => group.heading === "[mine]")
          ?.lines.map((line) => line[0] ?? "")
          .toSorted(byCodeUnits),
      ).toEqual(expected.toSorted(byCodeUnits));
      expect(printed.some((line) => line.includes(HOME_FOLDER))).toBe(false);
    }),
  check(20, 80),
);

/** (f) Private folders and the git top each is in: two share one, one is in the root's repo, one is in none. */
const PRIVATE_PLACES = [
  { path: "~/notes/", top: `${HOME_FOLDER}/notes`, shown: "~/notes" },
  { path: "~/notes/more/", top: `${HOME_FOLDER}/notes`, shown: "~/notes" },
  { path: "~/work/log/", top: `${HOME_FOLDER}/work`, shown: "~/work" },
  { path: "~/loose/", top: undefined, shown: undefined },
  { path: "~/in-root/", top: ROOT, shown: undefined },
] as const;

// Plants: ask only the root; ask once per kind. Fix round 1: drop the wording filter, or the left-out filter, on another
// repo's deleted paths; compare a top with `HOME` alone, not its real path.
it.effect.prop(
  "L16 property: the deleted group asks git once for each distinct top among the root and the searched private kinds' folders; a line from another top names its path and its show command with that top written `~/...`, even when home is a link; and another top's paths pass the same wording and left-out filters, each counted from its own top",
  {
    chosen: Arbitrary.array(pick([0, 1, 2, 3, 4]), { minLength: 1, maxLength: 5 }),
    linked: pick([false, true]),
  },
  ({ chosen, linked }) =>
    Effect.gen(function* () {
      const places = Arr.dedupe(chosen).map((n) => Arr.getUnsafe(PRIVATE_PLACES, n));
      const kinds = places.map((place, n) => ({
        name: `mine-${n}`,
        path: place.path,
        prompt: "Mine.",
      }));
      const files: Record<string, string> = {
        [SETTINGS]: `${blocks([ONE_KIND])}\n[search]\nleft-out = [".kalfa/quests/"]\n`,
        "k0/plain.md": "# Plain\n",
        [USER_SETTINGS]: reposText([{ remote: REMOTE, kinds }]),
      };

      for (const place of places) {
        files[`${HOME_FOLDER}/${place.path.slice(2)}plain.md`] = "# Plain\n";
      }

      // Git names a top by its real path: under a linked home, the folder the link points to.
      const REAL_HOME = "/var/house";
      const real = (top: string) =>
        linked && top.startsWith(`${HOME_FOLDER}/`)
          ? `${REAL_HOME}${top.slice(HOME_FOLDER.length)}`
          : top;
      const tops: Record<string, string> = {};
      const deleted: Record<string, ReadonlyArray<Deletion>> = {
        [ROOT]: [new Deletion({ path: "old/tea-root.md", commit: commitOf(1) })],
      };

      for (const place of places) {
        if (place.top !== undefined) {
          tops[`${HOME_FOLDER}/${place.path.slice(2, -1)}`] = real(place.top);

          if (place.top !== ROOT) {
            deleted[real(place.top)] = [
              new Deletion({ path: "gone/tea-mine.md", commit: commitOf(place.top.length) }),
              // Holds no wording.
              new Deletion({ path: "gone/plain-mine.md", commit: commitOf(2) }),
              // Under the left-out folder, counted from this top.
              new Deletion({ path: ".kalfa/quests/tea-plan.md", commit: commitOf(3) }),
            ];
          }
        }
      }

      const history = standIn({ remotes: [REMOTE], tops, deleted });
      const disk = linked ? { files, links: { [HOME_FOLDER]: REAL_HOME } } : { files };
      const { exit, printed } = yield* run(["search", "tea"], disk, history.layer);
      const others = Arr.dedupeWith(
        places.flatMap((place) => (place.top === undefined || place.top === ROOT ? [] : [place])),
        (a, b) => a.top === b.top,
      );

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(history.calls.deleted.toSorted(byCodeUnits)).toEqual(
        [ROOT, ...others.map((place) => real(place.top))].toSorted(byCodeUnits),
      );
      expect(deletedGroup(printed)?.lines).toEqual([
        ["old/tea-root.md", commitOf(1), `git show ${commitOf(1)}^:old/tea-root.md`],
        ...others.map((place) => {
          const commit = commitOf(place.top.length);

          return [
            `${place.shown}/gone/tea-mine.md`,
            commit,
            `git -C ${place.shown} show ${commit}^:gone/tea-mine.md`,
          ];
        }),
      ]);
    }),
  check(30, 120),
);

// Plant: let the failure end the handler. Fix round 1: name only the deleted records in the warning; skip the private
// kinds without a word; ask git for remotes when the user file names no private kind.
it.effect.prop(
  "L20 property: when git cannot be read (the top, the remotes or the deletions), the search succeeds, prints every group git's failure did not take, and reports one `records/no-history` warning exactly when something was left out, naming what: the private kinds when the remotes failed, the deleted records when any history read failed with the deleted group on",
  {
    drawn: drawnKinds,
    words: wordings,
    fails: pick(["top", "remotes", "deleted"] as const),
    deletions: deletedPaths,
    deletedOn: pick([true, false]),
    withPrivate: pick([true, false]),
  },
  ({ drawn, words, fails, deletions, deletedOn, withPrivate }) =>
    Effect.gen(function* () {
      const all = [...words, "tea"];
      const args = ["search", ...(deletedOn ? [] : ["--search.deleted", "false"]), ...all];
      const git: Git = {
        remotes: [REMOTE],
        tops: { [`${HOME_FOLDER}/notes`]: `${HOME_FOLDER}/notes` },
        deleted: {
          [ROOT]: [...deletions, new Deletion({ path: "old/tea.md", commit: commitOf(3) })],
        },
      };
      const disk = diskOf(drawn, "", withPrivate ? mineFiles : {});
      const clean = yield* run(args, disk, standIn(git).layer, ALL_LINES);
      const broken = yield* run(args, disk, standIn({ ...git, fails: [fails] }).layer, ALL_LINES);
      // The remotes are asked only for private kinds, and a top only for a private kind's deleted records.
      const privateOut = withPrivate && fails === "remotes";
      const deletedOut =
        deletedOn &&
        (fails === "deleted" || (withPrivate && (fails === "remotes" || fails === "top")));
      const kept = groups(clean.printed).filter(
        (group) =>
          !(privateOut && group.heading === "[mine]") && !(deletedOut && group.heading === DELETED),
      );
      const warnings = broken.reported.filter(({ code }) => code === NO_HISTORY);

      expect(Exit.isSuccess(broken.exit), String(broken.exit)).toBe(true);
      expect(groups(broken.printed)).toEqual(kept);
      expect(warnings.map(({ severity }) => severity)).toEqual(
        privateOut || deletedOut ? ["warning"] : [],
      );
      // A drawn kind with no record has no folder, which is its own warning, the same in both runs.
      expect(broken.reported.filter(({ code }) => code !== NO_HISTORY)).toEqual(clean.reported);

      for (const { message } of warnings) {
        expect(message.includes("private kinds"), message).toBe(privateOut);
        expect(message.includes("deleted records"), message).toBe(deletedOut);
      }
    }),
  check(40, 200),
);

// Plant: drop the `Wording` check, so every record hits.
it.effect.prop(
  "L21 property: a blank or all-space wording, alone or beside a good one, ends the run with effect/cli's invalid-value error, lists no record and reports nothing",
  { blank: pick(["", "  ", "\t", " \t "]), beside: pick([undefined, "tea"]) },
  ({ blank, beside }) =>
    Effect.gen(function* () {
      const files = { [SETTINGS]: blocks([ONE_KIND]), "k0/tea.md": "# Tea\n" };
      const args = ["search", ...(beside === undefined ? [] : [beside]), blank];
      const { exit, printed, reported } = yield* run(args, { files }, standIn({}).layer);

      expect(tags(exit)).toContain("InvalidValue");
      // effect/cli prints its help for a bad value; no group and no record line is printed.
      expect(printed.some((line) => line === "[alpha]" || line.startsWith("k0/"))).toBe(false);
      expect(reported).toEqual([]);
    }),
  check(10, 30),
);

// Plant: join raw fields without `escape`.
it.effect.prop(
  "L22 property: every search line has three fields, and undoing the escape on each gives back the path, count and summary, or the path, commit and show text",
  {
    files: Arbitrary.array(Arbitrary.all({ stem: unsafeStem, summary: unsafeText }), {
      minLength: 1,
      maxLength: 5,
    }),
    gone: Arbitrary.array(unsafeStem, { maxLength: 4 }),
  },
  ({ files, gone }) =>
    Effect.gen(function* () {
      const kind = fieldKind("summary");
      const disk: Record<string, string> = { [SETTINGS]: blocks([kind]) };
      const expected = new Map<string, ReadonlyArray<string>>();

      files.forEach(({ stem, summary }, n) => {
        const path = `${kind.path}${n}-${stem}.md`;
        const text = `${withSummary(kind, summary)}tea\n`;

        disk[path] = text;
        expected.set(path, [path, String(countOf(path, text, ["tea"])), summary]);
      });

      const deletions = gone.map(
        (stem, n) => new Deletion({ path: `old/${stem}-tea-${n}.md`, commit: commitOf(n) }),
      );
      const { printed } = yield* run(
        ["search", "tea"],
        { files: disk },
        standIn({ deleted: { [ROOT]: deletions } }).layer,
        ALL_LINES,
      );
      const found = groups(printed);

      expect(found.flatMap((group) => group.lines.map((line) => line.length))).toEqual(
        found.flatMap((group) => group.lines.map(() => 3)),
      );
      expect(
        found
          .find((group) => group.heading === "[pages]")
          ?.lines.toSorted((a, b) => byCodeUnits(a[0] ?? "", b[0] ?? "")),
      ).toEqual([...expected.values()].toSorted((a, b) => byCodeUnits(a[0] ?? "", b[0] ?? "")));
      expect(deletedGroup(printed)?.lines ?? []).toEqual(
        deletions.map((each) => [each.path, each.commit, `git show ${each.commit}^:${each.path}`]),
      );
    }),
  check(25, 100),
);

// Plant (ticket 3668): search only folder kinds, so a globs kind reads no file.
it.effect.prop(
  "L7 property (ticket 3668): a wording found only in a file a globs kind keeps, two to four folders deep, is one hit in that kind's group, with its path from the root; the same file under a folder the root `.gitignore` names is no hit, and neither is a folder kind's record under such a folder",
  { drawn: wordingDraw, ignoredCopy: pick([false, true]) },
  ({ drawn: { folders, ignored, stem }, ignoredCopy }) =>
    Effect.gen(function* () {
      const wording = `zq${stem}x`;
      const kept = `${folders.join("/")}/GLOSSARY.md`;
      const hidden = `${ignored}/${kept}`;
      const disk = {
        files: {
          [SETTINGS]: blocks([
            // A folder no drawn folder can be, so the kept file is never one of this kind's records too.
            { name: "notes", path: "folder-kind/", prompt: "Notes." },
            globsKind("glossary", ["**/GLOSSARY.md"]),
          ]),
          "folder-kind/a.md": "# A note\n",
          ".gitignore": `${ignored}\n`,
          ...(ignoredCopy
            ? {
                [hidden]: `# Hidden\n\n${wording}\n`,
                // A folder kind's record under an ignored folder is no hit either.
                [`folder-kind/${ignored}/b.md`]: `# Hidden note\n\n${wording}\n`,
              }
            : {}),
          [kept]: `# Words\n\n${wording}\n`,
        },
      };
      const { exit, printed } = yield* run(
        ["search", wording, "--search.deleted", "false"],
        disk,
        standIn({}).layer,
      );

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(
        groups(printed).map(({ heading, lines }) => [heading, lines.map((line) => line[0])]),
      ).toEqual([["[glossary]", [kept]]]);
    }),
  check(25, 100),
);
