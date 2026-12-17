// The `records` command reports what it finds through Diagnostics, so `kalfa` prints it and picks the exit code
// (.kalfa/quests/dogfood-kalfa-PLAN.md, laws R1 to R7). A runbook finding is an error, a map finding a warning, and
// the command itself succeeds whatever it finds. The repo is held in memory (Records.test-support.ts), and the
// reports are read back from `TestDiagnostics`.
import { expect, it } from "@effect/vitest";
import type * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import { runsFor } from "@kampus/vitest";
import { Effect, Exit, Layer, Option, Path, Schema } from "effect";
import { Command } from "effect/cli";
import { TestConsole } from "effect/testing";

import { records } from "./cli.ts";
import { Finding } from "./Finding.ts";
import {
  cliLayers,
  fileLines,
  HEADINGS,
  ROOT,
  runbook,
  SKILL,
  slug,
  Words,
  world,
} from "./Records.test-support.ts";
import * as Runbooks from "./Runbooks.ts";

const check = { arbitrary: { seed: 119120, runs: runsFor({ fast: 25, full: 100 }) } };

/** The code each runbook rule is reported under. */
const CODES = {
  summary: "records/no-summary",
  heading: "records/missing-heading",
  unlinked: "records/unlinked-runbook",
  dangling: "records/dangling-link",
} as const;

const MAP_CODE = "records/map-too-long";

/** Runs `records ...args` on the repo: its exit, the lines it wrote to standard output, and what it reported. */
const run = (args: ReadonlyArray<string>, files: Record<string, string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const root = path.resolve();
    // The console keeps every line of the test: this run's are those after what was already there.
    const already = (yield* TestConsole.logLines).length;

    const { exit, reported } = yield* Effect.gen(function* () {
      const exit = yield* Effect.exit(Command.runWith(records, { version: "0.0.0" })(args));

      return { exit, reported: yield* TestDiagnostics.reported };
    }).pipe(Effect.provide(Layer.merge(cliLayers(root, files), TestDiagnostics.layer)));

    const printed = (yield* TestConsole.logLines)
      .slice(already)
      .flatMap((line) => String(line).split("\n"));

    return { exit, printed, reported };
  }).pipe(Effect.provide(Path.layer));

const said = (text: string) => text.trim().length > 0;

/** A report without its words: its code, severity and place. */
const shape = ({ code, severity, place }: Diagnostic.Reported) => ({ code, severity, place });

const byJson = <A>(list: ReadonlyArray<A>) =>
  [...list].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

const Over = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }));

// (a) and (b): sev runbooks that may each break several rules at once: a blank `summary` after a few drawn
// frontmatter lines (so it sits on a line past 1), any of the five headings left out (each reported at line 1), and
// not being linked from the skill. A runbook that breaks none is left unlinked, so each has a finding. The skill may
// link a sev runbook that is not there, after drawn words, so a dangling link's line moves.
const Fault = Schema.Struct({
  before: Schema.Array(Schema.Literals(["title: a runbook", "owner: the lead", "kind: sev"])).check(
    Schema.isBetweenLength(0, 3),
  ),
  blank: Schema.Boolean,
  missing: Schema.Array(Schema.Literals(HEADINGS)).check(Schema.isBetweenLength(0, 3)),
  unlinked: Schema.Boolean,
  name: Words,
});

const Drawn = {
  faults: Schema.Array(Fault).check(Schema.isBetweenLength(1, 4)),
  dangling: Schema.Boolean,
  padding: Words,
};

/** A sev runbook's text: the drawn frontmatter lines, then its summary, blank or not, and the headings it keeps. */
const sevText = ({ before, blank, missing }: typeof Fault.Type) =>
  `${[
    "---",
    ...before,
    blank ? 'summary: ""' : "summary: what happened and when to open this file",
    "---",
    "",
    "# A runbook",
    "",
    ...HEADINGS.filter((h) => !missing.includes(h)).flatMap((h) => [
      `## ${h}`,
      "",
      "- [ ] a step",
      "",
    ]),
  ].join("\n")}\n`;

/** The repo of drawn runbook faults: each sev runbook breaks its rules, and the skill links the linked ones. */
const runbooks = ({
  faults,
  dangling,
  padding,
}: {
  readonly faults: ReadonlyArray<typeof Fault.Type>;
  readonly dangling: boolean;
  readonly padding: ReadonlyArray<string>;
}) => {
  const files: Record<string, string> = {};
  const linked: Array<string> = [];

  faults.forEach((fault, i) => {
    const path = `.kalfa/runbooks/sev-${i}-${slug(fault.name)}.md`;
    files[path] = sevText(fault);

    const clean = !fault.blank && fault.missing.length === 0;

    if (!fault.unlinked && !clean) {
      linked.push(path);
    }
  });

  files[SKILL] = `${[
    "# The sev skill",
    "",
    ...padding.map((word) => `${word}.`),
    ...linked.map((path, i) => `- [runbook ${i}](../../../${path})`),
    ...(dangling ? ["- [gone](../../../.kalfa/runbooks/sev-gone.md)"] : []),
  ].join("\n")}\n`;

  return files;
};

/** The runbook findings the check itself gives on a repo. */
const findings = (files: Record<string, string>) =>
  Runbooks.check(ROOT).pipe(
    Effect.map((all) => all.filter(Finding.guards.runbook)),
    Effect.provide(world(ROOT, files)),
  );

// Plants: map `unlinked` to `records/unlinked-runbook` with severity `warning`; drop `line` from the place.
it.effect.prop(
  "R1 property: each runbook finding gives exactly one report, an error under the code its rule maps to, at its path and line, with a message and a hint; the command succeeds",
  Drawn,
  (drawn) =>
    Effect.gen(function* () {
      const files = runbooks(drawn);
      const found = yield* findings(files);
      const { exit, reported } = yield* run(["check", "runbook"], files);

      expect(Exit.isSuccess(exit), "a finding never fails the command").toBe(true);
      expect(found.length, "the drawn repo has findings").toBeGreaterThan(0);

      expect(byJson(reported.map(shape)), JSON.stringify(reported)).toEqual(
        byJson(
          found.map(({ path, line, rule }) => ({
            code: CODES[rule],
            severity: "error",
            place: { _tag: "repo", path, line },
          })),
        ),
      );

      for (const report of reported) {
        expect(said(report.message) && said(report.hint)).toBe(true);
      }

      // What a rule names, a heading or a link's target, is in the message of the report at its place.
      for (const { path, line, rule, raw } of found.filter(({ raw }) => raw !== "")) {
        const named = reported.some(
          (report) =>
            report.code === CODES[rule] &&
            report.place._tag === "repo" &&
            report.place.path === path &&
            report.place.line === line &&
            report.message.includes(raw),
        );

        expect(named, `${rule} ${raw}: ${JSON.stringify(reported)}`).toBe(true);
      }
    }),
  check,
);

// (m): an `AGENTS.md` at the root or one folder down, 10 lines either side of the limit.
const Sized = {
  change: Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 10 })),
  folder: Schema.Option(Words),
  name: Schema.Literals(["check", "map"]),
};

// Plants: make the map severity `error`; report at `lines >= max`.
it.effect.prop(
  "R2 property: a map over the limit gives one warning under records/map-too-long at its path and no line; a map at or under the limit gives none; the command succeeds",
  Sized,
  ({ change, folder, name }) =>
    Effect.gen(function* () {
      const path = Option.match(folder, {
        onNone: () => "AGENTS.md",
        onSome: (words) => `${slug(words)}/AGENTS.md`,
      });

      const args = name === "check" ? ["check"] : ["check", "map"];
      const { exit, reported } = yield* run(args, { [path]: fileLines(200 + change, 8) });

      expect(Exit.isSuccess(exit), "a warning never fails the command").toBe(true);
      expect(reported.map(shape)).toEqual(
        change > 0 ? [{ code: MAP_CODE, severity: "warning", place: { _tag: "repo", path } }] : [],
      );

      for (const report of reported) {
        expect(said(report.message) && said(report.hint)).toBe(true);
      }

      // The limit itself, at each drawn place: a map of exactly 200 lines is not over it.
      const limit = yield* run(args, { [path]: fileLines(200, 8) });

      expect(limit.reported, "a map at the limit").toEqual([]);
    }),
  check,
);

// (c): a map at or under the limit, and sev runbooks that each pass every rule, all linked.
const Clean = {
  under: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
  names: Schema.Array(Words).check(Schema.isBetweenLength(0, 4)),
};

// Plants: print the count line when it is empty; fail with `Failed` for zero findings.
it.effect.prop(
  "R3 property: a repo with nothing to report gives no report and writes nothing to standard output, and each check succeeds",
  Clean,
  ({ under, names }) =>
    Effect.gen(function* () {
      const paths = names.map((name, i) => `.kalfa/runbooks/sev-${i}-${slug(name)}.md`);
      const files: Record<string, string> = {
        "AGENTS.md": fileLines(200 - under, 8),
        ...Object.fromEntries(paths.map((path) => [path, runbook("none", HEADINGS, "")])),
        [SKILL]: `${paths.map((path, i) => `- [runbook ${i}](../../../${path})`).join("\n")}\n`,
      };

      for (const args of [["check"], ["check", "map"], ["check", "runbook"]]) {
        const { exit, printed, reported } = yield* run(args, files);

        expect(printed, args.join(" ")).toEqual([]);
        expect(reported, args.join(" ")).toEqual([]);
        expect(Exit.isSuccess(exit), args.join(" ")).toBe(true);
      }
    }),
  check,
);

const codes = (reported: ReadonlyArray<Diagnostic.Reported>) => [
  ...new Set(reported.map(({ code }) => code)),
];

// Plant: set `ALL` to `["map", "runbook"]`.
it.effect.prop(
  "R4 property: `check` and `check map` run only the map check, and `check runbook` only the runbook check",
  { ...Drawn, over: Over },
  ({ over, ...drawn }) =>
    Effect.gen(function* () {
      const files = { ...runbooks(drawn), "AGENTS.md": fileLines(200 + over, 8) };

      for (const args of [["check"], ["check", "map"]]) {
        const { reported } = yield* run(args, files);

        expect(codes(reported), args.join(" ")).toEqual([MAP_CODE]);
      }

      const { reported } = yield* run(["check", "runbook"], files);

      expect(reported.length).toBeGreaterThan(0);
      expect(codes(reported)).not.toContain(MAP_CODE);
    }),
  check,
);

/** Where a report points, as a path and a line, 0 for none. */
const at = (place: Diagnostic.Place) =>
  place._tag === "repo" ? { path: place.path, line: place.line ?? 0 } : null;

// Plant: drop the `.sort(order)`.
it.effect.prop(
  "R5 property: reports come in path order, then line order",
  Drawn,
  (drawn) =>
    Effect.gen(function* () {
      const { reported } = yield* run(["check", "runbook"], runbooks(drawn));
      const places = reported.map(({ place }) => at(place));

      expect(places.length, "the drawn repo has findings").toBeGreaterThan(0);

      const sorted = [...places].sort((a, b) =>
        a!.path < b!.path ? -1 : a!.path > b!.path ? 1 : a!.line - b!.line,
      );

      expect(places).toEqual(sorted);
    }),
  check,
);

// (p): a path every check takes, which `Diagnostic.Place` refuses: a runbook named with a `\`, or an `AGENTS.md` one
// folder down in a folder whose name holds a `:`.
const Refused = {
  kind: Schema.Literals(["runbook", "map"]),
  first: Words,
  second: Words,
};

// Plant: pass the raw path to the place (the report dies, the run fails).
it.effect.prop(
  "R6 property: a finding whose path Diagnostic.Place refuses is reported once, at the whole repo, with the path in its message, and the run does not die",
  Refused,
  ({ kind, first, second }) =>
    Effect.gen(function* () {
      const path =
        kind === "runbook"
          ? `.kalfa/runbooks/${slug(first)}\\${slug(second)}.md`
          : `${slug(first)}:${slug(second)}/AGENTS.md`;

      const text = kind === "runbook" ? runbook("summary", [], "") : fileLines(201, 8);
      const { exit, reported } = yield* run(kind === "runbook" ? ["check", "runbook"] : ["check"], {
        [path]: text,
      });

      expect(Exit.isSuccess(exit), String(exit)).toBe(true);
      expect(reported.map(({ place }) => place)).toEqual([{ _tag: "repo", path: "." }]);
      expect(reported[0]!.message).toContain(path);
    }),
  check,
);

// Plant: `Console.log` the old words beside the report.
it.effect.prop(
  "R7 property: no report is written to standard output",
  { ...Drawn, over: Over },
  ({ over, ...drawn }) =>
    Effect.gen(function* () {
      const files = { ...runbooks(drawn), "AGENTS.md": fileLines(200 + over, 8) };

      for (const args of [["check"], ["check", "runbook"]]) {
        const { printed } = yield* run(args, files);

        expect(printed, args.join(" ")).toEqual([]);
      }
    }),
  check,
);
