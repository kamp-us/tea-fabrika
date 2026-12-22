import { Repository } from "@kalfa/git/Repository";
import type { Database } from "@kalfa/ledger/sqlite";
import {
  type Array as Arr,
  Config,
  Context,
  Duration,
  Effect,
  Equal,
  type FileSystem,
  Layer,
  Option,
  Record,
  Schema,
  Stream,
} from "effect";
import type { ChildProcessSpawner } from "effect/process";

import { BuildId, type JobName } from "../Build.ts";
import { BuildHost, type HostBuild } from "../BuildHost.ts";
import { Builds } from "../Builds.ts";
import type { HostError } from "../Errors.ts";
import * as Jobs from "./Jobs.ts";
import { failure, open, type Request } from "./Store.ts";

/** One scoped connection to the host database, outside the checkout. */
export interface ClientOptions {
  readonly database: Database;
  readonly poll: Duration.Duration;
  /** The host account this connection cancels as. Without one, its cancels name nobody. */
  readonly account?: string;
}

/** Only the host process gets the absolute Git directory and trusted argument vectors. */
export interface HostOptions extends ClientOptions {
  readonly gitDirectory: string;
  readonly commands: ReadonlyMap<JobName, Arr.NonEmptyReadonlyArray<string>>;
  /** The most bytes of its output kept for each job. */
  readonly logBytes: number;
  /** The longest wait, once a job exited, for the rest of its output. */
  readonly logWait: Duration.Duration;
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
        cancel: ({ build }) => store.cancel(build, options.account),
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

/**
 * Run in a separate process. While another process holds its file, it waits and goes on; only a fault that does not pass ends it. A lost
 * claim remains pending because its jobs may have run.
 */
export const serve = (
  options: HostOptions,
): Effect.Effect<
  never,
  HostError,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    if (!Number.isSafeInteger(options.logBytes) || options.logBytes < 1)
      return yield* failure("InvalidLogBytes");
    if (!Duration.isFinite(options.logWait)) return yield* failure("InvalidLogWait");
    const store = yield* connect(options, { wait: options.poll });
    yield* store.saveCommands(Object.fromEntries(options.commands));
    const path = yield* Config.String("PATH").pipe(Effect.catch(() => failure("MissingPath")));
    while (true) {
      for (const raw of yield* store.pending) {
        // A broken request or checkout affects only that build. Its span names the fault.
        // The claim waits here, so a held file never gathers claimers.
        yield* Effect.gen(function* () {
          const id = yield* Schema.decodeUnknownEffect(BuildId)(raw).pipe(
            Effect.catchTag("SchemaError", () => failure("InvalidBuildId")),
          );
          const request = yield* store.claim(id);
          if (request)
            yield* Jobs.run(options, path, store, request).pipe(Effect.ignore, Effect.forkScoped);
        }).pipe(Effect.withSpan("ci.local.dispatch"), Effect.ignore);
      }
      yield* Effect.sleep(options.poll);
    }
  }).pipe(Effect.scoped);
