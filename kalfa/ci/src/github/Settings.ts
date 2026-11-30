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
import { Duration, Option, Schema } from "effect";
import { BranchPrefix } from "./Branch.ts";

/**
 * Schema for a workflow file's name, as `check.yaml`: letters, digits, `_`, `.` and `-`, ending `.yml` or `.yaml`.
 *
 * @category models
 */
export const Workflow = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]+\.ya?ml$/u)).pipe(
  Schema.brand("@kalfa/ci/github/Workflow"),
);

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

/**
 * Schema for the look-back: a length of time above zero and at most 400 days, as `6 hours`, in config's duration text.
 *
 * **Details**
 *
 * `Infinity`, a negative length and zero are refused by the duration text, and a length past 400 days by the bound, so `list` never looks forward and
 * never reaches a date out of range.
 *
 * @category models
 */
export const Lookback = Setting.DurationText.check(
  Schema.makeFilter(
    (text: string) =>
      Option.exists(Schema.decodeUnknownOption(Schema.DurationFromString)(text), (length) =>
        Duration.isLessThanOrEqualTo(length, LONGEST_LOOKBACK),
      ) || "a length of time of at most 400 days, the longest GitHub keeps a run",
  ),
).pipe(Schema.brand("@kalfa/ci/github/Lookback"));

/**
 * `ci.github.workflow`, the workflow file that is the repository's build. It has no default: only the repository knows which one it is.
 *
 * @category settings
 */
export const workflow = Setting.make("ci.github.workflow", Workflow).pipe(
  Setting.withDescription("The workflow file a push to CI's branch starts as the build, as check.yaml."),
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
 * Every setting of the GitHub host, for an app to join into its own group.
 *
 * @category settings
 */
export const all = [workflow, branchPrefix, pageSize, lookback] as const;

/**
 * The values the GitHub host reads: the app's own, or any record with these fields. A plain text or number does not compile.
 *
 * @category models
 */
export type Values = Pick<SettingGroup.Values<typeof all>, "workflow" | "branchPrefix" | "pageSize" | "lookback">;
