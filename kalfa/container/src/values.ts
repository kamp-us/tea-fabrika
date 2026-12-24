import { type Array as Arr, Duration, Effect, Schema, type Scope, type Stream } from "effect";
import type { ChildProcessSpawner } from "effect/process";

/** The label this package adds to a container, with what the container was created with. */
export const SETUP = "kalfa.container.setup";

/** Where a guest finds its volume. It is its home, and the one folder it keeps. */
export const HOME = "/session";

const pattern = (regex: RegExp) => Schema.String.check(Schema.isPattern(regex));

/** A key that a network's label may have, up to 63 characters, but none of the tool's own marks. */
const KEY =
  /^(?=.{1,63}$)(?!com\.apple\.container\.)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

/** How much a size of `M` or `G` is. */
const megabytes = (size: string) => Number.parseInt(size, 10) * (size.endsWith("G") ? 1024 : 1);

/** What one container is made from. Its container, volume and network all have the one name and the same labels. */
export const Spec = Schema.Struct({
  /** Also the container's host name, so at most 63 characters. The tool takes no shorter name than this for all three. */
  name: pattern(/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/),
  /**
   * What marks the three as ours. A name in use without every one of these is never touched, so each has to come back
   * from the tool as it was given. The tool cuts a container's label at every `=`, even at the end, and may not see one
   * with an accent on it. So a value is printable ASCII without `=`, and never empty.
   */
  labels: Schema.Record(Schema.String, pattern(/^[ -<>-~]{1,512}$/)).check(
    // The keys are checked here, since a record passes over a key that its own schema of keys does not take.
    Schema.makeFilter(
      (labels) => {
        const keys = Object.keys(labels);
        return keys.length > 0 && keys.every((key) => KEY.test(key) && key !== SETUP);
      },
      { expected: `at least one label, each with a key the tool takes, and none named ${SETUP}` },
    ),
  ),
  /** The image's local name and its digest, as `name@sha256:...`. An image is never pulled. */
  image: pattern(/^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$/),
  /** How large the volume may grow. It is fixed once the volume is made. */
  size: pattern(/^[1-9][0-9]*[KMGT]$/).pipe(Schema.withConstructorDefault(Effect.succeed("20G"))),
  cpus: Schema.Int.check(Schema.isGreaterThan(0)).pipe(
    Schema.withConstructorDefault(Effect.succeed(2)),
  ),
  memory: pattern(/^[1-9][0-9]*[MG]$/).pipe(Schema.withConstructorDefault(Effect.succeed("2G"))),
  /**
   * How many processes and threads the agent's user may have at once in the container. Without it one job that starts
   * endless programs can keep the tool from every other container. Each program takes the number as it starts, so a new
   * one makes no new container. The start test alone runs three programs for each address of this computer, and 128
   * leaves it room for about 40. More than the container's own machine allows is refused, and nothing starts.
   */
  processes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(128)).pipe(
    Schema.withConstructorDefault(Effect.succeed(1024)),
  ),
  /**
   * How much `/tmp` may hold. It is in memory, so it has to be below `memory`, and well below is better: a program that
   * fills it leaves only the rest for the look at a job.
   */
  tmp: pattern(/^[1-9][0-9]*[MG]$/).pipe(Schema.withConstructorDefault(Effect.succeed("256M"))),
}).check(
  Schema.makeFilter(({ tmp, memory }) => megabytes(tmp) < megabytes(memory), {
    expected: "a tmp that is below the memory",
  }),
);
export type Spec = typeof Spec.Type;

/**
 * One start of one container, by the name of its rules. Every start makes another. It is plain text, so a caller may
 * save it and read it back in another process.
 */
export const Start = pattern(/^kalfa_[0-9a-f]{32}$/).pipe(Schema.brand("@kalfa/container/Start"));
export type Start = typeof Start.Type;

/** The most bytes of a job's output that can be kept. */
export const MOST = 16 * 1024 * 1024;

const word = pattern(/^[^\0]*$/);

/** One program that runs in a kept container, as the agent's user. */
export const Job = Schema.Struct({
  /** The program and its arguments. They show in the process list, so no secret belongs here. */
  command: Schema.NonEmptyArray(word).check(
    Schema.makeFilter(([program]) => program !== "" && !program.includes("="), {
      expected: "a program whose name is not empty and has no =",
    }),
  ),
  cwd: pattern(/^\/[^\0]*$/).pipe(Schema.withConstructorDefault(Effect.succeed(HOME))),
  /** How many bytes of the end of its output are kept, both streams together. `/tmp` has to have room for them. */
  bytes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MOST })),
  /** How long its output is still read once it ended, where a child it left holds that open. */
  wait: Schema.Duration.pipe(Schema.withConstructorDefault(Effect.succeed(Duration.seconds(1)))),
});
export type Job = typeof Job.Type;

/** What is known of the one job of a start. */
export const JobState = Schema.TaggedUnion({
  /** The container runs, and no job was started in it. A `run` that is still on its way may yet start one. */
  Idle: {},
  Running: {},
  /** How it ended, and the end of its output. This answer stays the same until the container restarts. */
  Ended: {
    status: Schema.TaggedUnion({
      Exited: { code: Schema.Int },
      Signaled: { signal: Schema.NonEmptyString },
    }),
    log: Schema.Uint8Array,
  },
  /** The start is over, or what kept the result died first. Nobody can say how the job ended, or whether it did. */
  Gone: {},
});
export type JobState = typeof JobState.Type;

/** How the container tool is run. */
export interface Settings {
  readonly tool: string;
  /** The longest one command of the tool may take, and the longest wait for a started container's first program. */
  readonly time: Duration.Duration;
  /** The most bytes one answer of the tool may hold. */
  readonly bytes: number;
  /** How long a job that is stopped has to end by itself, before it is killed. */
  readonly stopWait: Duration.Duration;
  /**
   * The folder the container service keeps its data in, as an absolute path, where that is not the tool's own default. It
   * is used only to start a service that is down.
   */
  readonly data?: string;
}

const MESSAGES = {
  missing: "The container tool did not start. Check that it is installed.",
  service: "The container service was not there, and no start of it has worked yet.",
  image: "The container image is not on this computer, or it is not the approved one.",
  foreign: "Something else already has this container's name, so it was left alone.",
  lost: "The container's volume is gone, and with it the files. No empty one was made in its place.",
  mounted:
    "The container can see something other than its own volume, or is on another network. No program was started.",
  rights: "The agent has rights in the container that it must not have. No program was started.",
  unproven:
    "The container could not reach this computer before the rules were set, so the test would prove nothing.",
  rules: "The container's firewall rules are not in place. No program was started.",
  reachable: "The firewall rules did not close the way to this computer. No program was started.",
  failed: "The container tool failed, or its answer was not understood.",
} as const;

/** Why nothing started. `detail` says what was seen, for a log. It never holds a guest program's output. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "ContainerRefused",
  {
    reason: Schema.Literals([
      "missing",
      "service",
      "image",
      "foreign",
      "lost",
      "mounted",
      "rights",
      "unproven",
      "rules",
      "reachable",
      "failed",
    ]),
    detail: Schema.String,
    /** Only with `failed`: the image has no filter file, so no start passes before it is built again. */
    rebuild: Schema.optionalKey(Schema.Literal(true)),
  },
) {
  override get message(): string {
    return `${MESSAGES[this.reason]} (${this.detail})`;
  }
}

/** A container that is there, running or not. */
export interface Found {
  readonly name: string;
  readonly labels: Spec["labels"];
}

declare const tested: unique symbol;

/**
 * A running container whose rules passed the start test. Only `open` and `keep` give one. It is good until the scope of
 * that `open` closes, or the `ready` of that `keep` ends.
 *
 * Every program it starts runs as the agent's user, in the volume's folder unless `cwd` names another, and only while
 * the tested rules are loaded: else it exits with 97 before it starts.
 */
export interface Guest {
  readonly [tested]: true;
  /**
   * Starts a program inside. It takes `cwd`, the standard streams and the kill options, and refuses any other option:
   * an environment variable would show in the process list. So a program's name has no `=` in it. Ending the program's
   * scope ends this computer's side alone. The program inside may go on until the guest's own scope closes, and so may
   * one a read gave up on.
   *
   * The exit code is the raw one. Without the rules it is 97, nothing is on standard output, and error output starts with
   * "kalfa: the rules are gone, so no program was started". A program can end and speak the same way. Where that
   * matters, use `read`, which tells the two apart.
   */
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  /** What a program printed, once it ended with exit code 0. More bytes or more time than the limit is a refusal. */
  readonly read: (
    args: Arr.NonEmptyReadonlyArray<string>,
    limit: { readonly bytes: number; readonly time: Duration.Duration },
    stdin?: Stream.Stream<Uint8Array>,
  ) => Effect.Effect<Uint8Array, Refused>;
}

/** The one job of one start. Nothing here starts, stops or changes the container. */
export interface Kept {
  /**
   * Starts the job, and ends once it runs. The job goes on whatever becomes of this process. One start takes one job:
   * any other `run` of it is refused, also after the job ended. **A refusal does not say that no job started.** The tool
   * may have been too slow to tell, so `look` before anything else.
   */
  readonly run: (job: Job) => Effect.Effect<void, Refused>;
  /** A tool that gave no clear answer is a refusal, never `Gone`: ask again. */
  readonly look: Effect.Effect<JobState, Refused>;
  /**
   * Asks every program of the agent's user to end, and after the `stopWait` setting kills them. `look` then says how the
   * job ended. Without a running job of this start it does nothing.
   */
  readonly stop: Effect.Effect<void, Refused>;
}

/**
 * The containers on this computer. In one process, `make`, `open`, `keep`, `stop` and `remove` of one name wait for each other,
 * and an open guest holds its name until its scope closes.
 */
export interface Containers {
  /** The containers that have all of these labels. */
  readonly find: (labels: Spec["labels"]) => Effect.Effect<ReadonlyArray<Found>, Refused>;
  /** Makes the network, the volume and the container that are missing, and starts nothing. */
  readonly make: (spec: Spec) => Effect.Effect<void, Refused>;
  /**
   * Restarts the container, sets the rules and tests them. It makes a missing network or container again, also one that
   * was made from another image, and never a volume: without the volume it refuses with `lost`. When the scope closes the
   * container stops.
   */
  readonly open: (spec: Spec) => Effect.Effect<Guest, Refused, Scope.Scope>;
  /**
   * Opens the container as `open` does, lets `ready` fill it, and leaves it running, with every program `ready` left
   * there. If `ready` fails or is interrupted the container stops. It restarts one that runs, so an earlier start's job
   * is gone.
   */
  readonly keep: <A, E, R>(
    spec: Spec,
    ready: (guest: Guest) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<{ readonly start: Start; readonly value: A }, Refused | E, R>;
  /** The job of a start that `keep` gave, in this process or in one before it. */
  readonly kept: (spec: Spec, start: Start) => Kept;
  /**
   * Stops the container that has the spec's name, whatever it was made from, and sees that it stopped. It makes, starts and
   * removes nothing, so without a container it does nothing.
   */
  readonly stop: (spec: Spec) => Effect.Effect<void, Refused>;
  /**
   * Removes the container, then the volume with its files, then the network. It can run again after a crash. `unsure` when
   * there was nothing to remove and the spec's image is not there either: the service may run over another data folder, and
   * the files may still be in the right one.
   */
  readonly remove: (spec: Spec) => Effect.Effect<"gone" | "unsure", Refused>;
}
