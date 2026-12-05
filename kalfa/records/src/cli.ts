/**
 * `./cli`: the `records` subcommand that `kalfa` finds through this package's `kalfa.cli` field. One command so far:
 *
 *   kalfa records check [map|runbook]
 *
 * `check` runs the map check, or the one named, in the folder it is run in (the repo's root). The runbook check runs
 * only by its name. Each finding is reported through Diagnostics, in path order, then line order: a runbook finding is
 * an error and a map finding a warning. `check` prints nothing itself and never fails for a finding: `kalfa` prints
 * each report and ends 1 when one is an error.
 */
import * as Subcommand from "@kalfa/cli/Subcommand";
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import { Effect, Option, Path, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import type { Finding } from "./Finding.ts";
import { Finding as Findings, type RunbookRule } from "./Finding.ts";
import * as MapSize from "./MapSize.ts";
import * as Runbooks from "./Runbooks.ts";
import { Tracked } from "./Tracked.ts";

const MapTooLong = Diagnostic.make("records/map-too-long", {
  explain:
    "An `AGENTS.md`, at the root or one folder down, has more than 200 lines. Claude Code's memory guide says to keep each such file under 200 lines (https://code.claude.com/docs/en/memory), and a short map is followed better. A warning: it never fails the check.",
});

const NoSummary = Diagnostic.make("records/no-summary", {
  explain:
    "A runbook in `.kalfa/runbooks/` has no `summary` in its frontmatter. The summary says in one line what happened and when to open the file.",
});

const MissingHeading = Diagnostic.make("records/missing-heading", {
  explain:
    "A sev runbook, `.kalfa/runbooks/sev-*.md`, lacks one of its five level-two headings: Trigger, Roles, Steps, Exit and Comms.",
});

const UnlinkedRunbook = Diagnostic.make("records/unlinked-runbook", {
  explain: "The sev skill, `.agents/skills/sev/SKILL.md`, does not link this sev runbook, so no one is led to it.",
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
const at = (path: string, line?: number): { readonly place: Diagnostic.Place; readonly named: string } => {
  const place = line === undefined ? { _tag: "repo" as const, path } : { _tag: "repo" as const, path, line };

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

      return Diagnostics.report(code, { severity: "error", message: `${message(raw)}${named}.`, place, hint });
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
    const found = (yield* Effect.forEach(chosen, (each) => checks[each](root), { concurrency: 1 })).flat().sort(order);

    yield* Effect.forEach(found, report, { discard: true });
  }),
).pipe(Command.withDescription("Check the instruction files' size; the runbooks by name"));

/**
 * The `records` command: the checks on our records.
 *
 * @category utils
 */
export const records = Command.make("records").pipe(
  Command.withDescription("The checks on our records"),
  Command.withSubcommands([check]),
);

/**
 * The `records` subcommand for `kalfa`, with the tracked files read through `git ls-files`.
 *
 * @category utils
 */
export const subcommand = Subcommand.make(records, {
  layer: Tracked.layer,
  diagnostics: [MapTooLong, NoSummary, MissingHeading, UnlinkedRunbook, DanglingLink],
});
