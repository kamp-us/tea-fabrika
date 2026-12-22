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
 */
import { Setting, type SettingGroup } from "@kalfa/config";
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
import type { HostAccount } from "../HostAccount.ts";
import { writerOf } from "../internal/write.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type * as Review from "../Review.ts";
import type * as Settings from "../Settings.ts";
import type { PatchSet } from "./PatchSet.ts";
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
  /** The one SQLite file of the host's change requests, reviews and checks. */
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
 * The service through which a person's review reaches the host: the local stand-in for approving on the host's page. It trusts its caller.
 *
 * @category services
 */
export class Reviews extends Context.Service<
  Reviews,
  {
    /** Adds a person's answer at one of the change request's patch set commits. */
    readonly add: (
      id: ChangeRequest.ChangeRequestId,
      review: Review.Review,
    ) => Effect.Effect<void, WriteError | NoSuchChangeRequest | ChangeRequestEnded>;
  }
>()("@kalfa/codehost/local/Reviews") {}

/**
 * A local host over the options' database and repositories: the reads, a writer for host commits, opens and checks, the patch set
 * read and the review stand-in. It holds nothing in memory, so a layer built again over the same files answers the same. It fails
 * `HostUnavailable` when the database cannot be read, and `HostUnreadable` when a used file lacks the local host's tables.
 *
 * **Details**
 *
 * It gives no `CloseWriter` and no `CommentWriter`: merging, closing and comments are not this host's yet, so a program that needs them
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
  | PatchSets
  | Reviews,
  HostUnavailable | HostUnreadable
> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const store = yield* Store.open(options.database);
      const held = { repositories: options.repositories, store, writer: options.writer };
      const write = writes(held);
      const read = reads(held);

      const every = Schema.decodeSync(Schema.DurationFromString)(options.settings.pollInterval);

      return Context.make(
        CodeHost.CodeHost,
        CodeHost.make(read.reads, options.settings, CodeHost.Watching.Polled(every)),
      ).pipe(
        Context.add(CodeHost.CommitWriter, writerOf("commit", write.commit)),
        Context.add(CodeHost.OpenWriter, writerOf("open", write.open)),
        Context.add(CodeHost.PostCheckWriter, writerOf("postCheck", write.postCheck)),
        Context.add(PatchSets, Object.freeze({ read: read.patchSets })),
        Context.add(Reviews, Object.freeze({ add: write.addReview })),
      );
    }),
  );
