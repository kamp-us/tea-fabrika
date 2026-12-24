import {
  ChangeRequest,
  type CodeHost,
  Errors,
  Read,
  RefRule,
  type RepositoryPath,
} from "@kalfa/codehost";
import type { PatchSets, Queue, RefRules, Withdrawn } from "@kalfa/codehost/local";
import type { CommitId } from "@kalfa/git/CommitId";
import * as MergeCommit from "@kalfa/git/MergeCommit";
import type * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import type { Path as File } from "@kalfa/git/Tree";
import { Context, Effect, Option, Schema } from "effect";

import { BranchHosts, unavailable } from "./BranchHosts.ts";
import { trial } from "./ChangeHosts.ts";

type Path = RepositoryPath.RepositoryPath;
type Id = ChangeRequest.ChangeRequestId;
type Change = ChangeRequest.ChangeRequest;

/** Where the host has a change: what waits in its queue, or what it merged. */
export interface Place {
  readonly change: Change;
  /** The entry that waits, or none. */
  readonly waiting: Option.Option<ChangeRequest.QueueEntry>;
  /** The commit the host merged, when it says so. A merged change can hold a later push, so its newest commit is no answer. */
  readonly merged: Option.Option<CommitId>;
}

/** One patch set of a change. */
interface PatchSet {
  readonly patchSet: number;
  readonly commit: CommitId;
}

/** What a commit would change on its target branch now. */
export interface Landing {
  readonly conflicts: boolean;
  /** The change's own paths and those its merge changes. None when they cannot be read, or the host gives no merged tree. */
  readonly paths: Option.Option<readonly File[]>;
}

/**
 * What asking a host to queue a change needs: reads, the one writer that queues and the one that takes out. It gives no way to review, to set a rule, to
 * merge, or to reach the repository, and only `Deliveries` uses it.
 */
export class QueueHosts extends Context.Service<
  QueueHosts,
  {
    readonly host: Pick<CodeHost.CodeHost["Service"], "get">;
    /** same: the host answers a repeated request with its first entry. unknown: it does not promise that. */
    readonly repeats: "same" | "unknown";
    /** Every change that holds the commit as one of its patch sets: the live ones, or the merged ones. */
    readonly holding: (
      repository: Path,
      commit: CommitId,
      states: "live" | "merged",
    ) => Effect.Effect<readonly Change[], Errors.ReadError>;
    /** Every patch set of the change, oldest first, or none when there is no such change. */
    readonly patchSets: (
      change: Id,
    ) => Effect.Effect<Option.Option<readonly PatchSet[]>, Errors.ReadError>;
    readonly rule: (
      repository: Path,
      target: Ref.BranchName,
    ) => Effect.Effect<Option.Option<RefRule.RefRule>, Errors.ReadError>;
    readonly place: (change: Id) => Effect.Effect<Option.Option<Place>, Errors.ReadError>;
    /** Every entry of the change that was taken out. Read `place` first: an entry that leaves between the two reads still shows. */
    readonly withdrawn: (change: Id) => Effect.Effect<readonly Withdrawn[], Errors.ReadError>;
    /** Whether a merge of this very commit has begun that landed or can still land. An entry that only waits has not begun. */
    readonly begun: (change: Id, commit: CommitId) => Effect.Effect<boolean, Errors.ReadError>;
    readonly landing: (
      repository: Path,
      target: Ref.BranchName,
      commit: CommitId,
    ) => Effect.Effect<Landing, Errors.ReadError>;
    /** Whether `merged` is on the target branch and holds exactly the files that merging `commit` there makes. */
    readonly sameChange: (
      repository: Path,
      target: Ref.BranchName,
      commit: CommitId,
      merged: CommitId,
    ) => Effect.Effect<boolean, Errors.ReadError>;
    readonly writer: (
      repository: Path,
    ) => Effect.Effect<
      CodeHost.QueueWriter["Service"],
      Errors.HostUnavailable | Errors.HostRefused
    >;
    readonly withdrawer: (
      repository: Path,
    ) => Effect.Effect<
      CodeHost.WithdrawWriter["Service"],
      Errors.HostUnavailable | Errors.HostRefused
    >;
  }
>()("@kalfa/os/QueueHosts") {
  static readonly local = (
    repository: Path,
    git: Repository["Service"],
    given: {
      readonly host: CodeHost.CodeHost["Service"];
      readonly patchSets: PatchSets["Service"];
      readonly queue: Pick<Queue["Service"], "read" | "merged" | "withdrawn" | "begun">;
      readonly rules: Pick<RefRules["Service"], "read">;
      readonly writer: Effect.Effect<
        CodeHost.QueueWriter["Service"],
        Errors.HostUnavailable | Errors.HostRefused
      >;
      readonly withdrawer: Effect.Effect<
        CodeHost.WithdrawWriter["Service"],
        Errors.HostUnavailable | Errors.HostRefused
      >;
    },
  ) => {
    const { host, patchSets, queue, rules } = given;
    // Each read below starts from this one or from the host, and both say that any other repository is missing.
    const { head } = BranchHosts.local(
      repository,
      git,
      Effect.fail(new Errors.HostRefused({ reason: "grant" })),
    );
    const elsewhere = Effect.fail(new Errors.HostRefused({ reason: "missing" }));
    const down = { GitUnavailable: unavailable, TimedOut: unavailable } as const;
    /** The last answer for each commit, while its target stands where it was: neither commit can change. */
    const known = new Map<CommitId, { readonly onto: CommitId; readonly landing: Landing }>();
    const landingOn = Effect.fnUntraced(function* (onto: CommitId, commit: CommitId) {
      const kept = known.get(commit);
      if (kept?.onto === onto) return kept.landing;
      const pathsOf = (merged: Option.Option<CommitId>) =>
        RefRule.changedPaths({ target: onto, commit, merged }).pipe(Effect.catchTags(down));
      const landing = yield* MergeCommit.mergeCommit({
        ours: onto,
        theirs: commit,
        author: trial,
        message: "trial\n",
      }).pipe(
        Effect.flatMap(({ id }) =>
          Effect.map(pathsOf(Option.some(id)), (paths) => ({ conflicts: false, paths })),
        ),
        Effect.catchTags({
          ...down,
          // Its own paths can say early whose review it lacks. With a conflict they are never a yes.
          Conflict: () =>
            Effect.map(pathsOf(Option.none()), (paths) => ({ conflicts: true, paths })),
          NulInMessage: (error) => Effect.die(error),
          TooLargeToWrite: (error) => Effect.die(error),
        }),
        Effect.catchTag(
          [
            "UnrelatedHistories",
            "SeveralMergeBases",
            "TooMany",
            "HistoryTooShort",
            "NoSuchCommit",
            "NoSuchTree",
          ],
          () => Effect.succeed<Landing>({ conflicts: false, paths: Option.none() }),
        ),
        Effect.provideService(Repository, git),
      );
      if (Option.isSome(landing.paths)) known.set(commit, { onto, landing });
      return landing;
    });
    return QueueHosts.of({
      host: { get: host.get },
      repeats: "same",
      holding: Effect.fnUntraced(function* (path, commit, states) {
        const filter = new ChangeRequest.Filter({
          states: states === "live" ? ["Open", "Draft"] : ["Merged"],
        });
        const holds = ({ id, newest }: Change) =>
          newest === commit
            ? Effect.succeed(true)
            : Effect.map(
                patchSets.read(id),
                Option.exists((sets) => sets.some((set) => set.commit === commit)),
              );
        return yield* Effect.filter(yield* host.get(Read.Read.changeRequests(path, filter)), holds);
      }),
      patchSets: (id) =>
        Effect.map(
          patchSets.read(id),
          Option.map((sets) => sets.map(({ number, commit }) => ({ patchSet: number, commit }))),
        ),
      rule: rules.read,
      // The host saves a merged change and its merged entry together, so the entry is read once the change is seen as merged.
      place: Effect.fnUntraced(function* (id) {
        const waiting = yield* queue.read(id);
        const change = yield* host.get(Read.Read.changeRequest(id));
        if (Option.isNone(change)) return Option.none();
        const isOver = Schema.is(ChangeRequest.Merged)(change.value);
        const merged = isOver ? yield* queue.merged(id) : Option.none();
        return Option.some({
          change: change.value,
          waiting: isOver ? Option.none() : waiting,
          merged: Option.map(merged, ({ commit }) => commit),
        });
      }),
      withdrawn: queue.withdrawn,
      begun: queue.begun,
      landing: Effect.fnUntraced(function* (path, target, commit) {
        const onto = yield* head(path, target);
        return Option.isSome(onto)
          ? yield* landingOn(onto.value, commit)
          : { conflicts: false, paths: Option.none() };
      }),
      sameChange: Effect.fnUntraced(
        function* (path, target, commit, merged) {
          const at = yield* head(path, target);
          if (Option.isNone(at) || !(yield* git.isAncestor(merged, at.value))) return false;
          const { parents, tree } = yield* git.readCommit(merged);
          const onto = parents[0];
          if (onto === undefined) return false;
          const [mergeBase, ...others] = yield* git.mergeBases(onto, commit);
          if (mergeBase === undefined || others.length > 0) return false;
          return (yield* git.mergeTrees({ mergeBase, ours: onto, theirs: commit })) === tree;
        },
        Effect.catchTags(down),
        // What cannot be computed is not verified.
        Effect.catchTag(
          [
            "Conflict",
            "NoSuchCommit",
            "HistoryTooShort",
            "TooMany",
            "TooLarge",
            "UnreadableCommit",
          ],
          () => Effect.succeed(false),
        ),
      ),
      writer: (path) => (path === repository ? given.writer : elsewhere),
      withdrawer: (path) => (path === repository ? given.withdrawer : elsewhere),
    });
  };
}
