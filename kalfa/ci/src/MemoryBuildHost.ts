/**
 * The memory host, the `@kalfa/ci/memory` entry point: a build host kept in the process, for tests and small tools, and the controls to drive it.
 *
 * **Details**
 *
 * It holds the commits it was given and the builds it started, each as the host says it is now. `changes` is a subscription: every change after the reader
 * joined, in order. Each change is stamped with Effect's `Clock`. The controls sit on `MemoryBuildHost` and never on `BuildHost`, so product code cannot
 * call them: hold a commit, end a build as the host would, make a call fail, and read the calls made, in order.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import {
  type Array as Arr,
  Context,
  DateTime,
  Effect,
  Exit,
  HashMap,
  HashSet,
  Layer,
  Option,
  Predicate,
  PubSub,
  Ref,
  Semaphore,
  Stream,
  type Take,
} from "effect";

import type { BuildId, JobName, Report } from "./Build.ts";
import { BuildHost, HostCanceled, HostEnded, type HostBuild, HostRunning } from "./BuildHost.ts";
import type { HostError } from "./Errors.ts";

/**
 * The calls of `BuildHost`, by name.
 *
 * @category models
 */
export type Call = "holds" | "start" | "cancel" | "list" | "changes";

/**
 * One call the host was asked: which, and what about (the commit, the build, the time, or nothing). A start also keeps the jobs it was asked to run.
 *
 * @category models
 */
export type Asked =
  | {
      readonly call: "start";
      readonly about: string;
      readonly jobs: Arr.NonEmptyReadonlyArray<JobName>;
    }
  | { readonly call: Exclude<Call, "start">; readonly about: string };

/**
 * The controls of the memory host.
 *
 * @category services
 */
export class MemoryBuildHost extends Context.Service<
  MemoryBuildHost,
  {
    /** The host holds this commit from now on. */
    readonly hold: (commit: CommitId) => Effect.Effect<void>;
    /** The host ends a build it started, with these verdicts. A build it never started dies. */
    readonly end: (build: BuildId, jobs: Report) => Effect.Effect<void>;
    /** One call fails with this error from now on, or answers again with none. A failing `changes` also ends every reader with the error. */
    readonly fail: (call: Call, error: Option.Option<HostError>) => Effect.Effect<void>;
    /** Every call the host was asked, in order. */
    readonly calls: Effect.Effect<ReadonlyArray<Asked>>;
  }
>()("@kalfa/ci/MemoryBuildHost") {}

interface State {
  readonly held: HashSet.HashSet<CommitId>;
  readonly builds: HashMap.HashMap<BuildId, HostBuild>;
  /** The commit each build was started under. */
  readonly commits: HashMap.HashMap<BuildId, CommitId>;
  readonly order: ReadonlyArray<BuildId>;
  readonly failing: HashMap.HashMap<Call, HostError>;
  readonly calls: ReadonlyArray<Asked>;
}

/**
 * A memory host that holds these commits and has started no build: the host and its controls. Each build starts on its own.
 *
 * **Details**
 *
 * It serves one repository and one CI: a build id names one build only inside it. So a `start` of a build it holds under another commit dies, naming the
 * build and both commits, as a host shared by two repositories would otherwise build one of their commits and report it as both.
 *
 * @category layers
 */
export const layer = (held: ReadonlyArray<CommitId>): Layer.Layer<BuildHost | MemoryBuildHost> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const state = yield* Ref.make<State>({
        held: HashSet.fromIterable(held),
        builds: HashMap.empty(),
        commits: HashMap.empty(),
        order: [],
        failing: HashMap.empty(),
        calls: [],
      });

      const changed = yield* PubSub.unbounded<Take.Take<HostBuild, HostError>>();
      // One change at a time: the state and the order readers see it in move together.
      const lock = yield* Semaphore.make(1);

      const asked = (one: Asked): Effect.Effect<void, HostError> =>
        Effect.flatMap(
          Ref.modify(state, (now): [Option.Option<HostError>, State] => [
            HashMap.get(now.failing, one.call),
            { ...now, calls: [...now.calls, one] },
          ]),
          Option.match({ onNone: () => Effect.void, onSome: Effect.fail }),
        );

      // Keeps a build as the host says it is now, and tells every reader.
      const put = (build: HostBuild): Effect.Effect<void> =>
        Effect.andThen(
          Ref.update(state, (now) => ({
            ...now,
            builds: HashMap.set(now.builds, build.build, build),
            order: [...now.order.filter((each) => each !== build.build), build.build],
          })),
          PubSub.publish(changed, [build]),
        );

      const current = (build: BuildId) =>
        Effect.map(Ref.get(state), (now) => HashMap.get(now.builds, build));

      const host = BuildHost.of({
        holds: (commit) =>
          Effect.andThen(
            asked({ call: "holds", about: commit }),
            Effect.map(Ref.get(state), (now) => HashSet.has(now.held, commit)),
          ),
        start: (build, commit, jobs) =>
          lock.withPermit(
            Effect.gen(function* () {
              yield* asked({ call: "start", about: build, jobs });
              const before = HashMap.get((yield* Ref.get(state)).commits, build);

              if (Option.isSome(before) && before.value !== commit) {
                return yield* Effect.die(
                  new Error(
                    `the memory host started ${build} under commit ${before.value}, not ${commit}: a host serves one repository`,
                  ),
                );
              }

              if (Option.isNone(yield* current(build))) {
                yield* Ref.update(state, (now) => ({
                  ...now,
                  commits: HashMap.set(now.commits, build, commit),
                }));
                yield* put(new HostRunning({ build, at: yield* DateTime.now }));
              }
            }),
          ),
        cancel: (build) =>
          lock.withPermit(
            Effect.gen(function* () {
              yield* asked({ call: "cancel", about: build.build });
              const now = yield* current(build.build);

              if (Option.isSome(now) && Predicate.isTagged(now.value, "HostRunning")) {
                yield* put(new HostCanceled({ build: build.build, at: yield* DateTime.now }));
              }
            }),
          ),
        list: (since) =>
          Effect.andThen(
            asked({ call: "list", about: DateTime.formatIso(since) }),
            Effect.map(Ref.get(state), (now) =>
              now.order.flatMap((id) =>
                Option.match(HashMap.get(now.builds, id), {
                  onNone: () => [],
                  onSome: (build) =>
                    DateTime.isGreaterThanOrEqualTo(build.at, since) ? [build] : [],
                }),
              ),
            ),
          ),
        changes: Stream.unwrap(
          Effect.as(asked({ call: "changes", about: "" }), Stream.fromPubSubTake(changed)).pipe(
            Effect.catch((error: HostError) => Effect.succeed(Stream.fail(error))),
          ),
        ),
      });

      const controls = MemoryBuildHost.of({
        hold: (commit) =>
          Ref.update(state, (now) => ({ ...now, held: HashSet.add(now.held, commit) })),
        end: (build, jobs) =>
          lock.withPermit(
            Effect.gen(function* () {
              if (Option.isNone(yield* current(build))) {
                return yield* Effect.die(new Error(`the memory host never started ${build}`));
              }

              yield* put(new HostEnded({ build, at: yield* DateTime.now, jobs }));
            }),
          ),
        fail: (call, error) =>
          lock.withPermit(
            Effect.gen(function* () {
              yield* Ref.update(state, (now) => ({
                ...now,
                failing: Option.match(error, {
                  onNone: () => HashMap.remove(now.failing, call),
                  onSome: (each) => HashMap.set(now.failing, call, each),
                }),
              }));

              if (call === "changes" && Option.isSome(error)) {
                yield* PubSub.publish(changed, Exit.fail(error.value));
              }
            }),
          ),
        calls: Effect.map(Ref.get(state), (now) => now.calls),
      });

      return Context.make(BuildHost, host).pipe(Context.add(MemoryBuildHost, controls));
    }),
  );
