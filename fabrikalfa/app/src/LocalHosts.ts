/**
 * The three processes of a project on one computer, over the same Git repository and two SQLite files: the build host, the queue process,
 * and the hosts the project itself gets. Each reads the project's own file at its start and stops when the others work by another one.
 *
 * The build host and the queue process each run once at a time for a project: a second one stops and says so.
 *
 * After a change to the file, start them again in this order: build host, queue process, project.
 */
import { accessSync, constants } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { BuildHost } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import {
  ChangeRequest,
  Check,
  CodeHost,
  Errors,
  HostAccount,
  Read,
  RefRule,
  RepositoryPath,
  Review,
  Settings,
} from "@kalfa/codehost";
import * as Changes from "@kalfa/codehost/local";
import { SettingGroup } from "@kalfa/config";
import type { Approvals } from "@kalfa/fabrika/approve";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import type { Settings as GitSettings } from "@kalfa/git/Settings";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { BranchHosts, ChangeHosts, QueueHosts } from "@kalfa/os";
import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import { checkHosts, type ProjectRows, readRows, refuse } from "./LocalSettings.ts";
import { retrying, serveQueue } from "./QueueProcess.ts";

/** Where one project's local hosts are. The three processes get the same one. */
export const Place = Schema.Struct({
  /** The folder that holds `.kalfa/kalfa.toml`. No agent's work may change that file. */
  settings: Schema.NonEmptyString,
  /** The bare Git repository, as an absolute path. */
  git: Schema.NonEmptyString,
  /** The SQLite file of the build host, which makes one more file beside it, with `.host` after the name, as its lock. */
  builds: Schema.NonEmptyString,
  /**
   * The SQLite file of the code host: its changes, reviews, checks, rules and queue. The queue process makes a third file beside it, with
   * `.queue` after the name, as its lock.
   */
  changes: Schema.NonEmptyString,
  repository: RepositoryPath.RepositoryPath,
});
export type Place = typeof Place.Type;

const git: GitSettings = {
  limits: {
    commits: 100_000,
    refs: 100_000,
    bytes: 1_000_000,
    files: 100_000,
    diff: 100_000_000,
    blob: 10_000_000,
    time: "1 minute",
    remote: "10 minutes",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "kalfa", email: "kalfa@localhost" },
};

const buildSettings = SettingGroup.make(
  "kalfa",
  Builds.pollInterval,
  Builds.logBytes,
  Builds.logWait,
  Builds.retryInterval,
);
const changeSettings = SettingGroup.make("kalfa", ...Settings.all, Changes.pollInterval);
const duration = Schema.decodeSync(Schema.DurationFromString);
const from = ({ settings }: Place) => ({ version: "0.0.0", repo: settings });

// Another process has each file open too, so a writer waits for its turn.
const open = (path: string) =>
  Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(path, { timeout: 5_000 })),
    (db) => Effect.sync(() => db.close()),
  ).pipe(Effect.map(fromNodeSqlite));

/** The local code host with everything it offers, written to as the project's account. Only this file sees it whole. */
const changeHost = Effect.fnUntraced(function* (
  place: Place,
  { accounts }: ProjectRows,
  repo: Repository["Service"],
) {
  const settings = yield* changeSettings.pipe(
    Effect.provide(SettingGroup.layer(changeSettings, from(place))),
  );
  const database = yield* open(place.changes);
  const host = Effect.suspend(() =>
    Layer.build(
      Changes.layer({
        database,
        repositories: new Map([[place.repository, repo]]),
        writer: accounts.project,
        settings,
      }),
    ),
  );
  return { host, poll: duration(settings.pollInterval) };
});
const repositoryAt = (place: Place) =>
  Effect.map(Layer.build(Git.layer({ path: place.git, settings: git })), Context.get(Repository));
const buildValues = (place: Place) =>
  buildSettings.pipe(Effect.provide(SettingGroup.layer(buildSettings, from(place))));

// SQLite's own number for a file that another connection holds.
const isBusy = Schema.is(Schema.Struct({ errcode: Schema.Literal(5) }));
/**
 * Holds this file for as long as this process lives, so no second process of its kind starts. The system lets go of it when the process
 * dies. The lines call the process `kind`, and `owner` is whose lock the file is.
 */
const onlyOne = Effect.fnUntraced(function* (path: string, kind: string, owner: string) {
  yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        // One that was just killed may take a moment to be gone.
        const db = new DatabaseSync(path, { timeout: 5_000 });
        db.exec("BEGIN EXCLUSIVE");
        // A lock file that this account may not write stops the process.
        accessSync(path, constants.W_OK);
        return db;
      },
      catch: (error) =>
        refuse(
          isBusy(error)
            ? `Another ${kind} runs for this project. Stop it before you start this one.`
            : `The ${owner}'s lock file cannot be used: ${path}. Stop every ${kind}, check that this account may write it, then delete it.`,
        ),
    }),
    (db) => Effect.sync(() => db.close()),
  );
});

/** Runs the project's jobs for each build it is asked for, until it is stopped. The runner it is given says where they run. */
export const buildHost = Effect.fn("fabrikalfa.hosts.builds")(function* (place: Place) {
  // First, so a host that waited here works by the file as it is now, and the lock goes last, after the jobs have ended.
  yield* onlyOne(place.builds + ".host", "build host", "build host");
  const { commands } = yield* readRows(place.settings);
  const { pollInterval, logBytes, logWait, retryInterval } = yield* buildValues(place);
  return yield* Builds.serve({
    database: yield* open(place.builds),
    commands,
    poll: duration(pollInterval),
    logBytes,
    logWait: duration(logWait),
    retry: duration(retryInterval),
  });
}, Effect.scoped);

/** Copies finished builds to the code host as checks and merges its queue, until it is stopped. */
export const queueProcess = Effect.fn("fabrikalfa.hosts.queue")(function* (place: Place) {
  const rows = yield* readRows(place.settings);
  yield* onlyOne(place.changes + ".queue", "queue process", "queue");
  const builds = yield* open(place.builds);
  const { host, poll } = yield* changeHost(place, rows, yield* repositoryAt(place));
  // The other processes write these files too, and one may hold a file right now.
  const again = retrying(poll);
  const history = yield* again(Builds.history({ database: builds }));
  const context = yield* again(host);
  return yield* serveQueue({ repository: place.repository, rows, history, poll }).pipe(
    Effect.provideContext(context),
  );
}, Effect.scoped);

type Answer = Effect.Success<ReturnType<Context.Service.Shape<typeof Approvals>["call"]>>;
type Told<Tag extends Answer["_tag"]> = Extract<Answer, { readonly _tag: Tag }>;
type ReviewFailed =
  | Errors.ReadError
  | Errors.WriteError
  | Errors.NoSuchChangeRequest
  | Errors.ChangeRequestEnded;
/**
 * All that `approve` may do on the code host. It is a plain value for that one installer and no service, so nothing that hands services to
 * programs can hand it on.
 */
export interface ReviewHost {
  /** What a yes to this commit would be about. It writes nothing. */
  readonly look: (commit: string) => Effect.Effect<Told<"looked"> | Told<"refused">, ReviewFailed>;
  /** Saves this account's yes to one whole commit, once for each `request`. The same request again gets the same answer. */
  readonly approve: (
    reviewer: HostAccount.HostAccount,
    commit: string,
    request: string,
  ) => Effect.Effect<Told<"approved"> | Told<"refused">, ReviewFailed>;
}

/** The narrow way to review on the local code host. `ci` is the list of paths that count as CI in the project's rules. */
export const reviewHost = (
  { repository, ci }: { readonly repository: Place["repository"]; readonly ci: readonly string[] },
  repo: Repository["Service"],
  given: {
    readonly host: Pick<CodeHost.CodeHost["Service"], "get">;
    readonly patchSets: Changes.PatchSets["Service"];
    readonly reviews: Pick<Changes.Reviews["Service"], "add" | "saved">;
  },
): ReviewHost => {
  const { host, patchSets, reviews } = given;
  const refused = (why: string) => ({ _tag: "refused", why }) as const;
  const { head } = BranchHosts.local(repository, repo, Effect.die("nothing is written here"));
  const placed = Effect.fnUntraced(function* (id: ChangeRequest.ChangeRequestId, commit: CommitId) {
    const sets = Option.getOrElse(yield* patchSets.read(id), () => []);
    const set = sets.findLast((each) => each.commit === commit);
    return set && { commit, change: id.number, patchSet: set.number };
  });
  /** The one open change that ends at the commit these characters mean, and where the commit is in it. */
  const find = Effect.fnUntraced(function* (commit: string) {
    const filter = new ChangeRequest.Filter({ states: ["Open"] });
    const [change, ...others] = (yield* host.get(
      Read.Read.changeRequests(repository, filter),
    )).filter(({ newest }) => newest.startsWith(commit));
    if (!change) return refused("none");
    if (others.length > 0)
      return refused(others.every(({ newest }) => newest === change.newest) ? "many" : "unclear");
    const at = yield* placed(change.id, change.newest);
    return at ? ({ _tag: "found", change, at } as const) : refused("none");
  });
  /** What the change itself does, from where it left its target: what the printed `git diff` shows. */
  const patchOf = Effect.fnUntraced(
    function* ({ target, newest: commit, author }: ChangeRequest.ChangeRequest) {
      const onto = yield* head(repository, target);
      if (Option.isNone(onto)) return null;
      const paths = yield* RefRule.changedPaths({
        target: onto.value,
        commit,
        merged: Option.none(),
      });
      const [base] = yield* repo.mergeBases(onto.value, commit);
      if (Option.isNone(paths) || !base) return null;
      // Under a rule that asks for nothing, all that is missing is a rule for each CI path, by the match that a merge is judged by.
      const loose = RefRule.missing({
        rule: Option.some({ checks: [], needs: [] }),
        ci,
        commit,
        author,
        reviews: new Review.ReviewList({ reviews: [] }),
        checks: Check.CheckSet.from([]),
        paths,
      }).flatMap((each) => (each._tag === "rule" ? each.paths : []));
      return { base, changed: paths.value.length, ci: loose.length };
    },
    Effect.provideService(Repository, repo),
    Effect.catchTags({
      GitUnavailable: (error) =>
        Effect.fail(new Errors.HostUnavailable({ cause: Redacted.make(error) })),
      TimedOut: (error) => Effect.fail(new Errors.HostUnavailable({ cause: Redacted.make(error) })),
      NoSuchCommit: () => Effect.succeed(null),
      TooMany: () => Effect.succeed(null),
      HistoryTooShort: () => Effect.succeed(null),
    }),
  );
  return {
    look: Effect.fnUntraced(function* (typed) {
      const found = yield* find(typed);
      if (found._tag === "refused") return found;
      const { change, at } = found;
      const set = yield* host.get(Read.Read.checks(repository, at.commit));
      const { passed, failed, pending, none } = set.tally(set.checks.map(({ name }) => name));
      return {
        _tag: "looked",
        ...at,
        target: change.target,
        patch: yield* patchOf(change),
        checks: {
          passed: passed.length,
          failed: failed.length,
          waiting: pending.length,
          none: none.length,
        },
      };
    }),
    approve: Effect.fnUntraced(function* (reviewer, typed, request) {
      const saved = yield* reviews.saved(request);
      // First, since the change may have moved on or been merged after this very yes was saved.
      if (Option.isSome(saved)) {
        const { change, review } = saved.value;
        const at = review.commit === typed ? yield* placed(change, review.commit) : undefined;
        return at ? { _tag: "approved", ...at, account: review.reviewer.name } : refused("other");
      }
      const found = yield* find(typed);
      if (found._tag === "refused") return found;
      const { change, at } = found;
      yield* reviews.add(change.id, new Review.Approve({ reviewer, commit: at.commit }), request);
      return { _tag: "approved", ...at, account: reviewer.name };
    }),
  };
};

/** Everything the project itself may use of its local hosts. The five that programs work through are apart from the one way to review. */
export const openHosts = Effect.fn("fabrikalfa.hosts.open")(function* (place: Place) {
  const rows = yield* readRows(place.settings);
  const { repository } = place;
  const repo = yield* repositoryAt(place);
  const context = yield* (yield* changeHost(place, rows, repo)).host;
  const builds = yield* open(place.builds);
  const { commands } = yield* Builds.history({ database: builds });
  const rules = Context.get(context, Changes.RefRules);
  yield* checkHosts(rows, { repository, commands, rules });
  const { pollInterval } = yield* buildValues(place);
  const running = yield* Layer.build(
    Builds.layer({
      database: builds,
      poll: duration(pollInterval),
      account: rows.accounts.project.name,
    }).pipe(Layer.provide(Layer.succeed(Repository, repo))),
  );
  const host = Context.get(context, CodeHost.CodeHost);
  const patchSets = Context.get(context, Changes.PatchSets);
  const writer = <I, S>(service: Context.Service<I, S>) =>
    Effect.succeed(Context.get(context as Context.Context<I>, service));
  const hosts = Context.make(BuildHost.BuildHost, Context.get(running, BuildHost.BuildHost)).pipe(
    Context.add(Builds.Builds, Context.get(running, Builds.Builds)),
    Context.add(BranchHosts, BranchHosts.local(repository, repo, writer(CodeHost.CommitWriter))),
    Context.add(
      ChangeHosts,
      ChangeHosts.local(repository, repo, {
        host,
        patchSets,
        opener: writer(CodeHost.OpenWriter),
      }),
    ),
    Context.add(
      QueueHosts,
      QueueHosts.local(repository, repo, {
        host,
        patchSets,
        queue: Context.get(context, Changes.Queue),
        rules,
        writer: writer(CodeHost.QueueWriter),
      }),
    ),
  );
  const reviews = Context.get(context, Changes.Reviews);
  return {
    hosts,
    /** The account of each member who may review, as the project's file lists them. */
    people: rows.accounts.people,
    reviews: reviewHost({ repository, ci: rows.ci }, repo, { host, patchSets, reviews }),
  };
});

/**
 * The hosts the project's programs work through, to be given to their installers. It holds no way to write a check, set a rule, add a review
 * or merge: those stay in here.
 */
export const projectHosts = (place: Place) =>
  Layer.effectContext(Effect.map(openHosts(place), ({ hosts }) => hosts));
