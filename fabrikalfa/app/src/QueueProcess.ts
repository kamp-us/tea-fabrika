/**
 * The queue process: it copies each finished build of the local build host to the local code host as checks, then merges what may merge. It
 * loads no program and runs nothing of a change, and it goes on while the project is down.
 *
 * It saves nothing of its own. What the checks must say is worked out again from the build host's whole history at each start and compared
 * with what is there, so a lost reply or a restart writes nothing twice.
 */
import { type Build, BuildHost } from "@kalfa/ci";
import type { History } from "@kalfa/ci/local";
import { Check, CodeHost, Read, RefRule, type RepositoryPath } from "@kalfa/codehost";
import { Queue, RefRules } from "@kalfa/codehost/local";
import type { CommitId } from "@kalfa/git/CommitId";
import { type Duration, Effect, Match, Option, Result, Schema } from "effect";

import { checkCommands, type ProjectRows } from "./LocalSettings.ts";

type State = BuildHost.HostBuild;
const isRule = Schema.toEquivalence(RefRule.RefRule);

/** The check of one job, by the state of the build that answers for its commit. A canceled build has no verdict. */
const checkOf = (state: State, job: Build.JobName) =>
  Match.valueTags(state, {
    HostWaiting: () => "Pending" as const,
    HostRunning: () => "Pending" as const,
    HostEnded: ({ jobs }) => (jobs[job] === "passed" ? ("Passed" as const) : ("Failed" as const)),
    HostCanceled: () => "None" as const,
  });

interface Options {
  readonly repository: RepositoryPath.RepositoryPath;
  readonly rows: ProjectRows;
  readonly history: History;
  /** How long it waits when nothing merged. */
  readonly poll: Duration.Duration;
}

/** One turn: copy what is new, then merge at most one change. Any failure ends it before the merge. */
const turns = Effect.fnUntraced(function* ({ repository, rows, history }: Options) {
  const host = yield* CodeHost.CodeHost;
  const queue = yield* Queue;
  const writer = yield* CodeHost.PostCheckWriter;
  const { required } = rows;
  /** For each commit, the builds asked for every job that counts, in the order they were asked, each with its newest state. */
  const covering = new Map<CommitId, Map<Build.BuildId, State>>();
  let position = 0;
  const copy = Effect.fnUntraced(function* (commit: CommitId, state: State) {
    const { checks } = yield* host.get(Read.Read.checks(repository, commit));
    const now = new Map(checks.map((check) => [check.name, check.state]));
    const posts = required
      .map((job) => ({ name: Check.CheckName.make(job), state: checkOf(state, job) }))
      .filter((post) => now.get(post.name) !== post.state)
      // A cut between two writes must not leave a red commit all green.
      .toSorted((a, b) => Number(a.state === "Passed") - Number(b.state === "Passed"));
    for (const post of posts)
      yield* Check.postCheck(repository, commit, post).pipe(
        Effect.provideService(CodeHost.PostCheckWriter, writer),
      );
  });
  return Effect.fn("fabrikalfa.queue.turn")(function* () {
    const found = yield* history.after(position);
    const touched = new Set<CommitId>();
    for (const { request, state } of found) {
      const { build, commit, jobs } = request;
      if (!required.every((job) => jobs.includes(job))) continue;
      const builds = covering.get(commit) ?? new Map<Build.BuildId, State>();
      // A build keeps its first place when a later state of it comes.
      covering.set(commit, builds.set(build, state));
      touched.add(commit);
    }
    for (const commit of touched) {
      const newest = [...covering.get(commit)!.values()].at(-1)!;
      yield* copy(commit, newest).pipe(
        Effect.catchIf(
          (error) =>
            error._tag === "NoSuchCommit" ||
            (error._tag === "HostRefused" && error.reason === "missing"),
          // Such a commit is in no queue.
          () =>
            Effect.logWarning(
              "A build's commit is not in the repository, so it gets no checks.",
              commit,
            ),
        ),
      );
    }
    position = found.at(-1)?.position ?? position;
    return yield* queue.merge(repository);
  });
});

/** Puts the file's rules in place, then copies and merges until it is stopped. */
export const serveQueue = Effect.fn("fabrikalfa.queue.serve")(function* (options: Options) {
  const { repository, rows, history, poll } = options;
  const rules = yield* RefRules;
  let runs = yield* history.commands;
  if (Option.isNone(runs))
    yield* Effect.logInfo("The queue waits for the build host, which has not started yet.");
  while (Option.isNone(runs)) {
    yield* Effect.sleep(poll);
    runs = yield* history.commands;
  }
  yield* checkCommands(rows, runs.value);
  for (const [branch, rule] of rows.rules)
    if (!Option.exists(yield* rules.read(repository, branch), (old) => isRule(old, rule)))
      yield* rules.set(repository, branch, rule);

  const turn = yield* turns(options);
  let trouble: string | undefined;
  return yield* Effect.forever(
    Effect.gen(function* () {
      const merged = yield* Effect.result(turn());
      const failed = Result.isFailure(merged) ? merged.failure._tag : undefined;
      if (failed !== undefined && failed !== trouble)
        // The tag alone: an error may hold text of a file or of Git.
        yield* Effect.logWarning(`The queue hit an error and will try again: ${failed}.`);
      trouble = failed;
      // After a merge the next entry may be ready at once.
      if (Result.isFailure(merged) || Option.isNone(merged.success)) yield* Effect.sleep(poll);
    }),
  );
});
