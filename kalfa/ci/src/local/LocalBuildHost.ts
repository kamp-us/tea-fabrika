import { Repository } from "@kalfa/git/Repository";
import type { Database } from "@kalfa/ledger/sqlite";
import {
  type Array as Arr,
  Context,
  DateTime,
  Duration,
  Effect,
  Equal,
  Latch,
  Layer,
  Option,
  Record,
  Schema,
  Stream,
} from "effect";

import { BuildId, type JobName } from "../Build.ts";
import { BuildHost, type HostBuild } from "../BuildHost.ts";
import { Builds, type Note } from "../Builds.ts";
import type { HostError } from "../Errors.ts";
import { type JobKey, JobRunner } from "./JobRunner.ts";
import * as Jobs from "./Jobs.ts";
import { type Canceled, failure, open, type Request, type Store } from "./Store.ts";

/** One scoped connection to the host database, outside the checkout. */
export interface ClientOptions {
  readonly database: Database;
  readonly poll: Duration.Duration;
  /** The host account this connection cancels as. Without one, its cancels name nobody. */
  readonly account?: string;
}

/** Only the host process gets the trusted argument vectors. */
export interface HostOptions extends ClientOptions {
  readonly commands: ReadonlyMap<JobName, Arr.NonEmptyReadonlyArray<string>>;
  /** The most bytes of its output kept for each job. */
  readonly logBytes: number;
  /** The longest wait, once a job exited, for the rest of its output. */
  readonly logWait: Duration.Duration;
  /** How long until the host tries again what its runner refused: the start of a job, or taking its place away. */
  readonly retry: Duration.Duration;
  readonly tell?: Tell;
}

/** What a host tells whoever started it, while it runs. */
export interface Tell {
  /** The file is this host's now, and it takes builds. It says so once. */
  readonly ready: Effect.Effect<void>;
  /** Why a build does not go on, once for each change of it. A host that starts tells it again. */
  readonly note: (build: BuildId, note: Note) => Effect.Effect<void>;
}

/** What another process may read of a build host's file. It starts, cancels and writes nothing. */
export interface History {
  /**
   * Every state a build was told in past this position, in order, with the request it is of. A build's first row is where it was asked for, so
   * the order of the first rows is the order of the asks, and the last one of a commit is its newest.
   */
  readonly after: (position: number) => Effect.Effect<
    ReadonlyArray<{
      readonly position: number;
      readonly request: Request;
      readonly state: HostBuild;
    }>,
    HostError
  >;
  /** What the build host runs, by job, as it said when it last started. None: it never started. */
  readonly commands: Effect.Effect<Option.Option<HostOptions["commands"]>, HostError>;
}

const connect = ({ database, poll }: ClientOptions, waits?: { readonly wait: Duration.Duration }) =>
  Duration.isPositive(poll) && Duration.isFinite(poll)
    ? open(database, waits)
    : failure("InvalidPoll");

/** Open a build host's file to read what it did, for a process that acts on finished builds. */
export const history = ({
  database,
}: Pick<ClientOptions, "database">): Effect.Effect<History, HostError> =>
  Effect.map(open(database), ({ after, commands }) => ({
    after,
    commands: Effect.map(
      commands,
      Option.map((saved) => new Map(Record.toEntries(saved))),
    ),
  }));

/** The jobs that go on in their places with no host. The next host reads their results. */
export const running = Effect.fn("ci.local.running")(function* ({
  database,
}: Pick<ClientOptions, "database">): Effect.fn.Return<ReadonlyArray<JobKey>, HostError> {
  const store = yield* open(database);
  const keys: Array<JobKey> = [];
  for (const { _tag, build } of yield* store.list(DateTime.makeUnsafe(0))) {
    if (_tag !== "HostRunning") continue;
    const found = Option.getOrUndefined(yield* store.read(build));
    const at = found && (yield* store.standing(found.request));
    // One that waits for a try has not started, and nobody can say what became of a lost one. One with no answer may well go on.
    const stands = found?.note && ["NotStarted", "ResultLost"].includes(found.note._tag);
    if (at?.launch?.start && !stands) keys.push({ build, job: at.job });
  }
  return keys;
});

/**
 * A person's cancel of one build, which needs no project and no host that runs. It names no account. A build that a host has ends only once that
 * host, or the next one, has seen to its job.
 */
export const cancel = (
  { database }: Pick<ClientOptions, "database">,
  build: BuildId,
): Effect.Effect<Canceled, HostError> =>
  Effect.flatMap(open(database), (store) => store.cancel(build));

/** The project's connection. Closing it never stops the independent host. */
export const layer = (
  options: ClientOptions,
): Layer.Layer<BuildHost | Builds, HostError, Repository> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const repo = yield* Repository;
      const store = yield* connect(options);
      const host = BuildHost.of({
        holds: Effect.fn("ci.local.holds")(function* (commit) {
          return yield* repo.readCommit(commit).pipe(
            Effect.as(true),
            Effect.catchTag("NoSuchCommit", () => Effect.succeed(false)),
            Effect.catch((error) => failure(error._tag)),
          );
        }),
        ask: ({ build, commit, jobs }) => store.ask({ build, commit, jobs }),
        start: (build, commit, jobs) => store.start({ build, commit, jobs }),
        cancel: ({ build }) => Effect.asVoid(store.cancel(build, options.account)),
        lookup: Effect.fn("ci.local.lookup")(function* ({ build, commit, jobs }) {
          const found = yield* store.read(build);
          if (Option.isNone(found)) return Option.none();
          if (!Equal.equals(found.value.request, { build, commit, jobs }))
            return yield* failure("DifferentRequest");
          return Option.some(found.value.state);
        }),
        list: store.list,
        changes: Stream.unwrap(
          Effect.map(store.latest, (initial) =>
            Stream.paginate(initial, (cursor) =>
              Effect.gen(function* () {
                yield* Effect.sleep(options.poll);
                const rows = yield* store.after(cursor);
                return [
                  rows.map((row) => row.state),
                  Option.some(rows.at(-1)?.position ?? cursor),
                ] as const;
              }),
            ),
          ),
        ),
      });
      return Context.make(BuildHost, host).pipe(
        Context.add(Builds, {
          // A build whose row is of another request still shows it, so its reader can see the two disagree.
          read: ({ build }) => store.read(build),
          ofCommit: store.ofCommit,
        }),
      );
    }),
  );

/** The store for one build, which also tells each note that is not the one before it. */
const telling = (store: Store, tell?: Tell): Store => {
  if (!tell) return store;
  let last: Note | undefined;
  return {
    ...store,
    note: Effect.fnUntraced(function* (request, note) {
      yield* store.note(request, note);
      if (note && !Equal.equals(last, note)) yield* tell.note(request.build, note);
      last = note;
    }),
  };
};

/**
 * Run in a separate process, one for a file. While another process holds the file, it waits and goes on; only a fault that does not pass ends
 * it, or another host that takes the file over.
 *
 * It goes on with every build a host before it left open. A job whose start was saved is only looked at, never started in another place, so a
 * result that is lost stays unknown until somebody cancels the build.
 */
export const serve = (options: HostOptions): Effect.Effect<never, HostError, JobRunner> =>
  Effect.gen(function* () {
    if (!Number.isSafeInteger(options.logBytes) || options.logBytes < 1)
      return yield* failure("InvalidLogBytes");
    if (!Duration.isFinite(options.logWait)) return yield* failure("InvalidLogWait");
    if (!Duration.isPositive(options.retry) || !Duration.isFinite(options.retry))
      return yield* failure("InvalidRetry");
    const store = yield* connect(options, { wait: options.poll });
    const runner = yield* JobRunner;
    const unfinished = yield* store.takeOver(Object.fromEntries(options.commands));
    if (options.tell) yield* options.tell.ready;

    // Open while a place may be left that no job needs: at the start, and once one could not be taken away.
    const leftover = yield* Latch.make(true);
    yield* Effect.gen(function* () {
      yield* leftover.await;
      yield* leftover.close;
      // Listed before the file is read, so the place of a job that begins meanwhile is never taken for one of these.
      for (const key of yield* store.over(yield* runner.left))
        yield* Effect.andThen(runner.remove(key), store.removed(key)).pipe(
          Effect.catch(() => leftover.open),
        );
    }).pipe(
      Effect.withSpan("ci.local.clean"),
      Effect.catch(() => leftover.open),
      Effect.andThen(Effect.sleep(options.retry)),
      Effect.forever,
      Effect.forkScoped,
    );

    /** A broken request or place affects only that build. Its span names the fault. */
    const dispatch = (
      raw: unknown,
      take: (id: BuildId) => Effect.Effect<Request | undefined, HostError>,
    ) =>
      // The claim waits here, so a held file never gathers claimers.
      Effect.gen(function* () {
        const id = yield* Schema.decodeUnknownEffect(BuildId)(raw).pipe(
          Effect.catchTag("SchemaError", () => failure("InvalidBuildId")),
        );
        const request = yield* take(id);
        if (request)
          yield* Jobs.run(options, telling(store, options.tell), request, leftover.open).pipe(
            Effect.ignore,
            Effect.forkScoped,
          );
      }).pipe(Effect.withSpan("ci.local.dispatch"), Effect.ignore);

    for (const raw of unfinished)
      yield* dispatch(raw, (id) =>
        Effect.map(store.read(id), (found) => Option.getOrUndefined(found)?.request),
      );
    while (true) {
      for (const raw of yield* store.pending) yield* dispatch(raw, store.claim);
      yield* Effect.sleep(options.poll);
    }
  }).pipe(Effect.scoped);
