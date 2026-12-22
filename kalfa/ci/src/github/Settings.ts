/**
 * The settings `@kalfa/ci/github` reads: the workflow that is the repository's build, the prefix of CI's branches, the page size of each list and how far
 * back a list looks.
 *
 * **Details**
 *
 * An app joins `all` into its own group, which checks each value when the app starts, so a wrong value stops the start with its file and line. How often
 * the host asks GitHub again is `github.poll-interval`, read through `GitHub.poll`.
 */
import { Setting, type SettingGroup } from "@kalfa/config";
import { Duration, Schema } from "effect";

import { BranchPrefix } from "./Branch.ts";

/**
 * Schema for a workflow file's name, as `check.yaml`: letters, digits, `_`, `.` and `-`, ending `.yml` or `.yaml`.
 *
 * @category models
 */
export const Workflow = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]+\.ya?ml$/u))
  .annotate({
    title: "a YAML workflow file name",
    description:
      "Before the lowercase .yml or .yaml extension, use one or more ASCII letters, digits, underscores (_), dots (.) or hyphens (-). Give the file name, not a path, as in check.yaml.",
  })
  .pipe(Schema.brand("@kalfa/ci/github/Workflow"));

/**
 * Schema for how many runs one page of a list holds: a whole number from 1 to 100, GitHub's most for these lists.
 *
 * @category models
 */
export const PageSize = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })).pipe(
  Schema.brand("@kalfa/ci/github/PageSize"),
);

/** The longest look-back: 400 days, the longest GitHub keeps a workflow run's logs. A run older than that is gone, so looking further reads nothing. */
const LONGEST_LOOKBACK = Duration.days(400);

// The units the duration text takes, one spelling each; `s?` adds the plural.
const UNITS = ["nano", "micro", "milli", "second", "minute", "hour", "day", "week"] as const;

/** Every string of `digits.length` digits, leading zeros allowed, at most `digits`: digit by digit, then `digits` itself. */
const atMost = (digits: string): string =>
  [
    ...[...digits].flatMap((digit, at) =>
      digit === "0"
        ? []
        : [String.raw`${digits.slice(0, at)}[0-${Number(digit) - 1}]\d{${digits.length - at - 1}}`],
    ),
    digits,
  ].join("|");

/** Every whole number from 0 below `limit`, no leading zero: the shorter ones by length, the ones of the limit's length digit by digit. */
const below = (limit: bigint): string => {
  const most = `${limit - 1n}`;

  if (most.length === 1) {
    return `[0-${most}]`;
  }

  const same = [...most].flatMap((digit, at) => {
    const first = at === 0 ? 1 : 0;
    const last = Number(digit) - 1;

    return last < first
      ? []
      : [String.raw`${most.slice(0, at)}[${first}-${last}]\d{${most.length - at - 1}}`];
  });

  return String.raw`(?:0|[1-9]\d{0,${most.length - 2}}|${[...same, most].join("|")})`;
};

/** Every fraction of one to three places up to `.digits`, three digits given: for "142", `.0` to `.142` and `.1`, `.14`. */
const fractionUpTo = (digits: string): string =>
  `(?:${[1, 2, 3].map((places) => atMost(digits.slice(0, places))).join("|")})`;

/** The amounts of one unit within LONGEST_LOOKBACK, leading zeros allowed, as the duration text allows them. */
const within = (unit: (typeof UNITS)[number]): string => {
  // The most, in thousandths of the unit: a fraction has at most three places, so this is the largest amount written.
  const most =
    (Duration.toNanosUnsafe(LONGEST_LOOKBACK) * 1000n) / Duration.toNanosUnsafe(`1 ${unit}`);
  const whole = most / 1000n;
  const part = `${most % 1000n}`.padStart(3, "0");

  return String.raw`0*(?:${below(whole)}(?:\.\d{1,3})?|${whole}(?:\.${fractionUpTo(part)})?)\s+${unit}s?`;
};

// 400 days is 57.142857 weeks, so weeks stop at 57.142; any 15-digit count of nanos (the duration text's most) is under 12 days, so the nanos branch
// never refuses what the duration text takes.
const BOUND = new RegExp(`^(?:${UNITS.map(within).join("|")})$`, "u");

/**
 * Schema for the look-back: a length of time above zero and at most 400 days, as `6 hours`, in config's duration text.
 *
 * **Details**
 *
 * Two patterns, so the editor's JSON Schema holds both: the duration text refuses `Infinity`, a negative length and zero, and `BOUND` refuses each
 * unit's amounts past 400 days, so `list` never looks forward and never reaches a date out of range.
 *
 * @category models
 */
export const Lookback = Setting.DurationText.check(Schema.isPattern(BOUND))
  .annotate({
    title: "a length of time above zero, at most 400 days",
    description:
      "Write it as text: a number above zero, white space and a unit from nanos to weeks, such as 6 hours. It is at most 400 days, the longest GitHub keeps a run, and a fraction has at most three places.",
  })
  .pipe(Schema.brand("@kalfa/ci/github/Lookback"));

/**
 * `ci.github.workflow`, the workflow file that is the repository's build. It has no default: only the repository knows which one it is.
 *
 * @category settings
 */
export const workflow = Setting.make("ci.github.workflow", Workflow).pipe(
  Setting.withDescription(
    "The workflow file a push to CI's branch starts as the build, as check.yaml.",
  ),
);

/**
 * `ci.github.branch-prefix`, the prefix of every branch CI makes.
 *
 * @category settings
 */
export const branchPrefix = Setting.make("ci.github.branch-prefix", BranchPrefix).pipe(
  Setting.withDefault(BranchPrefix.make("kalfa-ci")),
  Setting.withDescription("The prefix of the branch CI makes at each build's commit, as kalfa-ci."),
);

/**
 * `ci.github.page-size`, how many runs one page of a list asks for.
 *
 * @category settings
 */
export const pageSize = Setting.make("ci.github.page-size", PageSize).pipe(
  Setting.withDefault(PageSize.make(100)),
  Setting.withDescription("How many workflow runs one page of a list asks GitHub for: 1 to 100."),
);

/**
 * `ci.github.lookback`, how far before `since` a list reads runs, so a run started earlier and still changing is not missed.
 *
 * @category settings
 */
export const lookback = Setting.make("ci.github.lookback", Lookback).pipe(
  Setting.withDefault(Lookback.make("6 hours")),
  Setting.withDescription(
    "How far before the time asked about a list reads runs: 6 hours, the longest job on a GitHub-hosted runner.",
  ),
);

/**
 * `ci.github.log-bytes`, how much of why a job failed its log keeps. An app that takes the proof of builds joins it beside `all`.
 *
 * @category settings
 */
export const logBytes = Setting.make(
  "ci.github.log-bytes",
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
).pipe(
  Setting.withDefault(8192),
  Setting.withDescription("The most bytes of notes or log kept for each failed job of a build."),
);

/**
 * Every setting the GitHub host itself reads, for an app to join into its own group.
 *
 * @category settings
 */
export const all = [workflow, branchPrefix, pageSize, lookback] as const;

/**
 * The values the GitHub host reads: the app's own, or any record with these fields. A plain text or number does not compile.
 *
 * @category models
 */
export type Values = Pick<
  SettingGroup.Values<typeof all>,
  "workflow" | "branchPrefix" | "pageSize" | "lookback"
>;
