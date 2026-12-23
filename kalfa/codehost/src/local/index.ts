/**
 * The local host, the `@kalfa/codehost/local` entry point: a code host kept on one computer. Its branches and patch sets are refs in Git
 * repositories, reached through `@kalfa/git`'s `Repository`, and its change requests, reviews and checks are rows in one SQLite file.
 *
 * **Details**
 *
 * Any process that opens the same files sees the same host, so a restart is a reopen: the host keeps nothing in memory between calls. Git's
 * ref lock serializes branch and patch set moves, and SQLite's `BEGIN IMMEDIATE` serializes rows. A patch set is the ref
 * `refs/changes/<number>/<set>`, both decimal with no padding. The host records one by catching up: it reads the last recorded set, then
 * the source branch, and records the branch's commit as the next set when the two differ. It catches up after its own commit on a live
 * change's source branch, after an open, and on every read of a change request or its patch sets, so a branch moved with plain Git
 * becomes a patch set at the next read.
 *
 * It holds one ref rule for each target branch and a merge queue. It judges a commit as it queues it and again as it merges it, each in one
 * transaction with the rows it judges by, under its own rule and under the terms the ask came with.
 */
import { Setting, type SettingGroup } from "@kalfa/config";
import type { CommitId } from "@kalfa/git/CommitId";
import type * as Ref from "@kalfa/git/Ref";
import type { Repository } from "@kalfa/git/Repository";
import { type Array as Arr, Context, Effect, Layer, type Option, Schema } from "effect";

import type * as ChangeRequest from "../ChangeRequest.ts";
import * as CodeHost from "../CodeHost.ts";
import type {
  ChangeRequestEnded,
  HostUnavailable,
  HostUnreadable,
  NoSuchChangeRequest,
  ReadError,
  WriteError,
} from "../Errors.ts";
import type { AccountId, HostAccount } from "../HostAccount.ts";
import { writerOf } from "../internal/write.ts";
import type { RefRule } from "../RefRule.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type * as Review from "../Review.ts";
import type * as Settings from "../Settings.ts";
import type { PatchSet } from "./PatchSet.ts";
import { queue } from "./Queue.ts";
import { reads } from "./Reads.ts";
import * as Store from "./Store.ts";
import { writes } from "./Writes.ts";

export { PatchSet, PatchSetNumber } from "./PatchSet.ts";

/**
 * How long a watch over the local host waits before it reads again: one second unless set, since a read of the SQLite file is cheap. A
 * read of a change request catches up first, so a branch moved with plain Git reaches a watcher within one interval.
 *
 * @category settings
 */
export const pollInterval = Setting.make("codehost.local.poll-interval", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("1 second")),
  Setting.withDescription("How long a watch over the local host waits before it reads again."),
);

/**
 * A synchronous SQLite the app owns: `@kalfa/ledger/sqlite`'s `fromNodeSqlite` fits it. `transaction` runs its body in one
 * `BEGIN IMMEDIATE` and commits it, or rolls it back and throws.
 *
 * @category models
 */
export interface Database {
  readonly run: (
    query: string,
    params: ReadonlyArray<string | number | null>,
  ) => ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly transaction: <A>(body: () => A) => A;
}

/**
 * What a local host is made of.
 *
 * @category models
 */
export interface Options {
  /** The one SQLite file of the host's change requests, reviews and their requests, checks, ref rules and queue entries. */
  readonly database: Database;
  /** The repositories the host holds, each by its path. A path it does not hold is `HostRefused` with `missing`. */
  readonly repositories: ReadonlyMap<RepositoryPath, Repository["Service"]>;
  /** The account every write of this layer is made as: the author of what it opens and of each commit it makes. */
  readonly writer: HostAccount;
  /** The core's values and `pollInterval`, the value an app's group gives for this entry point's `pollInterval` setting. */
  readonly settings: Settings.Values &
    Pick<SettingGroup.Values<readonly [typeof pollInterval]>, "pollInterval">;
}

/**
 * The service that reads a change request's patch sets.
 *
 * @category services
 */
export class PatchSets extends Context.Service<
  PatchSets,
  {
    /** Oldest first; the last is the current patch set. None: the host has no such change request. */
    readonly read: (
      id: ChangeRequest.ChangeRequestId,
    ) => Effect.Effect<Option.Option<Arr.NonEmptyReadonlyArray<PatchSet>>, ReadError>;
  }
>()("@kalfa/codehost/local/PatchSets") {}

/**
 * The service through which a person's review reaches the host, or is taken back: the local stand-in for the host's own page. It trusts its
 * caller, so a program is never given it.
 *
 * @category services
 */
export class Reviews extends Context.Service<
  Reviews,
  {
    /**
     * Adds a person's answer at one of the change request's patch set commits, once for each `request`, a name the caller gives one ask. The
     * same ask under its request again succeeds and adds nothing, also when the answer was taken back or the change request ended since.
     * Another ask under it is `HostRefused` with `denied`. An account whose newest answer already says the same gets no second one.
     */
    readonly add: (
      id: ChangeRequest.ChangeRequestId,
      review: Review.Review,
      request: string,
    ) => Effect.Effect<void, WriteError | NoSuchChangeRequest | ChangeRequestEnded>;
    /**
     * What a request to `add` asked for when it was saved, or none when it never was. It says that the ask was saved, not that the review
     * still stands: it answers the same after a `dismiss`.
     */
    readonly saved: (request: string) => Effect.Effect<
      Option.Option<{
        readonly change: ChangeRequest.ChangeRequestId;
        readonly review: Review.Review;
      }>,
      ReadError
    >;
    /**
     * Takes back every answer an account gave on the change request, on every commit, so an older approval cannot count again. An account
     * that gave none is `HostRefused` with `missing`.
     */
    readonly dismiss: (
      id: ChangeRequest.ChangeRequestId,
      reviewer: AccountId,
    ) => Effect.Effect<void, WriteError | NoSuchChangeRequest | ChangeRequestEnded>;
  }
>()("@kalfa/codehost/local/Reviews") {}

/**
 * The service that holds the host's rule for each target branch. `set` is the local stand-in for the host's settings page: it trusts its
 * caller, so a program is never given it.
 *
 * @category services
 */
export class RefRules extends Context.Service<
  RefRules,
  {
    /** The host's rule for a target branch, or none when it holds none. */
    readonly read: (
      repository: RepositoryPath,
      target: Ref.BranchName,
    ) => Effect.Effect<Option.Option<RefRule>, ReadError>;
    /** Puts the one rule of a target branch in place of the one before. */
    readonly set: (
      repository: RepositoryPath,
      target: Ref.BranchName,
      rule: RefRule,
    ) => Effect.Effect<void, WriteError>;
  }
>()("@kalfa/codehost/local/RefRules") {}

/**
 * An entry that was taken out of the queue: who did it, and under which request, each none when nobody knows.
 *
 * @category models
 */
export interface Withdrawn {
  readonly entry: ChangeRequest.QueueEntry;
  readonly request: Option.Option<string>;
  readonly account: Option.Option<HostAccount>;
}

/**
 * The service that reads the host's merge queue. `merge` is the local stand-in for the host's own merge: a host merges by itself, so a
 * program is never given this service.
 *
 * @category services
 */
export class Queue extends Context.Service<
  Queue,
  {
    /** The change request's place in the queue, or none: never queued, merged, or taken out. */
    readonly read: (
      change: ChangeRequest.ChangeRequestId,
    ) => Effect.Effect<Option.Option<ChangeRequest.QueueEntry>, ReadError>;
    /**
     * The entry the host merged the change request from, or none when no entry of it merged. A merged change request says what it was merged
     * as and its newest commit, which can be a later push, so only this says which commit was merged.
     */
    readonly merged: (
      change: ChangeRequest.ChangeRequestId,
    ) => Effect.Effect<Option.Option<ChangeRequest.QueueEntry>, ReadError>;
    /** Every entry of the change request that was taken out, by the order they were asked for. One on its way is not among them until it is settled. */
    readonly withdrawn: (
      change: ChangeRequest.ChangeRequestId,
    ) => Effect.Effect<ReadonlyArray<Withdrawn>, ReadError>;
    /**
     * Whether a merge of this very commit has begun that landed or can still land. An entry that only waits has not begun. Asked after a newer
     * commit was seen on the change request, a no is for good.
     */
    readonly begun: (
      change: ChangeRequest.ChangeRequestId,
      commit: CommitId,
    ) => Effect.Effect<boolean, ReadError>;
    /**
     * Merges the oldest entry that may merge now and answers its change request, or none when none may. An entry that may not stays, and
     * keeps no later one waiting. One that was to be taken out as its merge was on its way is settled here: merged, out, or still on its way.
     */
    readonly merge: (
      repository: RepositoryPath,
    ) => Effect.Effect<Option.Option<ChangeRequest.Merged>, ReadError | WriteError>;
  }
>()("@kalfa/codehost/local/Queue") {}

/**
 * A local host over the options' database and repositories: the reads, a writer for host commits, opens, checks, the queue and what leaves it, the patch
 * set read, and the stand-ins for reviews, ref rules and the host's own merge. It holds nothing in memory, so a layer built again over the same files answers the same. It fails
 * `HostUnavailable` when the database cannot be read, and `HostUnreadable` when a used file lacks the local host's tables.
 *
 * **Details**
 *
 * It gives no `CloseWriter` and no `CommentWriter`: closing and comments are not this host's yet, so a program that needs them
 * does not compile over it.
 *
 * @category layers
 */
export const layer = (
  options: Options,
): Layer.Layer<
  | CodeHost.CodeHost
  | CodeHost.CommitWriter
  | CodeHost.OpenWriter
  | CodeHost.PostCheckWriter
  | CodeHost.QueueWriter
  | CodeHost.WithdrawWriter
  | PatchSets
  | Queue
  | RefRules
  | Reviews,
  HostUnavailable | HostUnreadable
> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const store = yield* Store.open(options.database);
      const held = { repositories: options.repositories, store, writer: options.writer };
      const write = writes(held);
      const read = reads(held);
      const queued = queue(held);

      const every = Schema.decodeSync(Schema.DurationFromString)(options.settings.pollInterval);

      return Context.make(
        CodeHost.CodeHost,
        CodeHost.make(read.reads, options.settings, CodeHost.Watching.Polled(every)),
      ).pipe(
        Context.add(CodeHost.CommitWriter, writerOf("commit", write.commit)),
        Context.add(CodeHost.OpenWriter, writerOf("open", write.open)),
        Context.add(CodeHost.PostCheckWriter, writerOf("postCheck", write.postCheck)),
        Context.add(CodeHost.QueueWriter, writerOf("queue", queued.enter)),
        Context.add(CodeHost.WithdrawWriter, writerOf("withdraw", queued.withdraw)),
        Context.add(PatchSets, Object.freeze({ read: read.patchSets })),
        Context.add(
          Queue,
          Object.freeze({
            read: queued.read,
            merged: queued.merged,
            withdrawn: queued.withdrawn,
            begun: queued.begun,
            merge: queued.merge,
          }),
        ),
        Context.add(RefRules, Object.freeze({ read: read.rule, set: write.setRule })),
        Context.add(
          Reviews,
          Object.freeze({ add: write.addReview, saved: read.saved, dismiss: write.dismiss }),
        ),
      );
    }),
  );
