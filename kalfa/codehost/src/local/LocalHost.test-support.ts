// What the local host's laws share: `node:sqlite` as the host's database, memory repositories seeded with exact commit ids, a wrapper
// on each repository that makes the next calls fail, pause or take turns, the world a test builds a host over and reopens, and readers
// that look at the rows and refs as a test does, never through the host.
import { DatabaseSync } from "node:sqlite";

import * as Commit from "@kalfa/git/Commit";
import { type CommitId, CommitId as CommitIdSchema } from "@kalfa/git/CommitId";
import * as MemoryRepository from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";
import * as GitSettings from "@kalfa/git/Settings";
import type { Path } from "@kalfa/git/Tree";
import { Context, Deferred, Duration, Effect, Layer, Option, Result, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";

import * as Author from "../Author.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import * as Check from "../Check.ts";
import { accountId } from "../CodeHost.test-support.ts";
import type * as CodeHost from "../CodeHost.ts";
import { HostAccount } from "../HostAccount.ts";
import type { Held, Seed, Trouble } from "../HostCommit.test-support.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type * as Settings from "../Settings.ts";
import * as Local from "./index.ts";

/** The git settings every test repository has: limits no law reaches, and the host's committer. */
export const gitSettings: GitSettings.Settings = Schema.decodeUnknownSync(GitSettings.Settings)({
  limits: {
    commits: 100_000,
    refs: 100_000,
    bytes: 1_000_000,
    files: 100_000,
    diff: 10_000_000,
    blob: 1_000_000,
    time: "1 minute",
    remote: "1 minute",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "local host", email: "host@local.invalid" },
});

let requests = 0;

/** A request no other review of this process was added under: a test that adds twice asks twice. */
export const newRequest = () => `review-${++requests}`;

/** The account the host writes as in every law. */
export const bot = new HostAccount({ id: accountId(7), name: "fabrikalfa" });

/** `node:sqlite` as the host's database, one `BEGIN IMMEDIATE` per transaction. Every transaction throws while `failing` says so. */
export const sqlite = (db: DatabaseSync, failing: () => boolean = () => false): Local.Database => ({
  run: (query, params) => db.prepare(query).all(...params),
  transaction: (body) => {
    if (failing()) {
      throw new Error("disk I/O error");
    }

    db.exec("BEGIN IMMEDIATE");

    try {
      const answer = body();
      db.exec("COMMIT");

      return answer;
    } catch (thrown) {
      if (db.isTransaction) {
        db.exec("ROLLBACK");
      }

      throw thrown;
    }
  },
});

// ---------------------------------------------------------------------------------------------------------
// Memory repositories seeded with exact ids
// ---------------------------------------------------------------------------------------------------------

/** The author and committer of a seeded commit. */
const SEEDER = new Commit.Signature({
  name: "seed",
  email: "seed@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});

/** A memory store holding a seed's commits under their own ids, which need not be git's, and its branches. */
const seeded = (
  each: Seed["repositories"][number],
): Effect.Effect<MemoryRepository.Store, never, Digest.Digest> =>
  Effect.gen(function* () {
    let store = MemoryRepository.empty;

    for (const commit of each.commits) {
      const files = new Map(
        [...commit.files].map(([path, file]) => [path, { mode: file.mode, content: file.bytes }]),
      );
      const made = yield* Effect.orDie(MemoryRepository.tree(store, files));
      store = Result.getOrThrow(
        MemoryRepository.add(
          made.store,
          new Commit.Commit({
            id: commit.id,
            tree: made.id,
            parents: commit.parents,
            author: SEEDER,
            committer: SEEDER,
            message: commit.message,
          }),
        ),
      );
    }

    for (const [name, id] of each.branches) {
      store = Result.getOrThrow(MemoryRepository.point(store, Ref.toRef(name), id));
    }

    return store;
  });

/** A commit a memory store holds, as a test reads it back. */
const heldIn = (store: MemoryRepository.Store, id: CommitId): Option.Option<Held> =>
  Option.flatMap(Option.fromNullishOr(store.commits.get(id)), (commit) =>
    Option.map(Option.fromNullishOr(store.trees.get(commit.tree)), (entries) => ({
      parents: commit.parents,
      message: commit.message,
      files: new Map(
        [...entries].map(([path, entry]) => [
          path,
          { mode: entry.mode, bytes: store.blobs.get(entry.blob) ?? new Uint8Array() },
        ]),
      ),
    })),
  );

// ---------------------------------------------------------------------------------------------------------
// What a test makes the repositories do
// ---------------------------------------------------------------------------------------------------------

/** A pause armed for the next `readRefs`: it answers, says so on `paused`, and waits for `resume`. */
interface Pause {
  readonly paused: Deferred.Deferred<void>;
  readonly resume: Deferred.Deferred<void>;
}

/**
 * Something that happens between two Git calls: `run` runs once, as soon as `at` calls have ended, or just before call number `at` begins.
 * The host's work on its rows sits between the two. A `run` that dies kills what made the call.
 */
interface Cut {
  readonly at: number;
  /** `after` unless said. */
  readonly moment?: "before" | "after";
  readonly run: Effect.Effect<void>;
}

/**
 * What the next calls meet: a trouble of the repositories, a pause after the next ref read, whether each repository call first lets other
 * fibers run, a cut between two of the calls counted since it was set, whether every write of the database throws, and a file every merge
 * changes too.
 */
interface Hooks {
  readonly cut: Option.Option<Cut>;
  readonly trouble: Option.Option<Trouble>;
  readonly pause: Option.Option<Pause>;
  readonly turns: boolean;
  readonly storeFailing: boolean;
  readonly alsoMerged: Option.Option<Path>;
}

/** The hooks as they are now: the database reads them while a statement runs, so they are a plain box and not an Effect cell. */
interface Box {
  current: Hooks;
  /** The Git calls since the last `calls` reset, by name, a ref move with its ref. */
  calls: Array<string>;
}

const HEADS = "refs/heads/";

const unavailable = new Repository.GitUnavailable({
  reason: new Repository.Exited({ code: 128, stderr: "" }),
});

/**
 * A repository that answers as `real` does, but for what the hooks say: `HostUnavailable` makes every commit read fail `GitUnavailable`,
 * `HostUnreadable` makes it fail `UnreadableCommit`, and `Unclear` makes a branch move fail `TimedOut`, moved or not as it says, while a
 * move the lease refuses still fails `RefMoved`. `alsoMerged` makes each merge change that file too, as Git does when it follows a rename. A pause answers the next ref read and then waits; `turns` lets other fibers run first.
 */
const watched = (
  real: Repository.Repository["Service"],
  store: MemoryRepository.MemoryStore["Service"],
  box: Box,
): Repository.Repository["Service"] => {
  const gate = Effect.suspend(() => (box.current.turns ? Effect.yieldNow : Effect.void));

  /** Runs the cut of this moment. What it runs is never cut itself. */
  const cutAt = (moment: "before" | "after", at: number) =>
    Effect.suspend(() => {
      const cut = Option.filter(
        box.current.cut,
        (each) => each.at === at && (each.moment ?? "after") === moment,
      );

      if (Option.isNone(cut)) {
        return Effect.void;
      }

      box.current = { ...box.current, cut: Option.none() };

      return cut.value.run;
    });
  const counted = <A, E, R>(name: string, call: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      box.calls.push(name);
      const at = box.calls.length;

      return Effect.andThen(
        cutAt("before", at),
        Effect.flatMap(Effect.exit(call), (exit) => Effect.andThen(cutAt("after", at), exit)),
      );
    });

  const answers: Repository.Repository["Service"] = {
    ...real,
    readCommit: (id) =>
      Effect.gen(function* () {
        yield* gate;
        const trouble = Option.getOrUndefined(box.current.trouble);

        if (trouble?._tag === "HostUnavailable") {
          return yield* unavailable;
        }

        if (trouble?._tag === "HostUnreadable") {
          return yield* new Repository.UnreadableCommit({ id, reason: "message" });
        }

        return yield* real.readCommit(id);
      }),
    readRefs: (under) =>
      Effect.gen(function* () {
        yield* gate;
        const refs = yield* real.readRefs(under);
        const pause = box.current.pause;

        if (Option.isSome(pause)) {
          box.current = { ...box.current, pause: Option.none() };
          yield* Deferred.succeed(pause.value.paused, undefined);
          yield* Deferred.await(pause.value.resume);
        }

        return refs;
      }),
    mergeTrees: (merge) =>
      Effect.gen(function* () {
        const tree = yield* real.mergeTrees(merge);
        const also = box.current.alsoMerged;

        if (Option.isNone(also)) {
          return tree;
        }

        const merged = yield* real.writeCommit({
          tree,
          parents: [],
          author: SEEDER,
          message: "merged\n",
        });

        return yield* real.editTree(
          merged.id,
          new Map([[also.value, new TextEncoder().encode("merged\n")]]),
        );
      }).pipe(
        Effect.catchTags({
          NoSuchTree: Effect.die,
          NulInMessage: Effect.die,
          TooLargeToWrite: Effect.die,
          FileTooLarge: Effect.die,
          NotAFile: Effect.die,
          PathInTheWay: Effect.die,
        }),
      ),
    moveRef: (move) =>
      Effect.gen(function* () {
        yield* gate;
        const trouble = Option.getOrUndefined(box.current.trouble);

        if (trouble?._tag !== "Unclear" || !move.ref.startsWith(HEADS)) {
          return yield* real.moveRef(move);
        }

        const timedOut = new Repository.TimedOut({ after: Duration.minutes(1) });

        if (trouble.applies) {
          yield* real.moveRef(move);

          return yield* timedOut;
        }

        const at = (yield* store.get).refs.get(move.ref);

        return at === Option.getOrUndefined(move.from)
          ? yield* timedOut
          : yield* real.moveRef(move);
      }),
  };

  return {
    ...answers,
    readCommit: (id) => counted("readCommit", answers.readCommit(id)),
    readRefs: (under) => counted("readRefs", answers.readRefs(under)),
    mergeBases: (a, b) => counted("mergeBases", answers.mergeBases(a, b)),
    isAncestor: (a, b) => counted("isAncestor", answers.isAncestor(a, b)),
    diff: (from, to) => counted("diff", answers.diff(from, to)),
    mergeTrees: (merge) => counted("mergeTrees", answers.mergeTrees(merge)),
    writeCommit: (commit) => counted("writeCommit", answers.writeCommit(commit)),
    moveRef: (move) => counted(`moveRef ${move.ref}`, answers.moveRef(move)),
  };
};

// ---------------------------------------------------------------------------------------------------------
// The world a host is built over
// ---------------------------------------------------------------------------------------------------------

/** One repository of a world: the service the host gets, and its store, which a test reads and changes as a person's Git would. */
interface WorldRepository {
  readonly repository: Repository.Repository["Service"];
  readonly store: MemoryRepository.MemoryStore["Service"];
}

/** The files a host is built over, and the controls of the test. It outlives any one host, so a law can reopen the host over it. */
export class World extends Context.Service<
  World,
  {
    /** The database as a test reads and changes it, never through the host. */
    readonly db: DatabaseSync;
    /** The database the host is given. */
    readonly database: Local.Database;
    readonly repositories: ReadonlyMap<RepositoryPath, WorldRepository>;
    /** Changes what the next calls meet. */
    readonly hook: (change: Partial<Hooks>) => Effect.Effect<void>;
    /** The Git calls the host made since the last read of them, by name, in order. A cut's index counts from here. */
    readonly calls: Effect.Effect<ReadonlyArray<string>>;
  }
>()("@kalfa/codehost/local/test/World") {}

const NO_HOOKS: Hooks = {
  trouble: Option.none(),
  cut: Option.none(),
  pause: Option.none(),
  turns: false,
  storeFailing: false,
  alsoMerged: Option.none(),
};

/** A world of a seed: an SQLite database in memory, closed with the scope, and one memory repository for each seeded repository. */
export const world = (seed: Seed, git: GitSettings.Settings = gitSettings): Layer.Layer<World> =>
  Layer.effect(
    World,
    Effect.gen(function* () {
      const box: Box = { current: NO_HOOKS, calls: [] };
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => new DatabaseSync(":memory:")),
        (open) => Effect.sync(() => open.close()),
      );
      const repositories = new Map<RepositoryPath, WorldRepository>();

      for (const each of seed.repositories) {
        const store = yield* seeded(each);
        const context = yield* Layer.build(MemoryRepository.layer(store, git));
        const memory = Context.get(context, MemoryRepository.MemoryStore);
        repositories.set(each.repository, {
          repository: watched(Context.get(context, Repository.Repository), memory, box),
          store: memory,
        });
      }

      return {
        db,
        database: sqlite(db, () => box.current.storeFailing),
        repositories,
        hook: (change: Partial<Hooks>) =>
          Effect.sync(() => {
            box.current = { ...box.current, ...change };
          }),
        calls: Effect.sync(() => box.calls.splice(0)),
      };
    }),
  ).pipe(Layer.provide(Digest.layerWebCrypto));

/** The repository of a world at a path; a law asks only for the ones it seeded. */
const repositoryOf = (held: World["Service"], repository: RepositoryPath): WorldRepository => {
  const found = held.repositories.get(repository);

  if (found === undefined) {
    throw new Error("the world holds no such repository");
  }

  return found;
};

/** Everything the local host gives. */
export type Host =
  | CodeHost.CodeHost
  | CodeHost.CommitWriter
  | CodeHost.OpenWriter
  | CodeHost.PostCheckWriter
  | CodeHost.QueueWriter
  | CodeHost.WithdrawWriter
  | Local.PatchSets
  | Local.Queue
  | Local.RefRules
  | Local.Reviews;

/** The settings a local host takes: the core's, and how long a watch waits, one second unless given. */
export const localSettings = (
  settings: Settings.Values,
  pollInterval = "1 second",
): Local.Options["settings"] => ({ ...settings, pollInterval });

/** A local host over the world in context: build it again over the same world to reopen it, or to open it as another account. */
export const host = (
  settings: Local.Options["settings"],
  writer = bot,
): Layer.Layer<Host, never, World> =>
  Layer.unwrap(
    World.use((held) =>
      Effect.succeed(
        Local.layer({
          database: held.database,
          repositories: new Map(
            [...held.repositories].map(([path, each]) => [path, each.repository]),
          ),
          writer,
          settings,
        }),
      ),
    ),
  ).pipe(Layer.orDie);

/** A host and its world, for a law that never reopens. */
export const hostAndWorld = (
  seed: Seed,
  settings: Local.Options["settings"],
  git?: GitSettings.Settings,
): Layer.Layer<Host | World> => host(settings).pipe(Layer.provideMerge(world(seed, git)));

// ---------------------------------------------------------------------------------------------------------
// Reading the files as a test does
// ---------------------------------------------------------------------------------------------------------

/** Where a branch is, read off the store. */
export const branchAt = (repository: RepositoryPath, name: Ref.BranchName) =>
  World.use((held) =>
    Effect.map(repositoryOf(held, repository).store.get, (store) =>
      Option.fromNullishOr(store.refs.get(Ref.toRef(name))),
    ),
  );

/** A person moves, makes or removes a branch with plain Git: no lease, and no host call. */
export const pointBranch = (
  repository: RepositoryPath,
  name: Ref.BranchName,
  to: Option.Option<CommitId>,
) =>
  World.use((held) => {
    const { store } = repositoryOf(held, repository);

    return Effect.flatMap(store.get, (now) => {
      const refs = new Map(now.refs);
      const ref = Ref.toRef(name);

      if (Option.isSome(to)) {
        refs.set(ref, to.value);
      } else {
        refs.delete(ref);
      }

      return store.set({ ...now, refs });
    });
  });

/** Sets one raw ref, or removes it, as a person's Git would, with no check that the commit is there: a law makes broken refs this way. */
export const setRawRef = (repository: RepositoryPath, ref: string, to: Option.Option<string>) =>
  World.use((held) => {
    const { store } = repositoryOf(held, repository);
    const name = Schema.decodeUnknownSync(Ref.RefName)(ref);

    return Effect.flatMap(store.get, (now) => {
      const refs = new Map(now.refs);

      if (Option.isSome(to)) {
        refs.set(name, Schema.decodeUnknownSync(CommitIdSchema)(to.value));
      } else {
        refs.delete(name);
      }

      return store.set({ ...now, refs });
    });
  });

/** A commit a repository of the world holds, as a test reads it. */
export const commitIn = (repository: RepositoryPath, id: CommitId) =>
  World.use((held) =>
    Effect.map(repositoryOf(held, repository).store.get, (store) => heldIn(store, id)),
  );

/** Every ref of every repository of the world, as plain data in a fixed order. */
export const allRefs = World.use((held) =>
  Effect.forEach(
    [...held.repositories].toSorted(([a], [b]) => (a < b ? -1 : 1)),
    ([path, each]) =>
      Effect.map(each.store.get, (store) => ({
        repository: path,
        refs: [...store.refs].toSorted(([a], [b]) => (a < b ? -1 : 1)),
      })),
  ),
);

/** The patch set refs of one change, as a test reads them off the store: by number, with the commit each is at. */
export const setRefs = (id: ChangeRequest.ChangeRequestId) =>
  World.use((held) =>
    Effect.map(repositoryOf(held, id.repository).store.get, (store) =>
      [...store.refs]
        .flatMap(([name, commit]) => {
          const prefix = `refs/changes/${id.number}/`;

          return name.startsWith(prefix)
            ? [{ set: Number(name.slice(prefix.length)), commit }]
            : [];
        })
        .toSorted((a, b) => a.set - b.set),
    ),
  );

/** Every table of the file by its name, every row as stored, in the order it was put. */
const allRows = World.use((held) =>
  Effect.sync(() =>
    Object.fromEntries(
      held.db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
        .all()
        .map((each) => [
          String(each["name"]),
          held.db.prepare(`SELECT * FROM ${String(each["name"])} ORDER BY rowid`).all(),
        ]),
    ),
  ),
);

/** What a write that fails must leave as it was: every ref of every repository and every row. */
export const snapshot = Effect.all({ refs: allRefs, rows: allRows });

/** Runs one statement on the world's database as a test, never through the host. */
export const sql = (query: string, ...params: ReadonlyArray<string | number | null>) =>
  World.use((held) => Effect.sync(() => held.db.prepare(query).run(...params)));

/** One stored row of the checks table, as far as a test reads it. */
const StoredCheck = Schema.fromJsonString(Schema.Struct({ check: Check.Check }));

/** The rows of the checks table for a repository commit, in order, as the checks they hold. */
export const storedChecks = (repository: RepositoryPath, commit: CommitId) =>
  World.use((held) =>
    Effect.sync(() =>
      held.db
        .prepare("SELECT row FROM checks WHERE repository = ? AND revision = ? ORDER BY position")
        .all(repository, commit)
        .map((row) => Schema.decodeUnknownSync(StoredCheck)(row["row"]).check),
    ),
  );

/** The stored row of a change request as the host writes it: the change request, encoded, without `newest`. */
export const changeRow = (change: ChangeRequest.ChangeRequest): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(
        Object(Schema.encodeSync(Schema.toCodecJson(ChangeRequest.ChangeRequest))(change)),
      ).filter(([key]) => key !== "newest"),
    ),
  );

/** The author of everything the bot opens. */
export const byBot = new Author.Account({ account: bot });
