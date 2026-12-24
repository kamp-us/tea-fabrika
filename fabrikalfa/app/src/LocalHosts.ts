/**
 * Three processes of a project on one computer, over the same Git repository and two SQLite files: the build host, the queue process,
 * and the hosts the project itself gets. Each reads the project's own file at its start and stops when the others work by another one.
 *
 * The build host, the queue process and the agents process each run once at a time for a project: a second one stops and says so. Of the
 * agents process only that lock is here. The rest is in `AgentsCommand.ts`.
 *
 * After a change to the file, start them again in this order: build host, queue process, project.
 */
import { accessSync, constants, existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { BuildHost } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import { Check, CodeHost, Read, RepositoryPath, Settings, Write } from "@kalfa/codehost";
import * as Changes from "@kalfa/codehost/local";
import { SettingGroup } from "@kalfa/config";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { BranchHosts, ChangeHosts, MayCheck, QueueHosts } from "@kalfa/os";
import { ConfigProvider, Context, Effect, Layer, Option, Schema } from "effect";

import { gitSettings } from "./LocalGit.ts";
import { checkHosts, checkRan, readRows, refuse, type Tables } from "./LocalSettings.ts";
import { retrying, serveQueue } from "./QueueProcess.ts";
import type { SavedVerdict } from "./ReviewRows.ts";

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
  /** The branch that a change of this project goes to, unless its writer is told another one. */
  target: Ref.BranchName,
});
export type Place = typeof Place.Type;
/** The part of a place that the hosts themselves use. What only a program needs is not in it, so nobody can leave that out unseen. */
type HostPlace = Pick<Place, "settings" | "git" | "builds" | "changes" | "repository">;

/** The build host's file of the project in this folder: the one place that names it, for the host, the project and a cancel. */
export const buildsOf = (settings: string) => join(settings, "builds.db");
/** Where the hosts of an approved project are. Its folder holds both files. */
export const placeOf = ({
  settings,
  git,
  repository,
}: Pick<Place, "settings" | "git" | "repository">): HostPlace => ({
  settings,
  git,
  builds: buildsOf(settings),
  changes: join(settings, "changes.db"),
  repository,
});

const buildSettings = SettingGroup.make(
  "kalfa",
  Builds.pollInterval,
  Builds.logBytes,
  Builds.logWait,
  Builds.retryInterval,
);
const changeSettings = SettingGroup.make("kalfa", ...Settings.all, Changes.pollInterval);
const pollSettings = SettingGroup.make("kalfa", Builds.pollInterval);
const standard = <A>(setting: { readonly default: Option.Option<A> }) =>
  Option.getOrThrow(setting.default);
const duration = Schema.decodeSync(Schema.DurationFromString);
const from = ({ settings }: Pick<Place, "settings">) => ({ version: "0.0.0", repo: settings });

// SQLite's own number for a file that another connection holds.
const isBusy = Schema.is(Schema.Struct({ errcode: Schema.Literal(5) }));
/** Opens one of the project's files, also while another process holds it. A writer then waits for its turn. */
const open = (path: string) =>
  Effect.acquireRelease(
    Effect.try({
      try: () => {
        const db = new DatabaseSync(path);
        try {
          // SQLite reads nothing of a file as it opens it.
          db.exec("SELECT name FROM sqlite_schema");
          accessSync(path, constants.W_OK);
        } catch (error) {
          if (!isBusy(error)) {
            db.close();
            throw error;
          }
        }
        db.exec("PRAGMA busy_timeout=5000");
        return db;
      },
      catch: () =>
        refuse(
          `This file of the project cannot be used: ${path}. Check that this account may write it and that nothing else was saved in its place. Then run this again.`,
        ),
    }),
    (db) => Effect.sync(() => db.close()),
  ).pipe(Effect.map(fromNodeSqlite));

/** The local code host with everything it offers, written to as the project's account. Only this file sees it whole. */
const changeHost = Effect.fnUntraced(function* (
  place: HostPlace,
  { accounts }: Pick<Tables, "accounts">,
  repo: Repository["Service"],
  settings: Changes.Options["settings"],
) {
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
const changeValues = (place: Pick<Place, "settings">) =>
  changeSettings.pipe(Effect.provide(SettingGroup.layer(changeSettings, from(place))));
const repositoryAt = (place: Pick<Place, "git">) =>
  Effect.map(
    Layer.build(Git.layer({ path: place.git, settings: gitSettings })),
    Context.get(Repository),
  );
/** Opens the project's Git repository, and with it checks the Git found in these folders. */
export const checkGit = (place: Pick<Place, "git">, path: string) =>
  repositoryAt(place).pipe(
    Effect.scoped,
    Effect.asVoid,
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ PATH: path }))),
  );
const buildValues = (place: Pick<Place, "settings">) =>
  buildSettings.pipe(Effect.provide(SettingGroup.layer(buildSettings, from(place))));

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

const lockOf = ({ builds }: Pick<Place, "builds">) => builds + ".host";
/** Makes this process the one build host of the project, until its scope closes. */
export const holdBuilds = (place: Pick<Place, "builds">) =>
  onlyOne(lockOf(place), "build host", "build host");
/** Whether a build host runs for the project now. It asks with a read, so it never keeps one from its start. */
export const hasBuildHost = (place: Pick<Place, "builds">) =>
  Effect.sync(() => {
    if (!existsSync(lockOf(place))) return false;
    try {
      const db = new DatabaseSync(lockOf(place), { readOnly: true, timeout: 0 });
      try {
        db.prepare("SELECT name FROM sqlite_schema").all();
      } finally {
        db.close();
      }
      return false;
    } catch (error) {
      return isBusy(error);
    }
  });
/** Makes this process the one agents process of the project, until its scope closes: two would stop each other's containers. */
export const holdAgents = ({ settings }: Pick<Place, "settings">) =>
  onlyOne(join(settings, "agents.db.host"), "agents process", "agents process");
/** What the project's file says of its build host, without where a job runs. */
export const buildOptions = Effect.fnUntraced(function* (place: Pick<Place, "settings">) {
  const { commands } = yield* readRows(place.settings);
  const { pollInterval, logBytes, logWait, retryInterval } = yield* buildValues(place);
  return {
    commands,
    poll: duration(pollInterval),
    logBytes,
    logWait: duration(logWait),
    retry: duration(retryInterval),
  };
});

/**
 * Makes this process the one queue process of the project, until its scope closes. What it answers with copies finished builds to the code host as
 * checks and merges its queue, until it is stopped.
 */
export const queueProcess = Effect.fn("fabrikalfa.hosts.queue")(function* (place: HostPlace) {
  // First, so one that waited here works by the file as it is then.
  yield* onlyOne(place.changes + ".queue", "queue process", "queue");
  const rows = yield* readRows(place.settings);
  const repo = yield* repositoryAt(place);
  const builds = yield* open(place.builds);
  const { host, poll } = yield* changeHost(place, rows, repo, yield* changeValues(place));
  return Effect.fnUntraced(function* (ready: Effect.Effect<void>) {
    // The other processes write these files too, and one may hold a file right now.
    const again = retrying(poll);
    const history = yield* again(Builds.history({ database: builds }));
    const context = yield* again(host);
    return yield* serveQueue({
      repository: place.repository,
      rows,
      history,
      poll,
      ready,
    }).pipe(Effect.provideContext(context));
  }, Effect.scoped);
});

/** The project's side of its build host: a way to ask for a build, and one to read what became of it. It cancels as `account`, if it has one. */
const buildsHost = Effect.fnUntraced(function* (
  database: Effect.Success<ReturnType<typeof open>>,
  repo: Repository["Service"],
  pollInterval: string,
  account?: string,
) {
  const running = yield* Layer.build(
    Builds.layer({
      database,
      poll: duration(pollInterval),
      ...(account !== undefined && { account }),
    }).pipe(Layer.provide(Layer.succeed(Repository, repo))),
  );
  return Context.make(BuildHost.BuildHost, Context.get(running, BuildHost.BuildHost)).pipe(
    Context.add(Builds.Builds, Context.get(running, Builds.Builds)),
  );
});
/** How often `ci` alone looks. It reads no setting for that, so a wrong one closes no project that only checks. */
export const ciPoll = standard(Builds.pollInterval);
/** The hosts of `ci` alone, for a project that makes no changes yet. Its cancels name no account. */
export const ciHosts = (place: Pick<Place, "git" | "builds">) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const repo = yield* repositoryAt(place);
      return yield* buildsHost(yield* open(place.builds), repo, ciPoll);
    }),
  );

/** Stops a project whose queue process never ran, as `checkRan` says it. It reads no setting of the hosts, and closes what it opened. */
export const hostsRan = (place: HostPlace) =>
  Effect.fnUntraced(function* (tables: Tables) {
    const { repository } = place;
    const context = yield* (yield* changeHost(place, tables, yield* repositoryAt(place), {
      most: standard(Settings.listMost),
      pollInterval: standard(Changes.pollInterval),
    })).host;
    const { commands } = yield* Builds.history({ database: yield* open(place.builds) });
    yield* checkRan(tables, {
      repository,
      commands,
      rules: Context.get(context, Changes.RefRules),
    });
  }, Effect.scoped);

/**
 * The hosts the project's programs work through, to be given to their installers. It holds no way to write a check, set a rule, add a review
 * or merge: those stay in here.
 */
export const projectHosts = (place: HostPlace) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const rows = yield* readRows(place.settings);
      const { repository } = place;
      const repo = yield* repositoryAt(place);
      const context = yield* (yield* changeHost(place, rows, repo, yield* changeValues(place)))
        .host;
      const builds = yield* open(place.builds);
      const { commands } = yield* Builds.history({ database: builds });
      const rules = Context.get(context, Changes.RefRules);
      yield* checkHosts(rows, { repository, commands, rules });
      // The rest of `ci.local` is the build host's own.
      const { pollInterval } = yield* pollSettings.pipe(
        Effect.provide(SettingGroup.layer(pollSettings, from(place))),
      );
      const running = yield* buildsHost(builds, repo, pollInterval, rows.accounts.project.name);
      const host = Context.get(context, CodeHost.CodeHost);
      const patchSets = Context.get(context, Changes.PatchSets);
      const writer = <I, S>(service: Context.Service<I, S>) =>
        Effect.succeed(Context.get(context as Context.Context<I>, service));
      return running.pipe(
        Context.add(
          BranchHosts,
          BranchHosts.local(repository, repo, writer(CodeHost.CommitWriter)),
        ),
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
            withdrawer: writer(CodeHost.WithdrawWriter),
          }),
        ),
      );
    }),
  );

/** The one check that a review writes. */
const review = Check.CheckName.make("review");
const reviewHost = (
  repository: RepositoryPath.RepositoryPath,
  {
    host,
    poster,
  }: {
    readonly host: CodeHost.CodeHost["Service"];
    readonly poster: CodeHost.PostCheckWriter["Service"];
  },
) => ({
  /** The check `review` that a commit has now, whoever wrote it. */
  look: (commit: CommitId) =>
    Effect.map(host.get(Read.Read.checks(repository, commit)), ({ checks }) =>
      Option.fromUndefinedOr(checks.find(({ name }) => name === review)),
    ),
  /** Puts a verdict on its own commit. */
  publish: Effect.fnUntraced(function* ({ commit, check }: SavedVerdict) {
    yield* MayCheck;
    yield* poster.write(Write.Write.postCheck(repository, commit, { name: review, ...check }));
  }),
});
/** What a review may do on the code host: look at its own check, and publish a saved verdict as that check. */
export class ReviewHost extends Context.Service<ReviewHost, ReturnType<typeof reviewHost>>()(
  "@kampus/fabrikalfa/ReviewHost",
) {
  static readonly over = reviewHost;
}

/** The hosts of `review` alone. They stand apart from `projectHosts`, so no other program can come to a way to write a check. */
export const reviewHosts = (place: HostPlace) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const repo = yield* repositoryAt(place);
      const rows = yield* readRows(place.settings);
      const context = yield* (yield* changeHost(place, rows, repo, yield* changeValues(place)))
        .host;
      const host = Context.get(context, CodeHost.CodeHost);
      const poster = Context.get(context, CodeHost.PostCheckWriter);
      return Context.make(ReviewHost, reviewHost(place.repository, { host, poster })).pipe(
        Context.add(Repository, repo),
      );
    }),
  );
