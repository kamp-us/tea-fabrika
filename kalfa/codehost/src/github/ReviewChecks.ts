import type { CommitId } from "@kalfa/git/CommitId";
import * as GitHub from "@kalfa/github";
import { DateTime, Effect, Option, Redacted, Schema, Stream } from "effect";

import type { ChangeRequestId } from "../ChangeRequest.ts";
import { Check, CheckName, type CheckState } from "../Check.ts";
import { HostUnreadable } from "../Errors.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { Review } from "../Review.ts";
import type { Most } from "../Settings.ts";
import { readError, split } from "./Client.ts";
import { asWritten } from "./Mentions.ts";
import { CombinedStatus, ListCheckRuns, ListReviews, UnfinishedRunStatus } from "./Routes.ts";

const PAGE = { per_page: 100 } as const;

const unreadable = (cause: Schema.SchemaError) =>
  new HostUnreadable({ cause: Redacted.make(cause) });

const ReviewUser = Schema.Struct({ id: Schema.Unknown, login: Schema.Unknown });

/** Surviving answers in the route's chronological order, bounded before the core projects by reviewer. */
export const reviews = (id: ChangeRequestId, most: Most) =>
  GitHub.pages(ListReviews, {
    params: { ...split(id.repository), pull_number: id.number },
    query: PAGE,
  }).pipe(
    Stream.mapError(readError),
    Stream.flattenIterable,
    Stream.filter((row) => row.state === "APPROVED" || row.state === "CHANGES_REQUESTED"),
    Stream.mapEffect(
      Effect.fnUntraced(function* (row) {
        const user = yield* Schema.decodeUnknownEffect(ReviewUser)(row.user).pipe(
          Effect.mapError(unreadable),
        );
        if (user.login === "ghost") return yield* new HostUnreadable({});
        return yield* Schema.decodeUnknownEffect(Review)({
          _tag: row.state === "APPROVED" ? "Approve" : "AskForChanges",
          reviewer: { id: user.id, name: user.login },
          commit: row.commit_id,
        }).pipe(Effect.mapError(unreadable));
      }),
    ),
    Stream.take(most + 1),
    Stream.runCollect,
  );

const Verdict = Schema.Union([
  Schema.Struct({
    status: UnfinishedRunStatus,
    conclusion: Schema.Null,
  }),
  Schema.Struct({
    status: Schema.Literal("completed"),
    conclusion: Schema.Literals([
      "action_required",
      "success",
      "failure",
      "timed_out",
      "neutral",
      "skipped",
      "cancelled",
      "stale",
    ]),
  }),
]);

const conclusionState: Readonly<
  Record<NonNullable<(typeof Verdict.Type)["conclusion"]>, CheckState>
> = {
  action_required: "Pending",
  success: "Passed",
  failure: "Failed",
  timed_out: "Failed",
  neutral: "None",
  skipped: "None",
  cancelled: "None",
  stale: "None",
};

const Noted = Schema.Struct({ summary: Schema.NonEmptyString });

/** The text a run's `output` holds, as GitHub has it. Any app may have written it, so whatever holds no text is no summary. */
export const heldSummary = (output: unknown): string | undefined =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Noted)(output))?.summary;

/** A single run's current answer, without the timestamps used only to compare rows. */
export const checkFromRun = (row: {
  readonly name: string;
  readonly status: string;
  readonly conclusion: unknown;
  readonly output?: unknown;
}) =>
  Schema.decodeUnknownEffect(Verdict)(row).pipe(
    Effect.mapError(unreadable),
    Effect.map((verdict) => {
      const summary = heldSummary(row.output);
      return new Check({
        name: CheckName.make(row.name),
        state: verdict.status === "completed" ? conclusionState[verdict.conclusion] : "Pending",
        ...(summary === undefined ? {} : { summary: asWritten(summary) }),
      });
    }),
  );

/** What each state of a commit status comes to. */
export const statusState = {
  pending: "Pending",
  success: "Passed",
  failure: "Failed",
  error: "Failed",
} as const;

type CheckCandidate = { readonly check: Check; readonly at: DateTime.Utc | null };

const candidate = (name: string, state: CheckState, at: DateTime.Utc | null): CheckCandidate => ({
  check: new Check({ name: CheckName.make(name), state }),
  at,
});

const byTime = (left: CheckCandidate, right: CheckCandidate) =>
  left.at === null
    ? right.at === null
      ? 0
      : -1
    : right.at === null
      ? 1
      : DateTime.Order(left.at, right.at);

// Untimed candidates are provisionally placed first, but may be newest. Only those and the greatest
// known instant can win. A different state among them means the host did not give a trustworthy answer.
const orderedChecks = (candidates: ReadonlyArray<CheckCandidate>) => {
  const ordered = candidates.toSorted(byTime);
  const winners = new Map<CheckName, CheckCandidate>();
  for (const row of ordered.toReversed()) {
    const last = winners.get(row.check.name);
    if (last === undefined) winners.set(row.check.name, row);
    else if ((row.at === null || byTime(row, last) === 0) && row.check.state !== last.check.state) {
      return Effect.fail(new HostUnreadable({}));
    }
  }
  return Effect.succeed(ordered.map(({ check }) => check));
};

/** Candidate checks from both sources, bounded together before the core folds by exact name. */
export const checks = (repository: RepositoryPath, commit: CommitId, most: Most) => {
  const params = { ...split(repository), ref: commit };
  const statuses = GitHub.pages(CombinedStatus, { params, query: PAGE }).pipe(
    Stream.mapError(readError),
    Stream.mapEffect((page) =>
      page.sha === commit ? Effect.succeed(page.statuses) : Effect.fail(new HostUnreadable({})),
    ),
    Stream.flattenIterable,
    Stream.map((row) => candidate(row.context, statusState[row.state], row.updated_at)),
  );
  const runs = GitHub.pages(ListCheckRuns, { params, query: { ...PAGE, filter: "all" } }).pipe(
    Stream.mapError(readError),
    Stream.mapEffect(({ check_runs }) =>
      check_runs.some((row) => row.head_sha !== commit)
        ? Effect.fail(new HostUnreadable({}))
        : Effect.succeed(check_runs),
    ),
    Stream.flattenIterable,
    Stream.mapEffect((row) =>
      Effect.map(checkFromRun(row), (check) => ({
        check,
        at: row.status === "completed" ? row.completed_at : row.started_at,
      })),
    ),
  );
  return statuses.pipe(
    Stream.concat(runs),
    Stream.take(most + 1),
    Stream.runCollect,
    Effect.flatMap((rows) =>
      rows.length > most ? Effect.succeed(rows.map(({ check }) => check)) : orderedChecks(rows),
    ),
  );
};
