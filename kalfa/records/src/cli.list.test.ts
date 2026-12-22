// The listing verbs, `kalfa records` and `kalfa records <kind>` (ticket 2272, .kalfa/quests/records-list-2272-PLAN.md,
// laws L1 to L9, L12, L15 and L16), and ticket 3668's L8 and L9, which replace 2272's L10 and L11 when `records check`
// goes. Each law runs the `records` command with `Command.runWith` on a repo held in memory
// (cli.list.test-support.ts), reads the lines it wrote from `TestConsole` and what it reported from `TestDiagnostics`.
import { expect, it } from "@effect/vitest";
import type * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Cause, Effect, Exit, Layer, Predicate, Tracer } from "effect";
import { Command } from "effect/cli";
import { TestConsole } from "effect/testing";

import {
  fields,
  FIELD_FAULTS,
  HEADING_FAULTS,
  listLayers,
  placeOf,
  platformLayers,
  shapes,
  UNKNOWN,
  unknownName,
  unsafeStem,
  unsafeText,
  withoutSummary,
  withSummary,
} from "./cli.list.test-support.ts";
import { records, subcommand } from "./cli.ts";
import {
  blocks,
  type Disk,
  fieldKind,
  HEADING_KIND,
  type KindText,
  kinds,
  pick,
  SETTINGS,
  WORDS,
} from "./Records.files.test-support.ts";
import { globsKind, goodGlob } from "./Records.globs.test-support.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { seed: 2272, runs: runsFor({ fast, full }) },
});

const NO_SUMMARY = "records/no-summary";
const NO_FOLDER = "records/no-folder";
const UNKNOWN_KIND = "records/unknown-kind";

/**
 * Runs `records ...args` on a disk: its exit, the lines it wrote to standard output and to standard error, and what it
 * reported. A line holding a raw line break counts as two, so a field that breaks its line is seen.
 */
const run = (args: ReadonlyArray<string>, disk: Disk) =>
  Effect.gen(function* () {
    // The console keeps every line of the test: this run's are those after what was already there.
    const logs = (yield* TestConsole.logLines).length;
    const errors = (yield* TestConsole.errorLines).length;

    const { exit, reported } = yield* Effect.gen(function* () {
      const exit = yield* Effect.exit(Command.runWith(records, { version: "0.0.0" })(args));

      return { exit, reported: yield* TestDiagnostics.reported };
    }).pipe(Effect.provide(Layer.merge(listLayers(disk), TestDiagnostics.layer)));

    const printed = (yield* TestConsole.logLines)
      .slice(logs)
      .flatMap((line) => String(line).split(/\r\n|\n|\r/u));
    const written = (yield* TestConsole.errorLines).slice(errors);

    return { exit, printed, written, reported };
  });

/**
 * Runs `records ...args` as `kalfa` runs the subcommand, on its own layer (ticket 3668, law L9): only the platform,
 * the folders and the disk are handed in, and the platform's spawner dies on any spawn.
 */
const runOwn = (args: ReadonlyArray<string>, disk: Disk) =>
  Effect.gen(function* () {
    const logs = (yield* TestConsole.logLines).length;
    const exit = yield* Effect.exit(
      Command.runWith(subcommand.command, { version: "0.0.0" })(args).pipe(
        Effect.provide(Layer.merge(platformLayers(disk), TestDiagnostics.layer)),
      ),
    );
    const printed = (yield* TestConsole.logLines).slice(logs).map(String);

    return { exit, printed };
  });

/** A report without its words: its code, severity and place. */
const shape = ({ code, severity, place }: Diagnostic.Reported) => ({ code, severity, place });

const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The drawn kinds, or one heading kind when none were drawn. */
const some = (drawn: ReadonlyArray<KindText>): ReadonlyArray<KindText> =>
  drawn.length === 0 ? [HEADING_KIND] : drawn;

/** A record's summary in these laws: made from its path, so each is its own. */
const about = (path: string) => `About ${path.replaceAll(/[/.-]/gu, " ")}`;

/** The disk of `kinds`, each with one record that has a summary, so its folder is there. */
const filled = (all: ReadonlyArray<KindText>): Record<string, string> => ({
  [SETTINGS]: blocks(all),
  ...Object.fromEntries(
    all.map((kind) => [`${kind.path}first.md`, withSummary(kind, about(`${kind.path}first.md`))]),
  ),
});

/** Every error tag in a run's failure, the errors effect/cli wraps in its help included. */
const tags = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<string> =>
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

// Plants: sort the kinds by name; join each folder to the repo root; print the prompt unescaped.
it.effect.prop(
  "L1 property: `records` prints one line per kind, in the settings file's order, `name<TAB>folder<TAB>prompt`, each field escaped; it reports nothing, and prints nothing for no kinds",
  { drawn: kinds },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { exit, printed, reported } = yield* run([], { files: filled(drawn) });

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(printed.map(fields)).toEqual(drawn.map((kind) => [kind.name, kind.path, kind.prompt]));
      expect(reported).toEqual([]);
    }),
  check(25, 100),
);

// Plants: list the top `README.md`; drop a nested `README.md`; print the records in reverse order.
it.effect.prop(
  "L2 property: `records <kind>` prints the kind's prompt, then one `path<TAB>summary` line per record in code-unit path order, the records being every `.md` under its folder at any depth but its top `README.md`",
  { drawn: kinds, chosen: pick([0, 1, 2, 3, 4, 5]), files: shapes },
  ({ drawn, chosen, files }) =>
    Effect.gen(function* () {
      const all = some(drawn);
      const kind = Arr.getUnsafe(all, chosen % all.length);
      const placed = files.map(({ shape, a, b, c }) => placeOf(shape, kind.path, a, b, c));
      // A path that is another drawn path's folder stays a folder: a disk holds no file and folder of one name.
      const kept = placed.filter(
        ({ path }) => !placed.some((other) => other.path.startsWith(`${path}/`)),
      );
      const disk: Record<string, string> = {
        [SETTINGS]: blocks(all),
        [`${kind.path}.keep/x.png`]: "",
      };

      for (const { path } of kept) {
        disk[path] = withSummary(kind, about(path));
      }

      for (const other of all) {
        if (other !== kind) {
          disk[`${other.path}other.md`] = withSummary(other, "Another kind's record");
        }
      }

      const expected = [
        ...new Set(kept.filter((file) => file.record).map((file) => file.path)),
      ].sort(byCodeUnits);
      const { exit, printed, reported } = yield* run([kind.name], { files: disk });

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(printed.map(fields)).toEqual([
        [kind.prompt],
        ...expected.map((path) => [path, about(path)]),
      ]);
      expect(reported).toEqual([]);
    }),
  check(25, 100),
);

const FAULTS = [...FIELD_FAULTS, ...HEADING_FAULTS] as const;

/** (d) Drawn records of one kind: each a word, and a way to have no summary or none. */
const drawnRecords = Arbitrary.array(
  Arbitrary.all({ name: pick(WORDS), fault: pick([...FAULTS, "none", "none"] as const) }),
  { minLength: 1, maxLength: 8 },
);

// Plants: leave out the line of a record with no summary; report it as a warning.
it.effect.prop(
  "L3 property: a record with no summary, whatever the reason, still gets its line `path<TAB>` and exactly one `records/no-summary` error at its path, in path order; a record with one gets none",
  { kind: pick([HEADING_KIND, fieldKind("summary"), fieldKind("where")]), drawn: drawnRecords },
  ({ kind, drawn }) =>
    Effect.gen(function* () {
      const disk: Record<string, string> = { [SETTINGS]: blocks([kind]) };
      const lines: Array<readonly [string, string]> = [];
      const missing: Array<string> = [];

      drawn.forEach(({ name, fault }, n) => {
        const path = `${kind.path}${name}-${n}.md`;

        if (fault === "none") {
          disk[path] = withSummary(kind, about(path));
          lines.push([path, about(path)]);
        } else {
          disk[path] = withoutSummary(kind, fault);
          lines.push([path, ""]);
          missing.push(path);
        }
      });

      const { exit, printed, reported } = yield* run([kind.name], { files: disk });

      expect(Exit.isSuccess(exit), "a missing summary never fails the command").toBe(true);
      expect(printed.map(fields)).toEqual([
        [kind.prompt],
        ...lines.toSorted((a, b) => byCodeUnits(a[0], b[0])).map((line) => [...line]),
      ]);
      expect(reported.map(shape)).toEqual(
        missing
          .toSorted(byCodeUnits)
          .map((path) => ({ code: NO_SUMMARY, severity: "error", place: { _tag: "repo", path } })),
      );

      for (const report of reported) {
        expect(report.message.trim().length > 0 && report.hint.trim().length > 0).toBe(true);
      }
    }),
  check(25, 100),
);

// Plants: match kind names without case; name only the first kind in the hint.
it.effect.prop(
  "L4 property: a name no kind has prints nothing and reports one `records/unknown-kind` error at the whole repo, whose hint names every kind",
  { drawn: kinds, how: pick(UNKNOWN), other: pick(WORDS) },
  ({ drawn, how, other }) =>
    Effect.gen(function* () {
      const all = some(drawn);
      const names = all.map((kind) => kind.name);
      const name = unknownName(names, how, other);

      if (names.includes(name)) {
        return;
      }

      const { exit, printed, reported } = yield* run([name], { files: filled(all) });

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(printed).toEqual([]);
      expect(reported.map(shape)).toEqual([
        { code: UNKNOWN_KIND, severity: "error", place: { _tag: "repo", path: "." } },
      ]);

      for (const each of names) {
        expect(reported[0]?.hint, each).toContain(each);
      }
    }),
  check(25, 100),
);

// Plants: take an empty list as clean, with no folder check; ask `exists` in place of a folder's `stat`, so a file passes.
it.effect.prop(
  "L5 property: a kind whose folder is not there, or is a file, prints its prompt only and reports one `records/no-folder` error at the folder, written without its last `/`",
  { drawn: kinds, chosen: pick([0, 1, 2, 3, 4, 5]), file: pick([true, false]) },
  ({ drawn, chosen, file }) =>
    Effect.gen(function* () {
      const all = some(drawn);
      const kind = Arr.getUnsafe(all, chosen % all.length);
      const folder = kind.path.slice(0, -1);
      const disk = filled(all);

      delete disk[`${kind.path}first.md`];

      if (file) {
        disk[folder] = "# I am a file\n";
      }

      const { exit, printed, reported } = yield* run([kind.name], { files: disk });

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(printed.map(fields)).toEqual([[kind.prompt]]);
      expect(reported.map(shape)).toEqual([
        { code: NO_FOLDER, severity: "error", place: { _tag: "repo", path: folder } },
      ]);
    }),
  check(25, 100),
);

// Plant: report the record's raw path as its place, so the report dies.
it.effect.prop(
  "L6 property: a record whose path `Diagnostic.Place` refuses, one with a `\\` in its name, is reported at the whole repo with its path in the message, and the run finishes",
  { kind: pick([HEADING_KIND, fieldKind("summary")]), a: pick(WORDS), b: pick(WORDS) },
  ({ kind, a, b }) =>
    Effect.gen(function* () {
      const path = `${kind.path}${a}\\${b}.md`;
      const disk = { [SETTINGS]: blocks([kind]), [path]: withoutSummary(kind, "no heading") };
      const { exit, printed, reported } = yield* run([kind.name], { files: disk });

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(printed.map(fields)).toEqual([[kind.prompt], [path, ""]]);
      expect(reported.map(shape)).toEqual([
        { code: NO_SUMMARY, severity: "error", place: { _tag: "repo", path: "." } },
      ]);
      expect(reported[0]?.message).toContain(path);
    }),
  check(20, 50),
);

// Plants: escape only the tab; leave `\` unescaped.
it.effect.prop(
  "L7 property: every line has exactly the fields its verb promises, three for a kind, one for the prompt and two for a record, and undoing the escape on each field gives back its text",
  {
    prompts: Arbitrary.array(unsafeText, { minLength: 2, maxLength: 2 }),
    files: Arbitrary.array(Arbitrary.all({ stem: unsafeStem, summary: unsafeText }), {
      minLength: 1,
      maxLength: 5,
    }),
  },
  ({ prompts, files }) =>
    Effect.gen(function* () {
      const field = { ...fieldKind("summary"), prompt: prompts[0] ?? "" };
      const heading = { ...HEADING_KIND, prompt: prompts[1] ?? "" };
      const disk: Record<string, string> = {
        [SETTINGS]: blocks([field, heading]),
        [`${heading.path}first.md`]: withSummary(heading, "A note"),
      };
      const expected = new Map<string, string>();

      files.forEach(({ stem, summary }, n) => {
        const path = `${field.path}${n}-${stem}.md`;

        disk[path] = withSummary(field, summary);
        expected.set(path, summary);
      });

      const listing = yield* run([], { files: disk });

      expect(listing.printed.map((line) => line.split("\t").length)).toEqual([3, 3]);
      expect(listing.printed.map(fields)).toEqual([
        [field.name, field.path, field.prompt],
        [heading.name, heading.path, heading.prompt],
      ]);

      const kind = yield* run([field.name], { files: disk });
      const sorted = [...expected].sort((a, b) => byCodeUnits(a[0], b[0]));

      expect(kind.printed.map((line) => line.split("\t").length)).toEqual([
        1,
        ...sorted.map(() => 2),
      ]);
      expect(kind.printed.map(fields)).toEqual([
        [field.prompt],
        ...sorted.map(([path, summary]) => [path, summary]),
      ]);
    }),
  check(25, 100),
);

/** Three kinds in fixed folders, each with drawn records, some with no summary; the third's folder is not there. */
const LOGS: KindText = { name: "logs", path: "logs/", prompt: "Logs, one per day." };

// Plant: report every kind's findings for one kind, as `check` will.
it.effect.prop(
  "L8 property: `records <kind>` reports only that kind's diagnostics, never another kind's",
  { notes: drawnRecords, pages: drawnRecords, chosen: pick([0, 1, 2]) },
  ({ notes, pages, chosen }) =>
    Effect.gen(function* () {
      const pagesKind = fieldKind("summary");
      const all = [HEADING_KIND, pagesKind, LOGS];
      const disk: Record<string, string> = { [SETTINGS]: blocks(all) };
      const fill = (kind: KindText, drawn: typeof notes) =>
        drawn.forEach(({ name, fault }, n) => {
          disk[`${kind.path}${name}-${n}.md`] =
            fault === "none" ? withSummary(kind, "A record") : withoutSummary(kind, fault);
        });

      fill(HEADING_KIND, notes);
      fill(pagesKind, pages);

      const kind = Arr.getUnsafe(all, chosen);
      const { reported } = yield* run([kind.name], { files: disk });
      const folder = kind.path.slice(0, -1);

      for (const { place } of reported) {
        const path = place._tag === "repo" ? place.path : "";

        expect(path === folder || path.startsWith(kind.path), `${kind.name}: ${path}`).toBe(true);
      }

      const own =
        kind === LOGS
          ? 1
          : (kind === HEADING_KIND ? notes : pages).filter((r) => r.fault !== "none").length;

      expect(reported.length).toBe(own);
    }),
  check(25, 100),
);

// Plant: add a `--direct` flag to the command.
it.effect.prop(
  "L9 property: `records --direct` and `records <kind> --direct` stop with effect/cli's unrecognized-flag error and report nothing",
  { drawn: kinds },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = some(drawn);

      for (const args of [["--direct"], [Arr.getUnsafe(all, 0).name, "--direct"]]) {
        const { exit, reported } = yield* run(args, { files: filled(all) });

        expect(tags(exit), args.join(" ")).toContain("UnrecognizedOption");
        expect(reported, args.join(" ")).toEqual([]);
      }
    }),
  check(10, 25),
);

// Plant (ticket 3668): keep `records/map-too-long` in the subcommand's codes.
it.effect(
  "L8 scenario (ticket 3668): the subcommand declares exactly `records/no-history`, `records/no-summary`, `records/no-folder` and `records/unknown-kind`; `records check` on kinds with no `check` prints nothing and reports `records/unknown-kind`, and on a kind named `check` lists it",
  () =>
    Effect.gen(function* () {
      const codes = subcommand.diagnostics.map(({ code }) => code);

      expect(codes.toSorted(byCodeUnits)).toEqual([
        "records/no-folder",
        "records/no-history",
        "records/no-summary",
        "records/unknown-kind",
      ]);

      const unknown = yield* run(["check"], { files: filled([HEADING_KIND]) });

      expect(Exit.isSuccess(unknown.exit), String(unknown.exit)).toBe(true);
      expect(unknown.printed).toEqual([]);
      expect(unknown.reported.map(shape)).toEqual([
        { code: UNKNOWN_KIND, severity: "error", place: { _tag: "repo", path: "." } },
      ]);

      const named: KindText = { name: "check", path: "checks/", prompt: "Checks, one per day." };
      const known = yield* run(["check"], { files: filled([HEADING_KIND, named]) });

      expect(Exit.isSuccess(known.exit), String(known.exit)).toBe(true);
      expect(known.printed.map(fields)).toEqual([
        [named.prompt],
        ["checks/first.md", about("checks/first.md")],
      ]);
      expect(known.reported).toEqual([]);
    }),
);

// Plant: `Console.error` each diagnostic in the handler beside its report.
it.effect.prop(
  "L12 property: on a repo that holds every class above, no verb writes to standard error: Records prints no diagnostic itself",
  { notes: drawnRecords, prompt: unsafeText, stem: unsafeStem, a: pick(WORDS), b: pick(WORDS) },
  ({ notes, prompt, stem, a, b }) =>
    Effect.gen(function* () {
      const pages = { ...fieldKind("summary"), prompt };
      const all = [HEADING_KIND, pages, LOGS];
      const disk: Record<string, string> = {
        [SETTINGS]: blocks(all),
        [`${pages.path}${stem}.md`]: withSummary(pages, prompt),
        [`${pages.path}${a}\\${b}.md`]: withoutSummary(pages, "no field"),
      };

      notes.forEach(({ name, fault }, n) => {
        disk[`${HEADING_KIND.path}${name}-${n}.md`] =
          fault === "none"
            ? withSummary(HEADING_KIND, "A note")
            : withoutSummary(HEADING_KIND, fault);
      });

      for (const args of [[], ...all.map((kind) => [kind.name]), ["Notes"]]) {
        const { exit, written, reported } = yield* run(args, { files: disk });

        expect(Exit.isSuccess(exit), `${args.join(" ")}: ${String(exit)}`).toBe(true);
        expect(written, args.join(" ")).toEqual([]);

        // Every verb but the list of kinds and the notes, whose drawn records may all have a summary, has a report.
        if (args.length > 0 && args[0] !== HEADING_KIND.name) {
          expect(reported.length, args.join(" ")).toBeGreaterThan(0);
        }
      }
    }),
  check(10, 25),
);

// Plant: catch the layer's `SettingsError` in the handler and list the kinds there are.
it.effect.prop(
  "L15 property: on settings with a kind named `search` (ticket 3668: no longer `check`), `records` and `records <kind>` stop with the start's settings failure, print nothing and report nothing",
  { drawn: kinds },
  ({ drawn }) =>
    Effect.gen(function* () {
      const all = some(drawn);
      const disk = filled(all);

      disk[SETTINGS] = blocks([
        ...all,
        { name: "search", path: "search-folder/", prompt: "Never listed." },
      ]);

      for (const args of [[], [Arr.getUnsafe(all, 0).name]]) {
        const { exit, printed, reported } = yield* run(args, { files: disk });

        expect(tags(exit), args.join(" ")).toContain("SettingsError");
        expect(printed, args.join(" ")).toEqual([]);
        expect(reported, args.join(" ")).toEqual([]);
      }
    }),
  check(10, 25),
);

// Plant: read the kinds from the setting group directly, past the service.
it.effect.prop(
  "L16 property: `records` makes a `records.kinds` span, and `records <kind>` a `records.list` span for that kind",
  { drawn: kinds, chosen: pick([0, 1, 2, 3, 4, 5]) },
  ({ drawn, chosen }) =>
    Effect.gen(function* () {
      const all = some(drawn);
      const kind = Arr.getUnsafe(all, chosen % all.length);
      const spans: Array<Tracer.NativeSpan> = [];
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);

          spans.push(span);

          return span;
        },
      });

      yield* run([], { files: filled(all) }).pipe(Effect.withTracer(tracer));

      expect(spans.map((span) => span.name)).toContain("records.kinds");

      spans.length = 0;
      yield* run([kind.name], { files: filled(all) }).pipe(Effect.withTracer(tracer));

      const lists = spans.filter((span) => span.name === "records.list");

      expect(lists.map((span) => span.attributes.get("kalfa.records.kind"))).toEqual([kind.name]);
      expect(spans.map((span) => span.name)).toContain("records.kinds");
    }),
  check(10, 25),
);

// Plant: print the prompt first.
it.effect.prop(
  "L17 property (ticket 3667): `records list <kind>` prints exactly the lines `records <kind>` prints after its prompt line, and reports the same, for a known kind, a kind with no folder and a name no kind has",
  {
    drawn: kinds,
    chosen: pick([0, 1, 2, 3, 4, 5]),
    notes: drawnRecords,
    how: pick(["known", "no folder", "unknown"] as const),
  },
  ({ drawn, chosen, notes, how }) =>
    Effect.gen(function* () {
      const all = some(drawn);
      const kind = Arr.getUnsafe(all, chosen % all.length);
      const disk = filled(all);

      notes.forEach(({ name, fault }, n) => {
        disk[`${kind.path}${name}-${n}.md`] =
          fault === "none" ? withSummary(kind, about(name)) : withoutSummary(kind, fault);
      });

      if (how === "no folder") {
        for (const path of Object.keys(disk)) {
          if (path.startsWith(kind.path)) {
            delete disk[path];
          }
        }
      }

      const name = how === "unknown" ? `${kind.name}-not` : kind.name;

      if (how === "unknown" && all.some((each) => each.name === name)) {
        return;
      }

      const listed = yield* run([name], { files: disk });
      const bare = yield* run(["list", name], { files: disk });

      expect(Exit.isSuccess(bare.exit), String(bare.exit)).toBe(true);
      expect(bare.printed).toEqual(how === "unknown" ? [] : listed.printed.slice(1));
      expect(bare.reported).toEqual(listed.reported);
    }),
  check(25, 100),
);

// Plant: ask `History` for the root's remotes in the kinds' list.
it.effect.prop(
  "L19 property (ticket 3667): `records`, `records <kind>` and `records list <kind>` run with a `History` that dies on any call, so no listing verb reads git history",
  { drawn: kinds, chosen: pick([0, 1, 2, 3, 4, 5]) },
  ({ drawn, chosen }) =>
    Effect.gen(function* () {
      const all = some(drawn);
      const kind = Arr.getUnsafe(all, chosen % all.length);

      for (const args of [[], [kind.name], ["list", kind.name]]) {
        const { exit, printed } = yield* run(args, { files: filled(all) });

        expect(Exit.isSuccess(exit), `${args.join(" ")}: ${String(exit)}`).toBe(true);
        expect(printed.length, args.join(" ")).toBeGreaterThan(0);
      }
    }),
  check(15, 50),
);

// Plant (ticket 3668): list a kind's files with `git ls-files` through the spawner.
it.effect.prop(
  "L9 property (ticket 3668): `records`, `records <kind>` and `records list <kind>` succeed on the subcommand's own layer, its real `History.layer` over a spawner that dies on any spawn: nothing starts a process to list",
  { drawn: kinds, chosen: pick([0, 1, 2, 3, 4, 5]) },
  ({ drawn, chosen }) =>
    Effect.gen(function* () {
      const all = some(drawn);
      const kind = Arr.getUnsafe(all, chosen % all.length);

      for (const args of [[], [kind.name], ["list", kind.name]]) {
        const { exit, printed } = yield* runOwn(args, { files: filled(all) });

        expect(Exit.isSuccess(exit), `${args.join(" ")}: ${String(exit)}`).toBe(true);
        expect(printed.length, args.join(" ")).toBeGreaterThan(0);
      }
    }),
  check(15, 50),
);

// Plant (ticket 3668): run the folder check on a globs kind, so it reports `records/no-folder`.
it.effect.prop(
  "L6 property (ticket 3668): `records` prints a globs kind's line as its name, its globs joined by one space, and its prompt, beside folder kinds' lines as before; `records <globs kind>` with no file matching prints only its prompt and reports nothing",
  {
    drawn: kinds,
    globs: Arbitrary.array(goodGlob, { minLength: 1, maxLength: 4 }),
    at: pick([0, 1, 2, 3, 4, 5, 6]),
  },
  ({ drawn, globs, at }) =>
    Effect.gen(function* () {
      const name = "named-by-globs";
      const own = globsKind(name, globs);
      const all = [...drawn];

      all.splice(at % (drawn.length + 1), 0, own);

      // Each folder kind holds one record; nothing on the disk is named `NONE.md`, so a glob of it matches nothing.
      const disk = { ...filled(drawn), [SETTINGS]: blocks(all) };
      const listing = yield* run([], { files: disk });

      expect(Exit.isSuccess(listing.exit), String(listing.exit)).toBe(true);
      expect(listing.printed.map(fields)).toEqual(
        all.map((kind) =>
          kind === own ? [name, globs.join(" "), own.prompt] : [kind.name, kind.path, kind.prompt],
        ),
      );
      expect(listing.reported).toEqual([]);

      const none = globsKind(name, ["**/NONE.md"]);
      const empty = yield* run([name], {
        files: { ...filled(drawn), [SETTINGS]: blocks([...drawn, none]) },
      });

      expect(Exit.isSuccess(empty.exit), String(empty.exit)).toBe(true);
      expect(empty.printed.map(fields)).toEqual([[none.prompt]]);
      expect(empty.reported).toEqual([]);
    }),
  check(25, 100),
);
