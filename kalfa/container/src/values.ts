import { type Array as Arr, type Duration, Effect, Schema, type Scope, type Stream } from "effect";
import type { ChildProcessSpawner } from "effect/process";

/** The label this package adds to a container, with what the container was created with. */
export const SETUP = "kalfa.container.setup";

/** Where a guest finds its volume. It is its home, and the one folder it keeps. */
export const HOME = "/session";

const pattern = (regex: RegExp) => Schema.String.check(Schema.isPattern(regex));

/** A key that a network's label may have, up to 63 characters, but none of the tool's own marks. */
const KEY =
  /^(?=.{1,63}$)(?!com\.apple\.container\.)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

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
});
export type Spec = typeof Spec.Type;

/** How the container tool is run. */
export interface Settings {
  readonly tool: string;
  /** The longest one command of the tool may take, and the longest wait for a started container's first program. */
  readonly time: Duration.Duration;
  /** The most bytes one answer of the tool may hold. */
  readonly bytes: number;
}

const MESSAGES = {
  missing: "The container tool did not start. Check that it is installed.",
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
 * A running container whose rules passed the start test. Only `open` gives one, and it is good until the scope of
 * that `open` closes.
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

/**
 * The containers on this computer. In one process, `make`, `open` and `remove` of one name wait for each other, and an
 * open guest holds its name until its scope closes.
 */
export interface Containers {
  /** The containers that have all of these labels. */
  readonly find: (labels: Spec["labels"]) => Effect.Effect<ReadonlyArray<Found>, Refused>;
  /** Makes the network, the volume and the container that are missing, and starts nothing. */
  readonly make: (spec: Spec) => Effect.Effect<void, Refused>;
  /**
   * Restarts the container, sets the rules and tests them. It makes a missing network or container again, and never a
   * volume: without the volume it refuses with `lost`. When the scope closes the container stops.
   */
  readonly open: (spec: Spec) => Effect.Effect<Guest, Refused, Scope.Scope>;
  /** Removes the container, then the volume with its files, then the network. It can run again after a crash. */
  readonly remove: (spec: Spec) => Effect.Effect<void, Refused>;
}
