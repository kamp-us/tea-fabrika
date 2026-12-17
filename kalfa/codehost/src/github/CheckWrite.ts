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
import { CreateCheckRun, ListNamedCheckRuns, UpdateCheckRun } from "./Routes.ts";

const statePayload = {
  Pending: { status: "queued" },
  Passed: { status: "completed", conclusion: "success" },
  Failed: { status: "completed", conclusion: "failure" },
  None: { status: "completed", conclusion: "neutral" },
} as const;

interface PostCheck {
  readonly name: string;
  readonly state: keyof typeof statePayload;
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

const checkRunId = Effect.fnUntraced(function* (
  params: ReturnType<typeof split>,
  commit: CommitId,
  name: string,
) {
  const query = { check_name: name, filter: "all", per_page: 100 } as const;
  const pages = yield* pagesInOrder(
    GitHub.pages(ListNamedCheckRuns, { params: { ...params, ref: commit }, query }),
    query,
  ).pipe(Stream.runCollect, Effect.mapError(lookupError));

  const runs = pages.flatMap((page) => page.check_runs);
  // A repeated ID does not prove that the whole list was visible.
  const visible = new Set(runs.map(({ id }) => id)).size;
  const matches = new Set(runs.filter((run) => hasKey(run, commit, name)).map(({ id }) => id));
  if (matches.size > 1 || pages.some((page) => page.total_count > visible)) {
    return yield* new HostRefused({ reason: "denied" });
  }

  return matches.values().next().value;
});

const postCheck = Effect.fnUntraced(function* (
  repository: RepositoryPath,
  commit: CommitId,
  post: PostCheck,
) {
  const params = split(repository);
  const id = yield* checkRunId(params, commit, post.name);
  const state = statePayload[post.state];
  const answer = yield* (
    id === undefined
      ? GitHub.call(CreateCheckRun, {
          params,
          payload: { name: post.name, head_sha: commit, ...state },
        })
      : GitHub.call(UpdateCheckRun, { params: { ...params, check_run_id: id }, payload: state })
  ).pipe(Effect.mapError(writeError));

  if (!hasKey(answer, commit, post.name) || (id !== undefined && answer.id !== id)) {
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
