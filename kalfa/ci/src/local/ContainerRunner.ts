/** Runs each job in a container of its own, with the files of one commit and nothing of this computer. */
import * as Container from "@kalfa/container";
import { CommitId } from "@kalfa/git/CommitId";
import * as Worktree from "@kalfa/git/Worktree";
import { Array as Arr, Duration, Effect, Layer, Schema, Stream } from "effect";
import { Digest, layerWebCrypto, sha256 } from "effect/crypto/Digest";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BuildId, JobName } from "../Build.ts";
import type { HostError } from "../Errors.ts";
import { JobKey, JobRunner, RunnerRefused } from "./JobRunner.ts";
import { failure } from "./Store.ts";

/** Where the containers come from, and what each one gets. */
export interface ContainerOptions extends Pick<
  Container.Spec,
  "image" | "size" | "cpus" | "memory" | "processes" | "tmp"
> {
  /**
   * The absolute path of the build host's file. The containers are marked with it, so the hosts of two projects leave each other's alone. Give the
   * same path each time, not a link to it: under another one the host does not find its containers.
   */
  readonly builds: string;
  /** The own folder of the bare Git repository that holds the commits. */
  readonly gitDirectory: string;
  /** How long a canceled job has to end by itself. */
  readonly stopWait: Duration.Duration;
  /** The container tool's name or path. */
  readonly tool?: string;
  /** The folder the container service keeps its data in, where that is not the tool's own default. */
  readonly data?: string;
}

/** The checkout is one folder down, since the container keeps the job's temporary files beside it. */
const FOLDER = `${Container.HOME}/work`;
const BUILDS = "kalfa.ci.builds";
const BUILD = "kalfa.ci.build";
const JOB = "kalfa.ci.job";
/** The most output `Container.Job` keeps for a job. */
const MOST = 16 * 1024 * 1024;
/** For one commit and its files as a pack, which goes through this process. */
const PACK: Worktree.Limit = { bytes: 512 * 1024 * 1024, time: Duration.minutes(5) };
const SHORT: Worktree.Limit = { bytes: 1000, time: Duration.seconds(30) };

const checkout = (detail: string) => new RunnerRefused({ reason: "checkout", detail });
const refused = ({ reason, message }: Container.Refused) =>
  new RunnerRefused({ reason, detail: message });

/** Runs one program on this computer, for `Worktree.seed`. Beside a repository it is the `Read` of whoever fills a container from there. */
export const reader =
  (spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]): Worktree.Read<RunnerRefused> =>
  ([program, ...args], { bytes, time }, stdin) =>
    Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make(program, args, {
          stdin: stdin ?? "ignore",
          stderr: "ignore",
          forceKillAfter: "5 seconds",
        }),
      );
      let size = 0;
      const [out, code] = yield* Effect.all(
        [
          child.stdout.pipe(
            Stream.mapEffect((chunk) => {
              size += chunk.length;
              return size <= bytes ? Effect.succeed(chunk) : checkout("printed too much");
            }),
            Stream.mkUint8Array,
          ),
          child.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      return code === 0 ? out : yield* checkout(`git ended with ${code}`);
    }).pipe(
      Effect.scoped,
      Effect.catchTag("PlatformError", ({ reason }) => checkout(reason._tag)),
      Effect.timeoutOrElse({ duration: time, orElse: () => checkout("git took too long") }),
    );

/** The runner over these containers. */
export const runnerOver = Effect.fnUntraced(function* (
  containers: Container.Containers,
  {
    builds,
    gitDirectory,
    image,
    size,
    cpus,
    memory,
    processes,
    tmp,
  }: Omit<ContainerOptions, "stopWait">,
): Effect.fn.Return<
  JobRunner["Service"],
  HostError,
  ChildProcessSpawner.ChildProcessSpawner | Digest
> {
  const read = reader(yield* ChildProcessSpawner.ChildProcessSpawner);
  const digest = yield* Digest;
  const hash = (...parts: ReadonlyArray<string>) =>
    Effect.map(digest.digestHex(sha256, new TextEncoder().encode(JSON.stringify(parts))), (hex) =>
      hex.slice(0, 40),
    );
  const ours = { [BUILDS]: yield* hash(builds) };
  /** The same for one job at any time, so a later host finds what an earlier one made. */
  const specOf = ({ build, job }: JobKey): Effect.Effect<Container.Spec> =>
    Effect.map(hash(builds, build, job), (name) => ({
      name: `kalfa-${name}`,
      labels: { ...ours, [BUILD]: build, [JOB]: job },
      image,
      size,
      cpus,
      memory,
      processes,
      tmp,
    }));
  // Said once at the start, and not as a refusal of each job.
  const some = yield* specOf({ build: BuildId.make("build:any"), job: JobName.make("any") });
  if (!Schema.is(Container.Spec)(some)) return yield* failure("InvalidContainer");

  const kept = (key: JobKey, start: Container.Start) =>
    Effect.map(specOf(key), (spec) => containers.kept(spec, start));

  /** Puts the commit's files in and asks the container which commit it has. No program of the job has run there. */
  const fill = Effect.fnUntraced(function* (
    guest: Container.Guest,
    commit: CommitId,
    seed: Uint8Array,
  ) {
    yield* guest.read(["/usr/bin/mkdir", "-p", `${FOLDER}/.git/objects`], SHORT);
    yield* Worktree.open(guest.read, { folder: FOLDER, commit, seed, limit: PACK });
    const head = yield* guest.read(
      ["/usr/bin/git", "-C", FOLDER, "rev-parse", "--verify", "HEAD"],
      SHORT,
    );
    return yield* Schema.decodeEffect(CommitId)(new TextDecoder().decode(head).trim());
  });

  return JobRunner.of({
    prepare: Effect.fn("ci.local.prepare")(function* (key, commit) {
      const spec = yield* specOf(key);
      const seed = yield* Worktree.seed(read, { store: gitDirectory, commit, limit: PACK });
      yield* containers.remove(spec).pipe(Effect.mapError(refused));
      yield* containers.make(spec).pipe(Effect.mapError(refused));
      const { start, value } = yield* containers
        .keep(spec, (guest) =>
          fill(guest, commit, seed).pipe(
            Effect.mapError((error) =>
              // The container itself is fine here, so it is Git that failed.
              error._tag === "SchemaError" || error.reason === "failed"
                ? checkout(error.message)
                : refused(error),
            ),
          ),
        )
        .pipe(Effect.catchTag("ContainerRefused", (error) => Effect.fail(refused(error))));
      return { start, actual: value };
    }),
    run: Effect.fn("ci.local.launch")(function* (key, start, { command, bytes, wait }) {
      const job = yield* Container.Job.makeEffect({
        command,
        cwd: FOLDER,
        // One byte more than is kept, so the end can tell a cut from a short output.
        bytes: Math.min(bytes + 1, MOST),
        wait,
      }).pipe(
        Effect.mapError(
          () => new RunnerRefused({ reason: "failed", detail: "no container takes this command" }),
        ),
      );
      const { run } = yield* kept(key, start);
      yield* run(job).pipe(Effect.mapError(refused));
    }),
    look: (key, start) =>
      Effect.flatMap(kept(key, start), ({ look }) => Effect.mapError(look, refused)),
    stop: (key, start) =>
      Effect.flatMap(kept(key, start), ({ stop }) => Effect.mapError(stop, refused)),
    remove: (key) =>
      Effect.flatMap(specOf(key), (spec) => Effect.mapError(containers.remove(spec), refused)),
    left: containers.find(ours).pipe(
      Effect.mapBoth({
        onFailure: refused,
        onSuccess: Arr.filterMap(({ labels }) =>
          Schema.decodeUnknownResult(JobKey)({ build: labels[BUILD], job: labels[JOB] }),
        ),
      }),
    ),
  });
});

/** The runner of the installed build host. It starts nothing by itself. */
export const containerRunner = (
  options: ContainerOptions,
): Layer.Layer<JobRunner, HostError, ChildProcessSpawner.ChildProcessSpawner> =>
  Layer.effect(
    JobRunner,
    Effect.gen(function* () {
      const { tool, data, stopWait } = options;
      const containers = yield* Container.make({
        stopWait,
        ...(tool === undefined ? {} : { tool }),
        ...(data === undefined ? {} : { data }),
      });
      return yield* runnerOver(containers, options);
    }),
  ).pipe(Layer.provide(layerWebCrypto));
