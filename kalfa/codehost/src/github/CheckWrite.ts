import type { CommitId } from "@kalfa/git/CommitId";
import * as GitHub from "@kalfa/github";
import { Effect, Redacted, Semaphore, Stream } from "effect";

import { HostRefused, type HostUnavailable, WriteMayHaveApplied } from "../Errors.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import {
  type ClientFailure,
  isNotFound,
  pagesInOrder,
  preflightError,
  split,
  writeError,
} from "./Client.ts";
import { withoutMentions } from "./Mentions.ts";
import { heldSummary } from "./ReviewChecks.ts";
import { CreateCheckRun, ListNamedCheckRuns, UpdateCheckRun } from "./Routes.ts";

const statePayload = {
  Pending: { status: "queued" },
  Passed: { status: "completed", conclusion: "success" },
  Failed: { status: "completed", conclusion: "failure" },
  None: { status: "completed", conclusion: "neutral" },
} as const;

/** The characters GitHub takes in a summary, by its docs. */
const MOST_CHARACTERS = 65_535;

interface PostCheck {
  readonly name: string;
  readonly state: keyof typeof statePayload;
  readonly summary?: string;
}

interface MissingCommit {
  readonly _tag: "MissingCommit";
  readonly cause: Redacted.Redacted<ClientFailure>;
}

const lookupError = (error: ClientFailure): MissingCommit | HostRefused | HostUnavailable =>
  isNotFound(error)
    ? { _tag: "MissingCommit", cause: Redacted.make(error) }
    : preflightError(error);

const hasKey = (
  run: { readonly name: string; readonly head_sha: CommitId },
  commit: CommitId,
  name: string,
): boolean => run.head_sha === commit && run.name === name;

/** The one run to update, and whether it holds a text. None when the name has no run yet. */
const runToUpdate = Effect.fnUntraced(function* (
  params: ReturnType<typeof split>,
  commit: CommitId,
  name: string,
) {
  const query = { check_name: name, filter: "all", per_page: 100 } as const;
  const pages = yield* pagesInOrder(
    GitHub.pages(ListNamedCheckRuns, { params: { ...params, ref: commit }, query }),
    query,
  ).pipe(
    // A page may hold a hundred long texts. None is kept past its page.
    Stream.map(({ total_count, check_runs }) => ({
      total_count,
      runs: check_runs.map(({ output, ...run }) => ({
        ...run,
        noted: heldSummary(output) !== undefined,
      })),
    })),
    Stream.runCollect,
    Effect.mapError(lookupError),
  );

  const runs = pages.flatMap((page) => page.runs);
  // A repeated ID does not prove that the whole list was visible.
  const visible = new Set(runs.map(({ id }) => id)).size;
  const matching = runs.filter((run) => hasKey(run, commit, name));
  const matches = new Set(matching.map(({ id }) => id));
  if (matches.size > 1 || pages.some((page) => page.total_count > visible)) {
    return yield* new HostRefused({ reason: "denied" });
  }

  const [run] = matching;
  return run && { id: run.id, noted: matching.some(({ noted }) => noted) };
});

const postCheck = Effect.fnUntraced(function* (
  repository: RepositoryPath,
  commit: CommitId,
  post: PostCheck,
) {
  const summary = post.summary === undefined ? undefined : withoutMentions(post.summary);
  if (summary !== undefined && [...summary].length > MOST_CHARACTERS) {
    return yield* new HostRefused({ reason: "denied" });
  }

  const params = split(repository);
  const run = yield* runToUpdate(params, commit, post.name);
  const id = run?.id;
  const state = {
    ...statePayload[post.state],
    // GitHub keeps the text that an update leaves out, so one that is there is cleared by name.
    ...(summary !== undefined || run?.noted === true
      ? { output: { title: withoutMentions(post.name), summary: summary ?? "" } }
      : {}),
  };
  const answer = yield* (
    id === undefined
      ? GitHub.call(CreateCheckRun, {
          params,
          payload: { name: post.name, head_sha: commit, ...state },
        })
      : GitHub.call(UpdateCheckRun, { params: { ...params, check_run_id: id }, payload: state })
  ).pipe(Effect.mapError(writeError));

  if (
    !hasKey(answer, commit, post.name) ||
    (id !== undefined && answer.id !== id) ||
    // As GitHub has it: a text that lost its invisible characters calls people.
    heldSummary(answer.output) !== summary
  ) {
    return yield* new WriteMayHaveApplied({ cause: Redacted.make(answer) });
  }

  return answer;
});

/** One writer holds its permit from the first lookup page through the last write response. */
export const make = Effect.map(
  Semaphore.make(1),
  (permit) => (repository: RepositoryPath, commit: CommitId, post: PostCheck) =>
    permit.withPermit(postCheck(repository, commit, post)),
);
