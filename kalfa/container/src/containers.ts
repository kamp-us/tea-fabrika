import { Duration, Effect, Exit, Schedule, Schema, Scope, Semaphore } from "effect";
import { ChildProcessSpawner } from "effect/process";

import * as Answers from "./internal/answers.ts";
import type { Computer } from "./internal/computer.ts";
import { asAgent, asRoot, guest, prove, unfiltered } from "./internal/guest.ts";
import { kept, TEMPORARY } from "./internal/keeper.ts";
import { service } from "./internal/service.ts";
import { runner } from "./internal/tool.ts";
import {
  type Containers,
  type Found,
  HOME,
  Job,
  Refused,
  type Settings,
  SETUP,
  Spec,
  Start,
} from "./values.ts";

/** The three things that have one name, with the command that lists them all. */
const LISTS = {
  container: ["list", "--all"],
  volume: ["volume", "list"],
  network: ["network", "list"],
};
type Kind = keyof typeof LISTS;

/**
 * One lock for each name, for every caller in this process. A name stays here for good: a few bytes for each container
 * this process ever used.
 */
const locks = new Map<string, Semaphore.Semaphore>();
const lock = (name: string) => {
  const held = locks.get(name) ?? Semaphore.makeUnsafe(1);
  locks.set(name, held);
  return held;
};

/** Everything a container is created with but its labels. It names no path of this computer. */
const setup = ({ name, cpus, memory, tmp }: Spec) => [
  "--init",
  "--read-only",
  // Never `/run`: `setpriv` and `chown` ask a socket there who user 1000 is, and whoever may write there could answer.
  "--tmpfs",
  `/tmp:size=${tmp}`,
  "--cap-drop",
  "ALL",
  ...["NET_ADMIN", "SETUID", "SETGID", "SETPCAP", "CHOWN"].flatMap((cap) => ["--cap-add", cap]),
  "--cpus",
  String(cpus),
  "--memory",
  memory,
  "--volume",
  `${name}:${HOME}`,
  "--network",
  name,
];

const has = (one: Found, labels: Spec["labels"]) =>
  Object.entries(labels).every(([key, text]) => one.labels[key] === text);

const defaults: Settings = {
  tool: "container",
  time: Duration.seconds(30),
  bytes: 4 * 1024 * 1024,
  stopWait: Duration.seconds(5),
};

/** `make`, with the computer the start test listens on given by the caller. */
export const makeWith = (
  computer: Computer,
  settings: Partial<Settings> = {},
): Effect.Effect<Containers, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const { tool, time, bytes, stopWait, data } = { ...defaults, ...settings };
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const run = runner(spawner, tool, { time, bytes });
    const ps = runner(spawner, "/bin/ps", { time, bytes });
    const asking = service({ run, ps, time, data, computer });
    const no = (reason: Refused["reason"], detail: string) => new Refused({ reason, detail });

    const ran = Effect.fnUntraced(function* (
      args: ReadonlyArray<string>,
      failed: (detail: string) => Effect.Effect<never, Refused> = (detail) => no("failed", detail),
    ) {
      const { code, stdout, stderr } = yield* run(args);
      if (code !== 0) return yield* failed(`${args[0]} ended with ${code}: ${stderr}`);
      return stdout;
    });

    /** Every call begins with a list, so a service that is down is brought up here and nowhere else. */
    const list = Effect.fnUntraced(function* (kind: Kind) {
      const { code, stdout, stderr } = yield* asking(run([...LISTS[kind], "--format", "json"]));
      if (code !== 0) return yield* no("failed", `${kind} list ended with ${code}: ${stderr}`);
      return yield* Answers.things(stdout);
    });

    /** What has this name, if anything does. What is not ours is refused before anything touches it. */
    const look = Effect.fnUntraced(function* (kind: Kind, { name, labels }: Spec) {
      const found = (yield* list(kind)).find((one) => one.name === name);
      if (found && !has(found, labels)) return yield* no("foreign", `a ${kind} without our labels`);
      return found;
    });

    /**
     * The image's local name, once the tool says that this very image is here. Another data folder of the service does not
     * have it. So this also tells a container that is gone from one that was never in the folder we look at.
     */
    const approved = Effect.fnUntraced(function* (image: string) {
      // The tool takes no digest, and asks a registry for a name it does not have. So look first, then use the name.
      const [local = "", digest] = image.split("@");
      const { code, stdout } = yield* run(["image", "inspect", local]);
      if (code !== 0 || (yield* Answers.digest(stdout)) !== digest)
        return yield* no("image", image);
      return local;
    });

    /**
     * Makes what is missing, or a new container for an old one. A container keeps the network it was made on for life, so
     * the old one goes before anything new is made. A crash after any step then leaves what the next call goes on from.
     */
    const prepare = Effect.fnUntraced(function* (
      spec: Spec,
      { newVolume = false, newContainer = false }: { newVolume?: boolean; newContainer?: boolean },
    ) {
      const { name, image, size } = spec;
      const container = yield* look("container", spec);
      const files = yield* look("volume", spec);
      const network = yield* look("network", spec);
      const labels = Object.entries(spec.labels).flatMap(([key, text]) => [
        "--label",
        `${key}=${text}`,
      ]);
      if (!files && (container || !newVolume)) {
        // Over another data folder nothing is lost, and the person is not told to give it up.
        yield* approved(image);
        return yield* no("lost", "no volume has this name");
      }
      // The tool cuts a container's label at every `=`, and `/tmp` has one in its size.
      const made = [...setup(spec), image].join(" ").replaceAll("=", ":");
      if (!newContainer && network && container?.labels[SETUP] === made) return;
      const local = yield* approved(image);
      // The root is read-only and the other folders are in memory, so a new container on the same volume loses nothing.
      if (container) yield* ran(["delete", "--force", name]);
      if (!network) yield* ran(["network", "create", ...labels, name]);
      if (!files) yield* ran(["volume", "create", ...labels, "-s", size, name]);
      yield* ran([
        "create",
        "--name",
        name,
        ...labels,
        "--label",
        `${SETUP}=${made}`,
        ...setup(spec),
        local,
        "/usr/bin/sleep",
        "infinity",
      ]);
      // `--volume` makes a missing volume without a word. One made that way has no label of ours.
      if (!(yield* look("volume", spec))) return yield* no("lost", "no volume has this name");
    });

    const inspect = (name: string) =>
      ran(["inspect", name]).pipe(Effect.flatMap(Answers.container));

    const stopped = Effect.fnUntraced(function* (name: string) {
      const one = yield* inspect(name);
      return one.state === "stopped" ? one : yield* no("failed", "did not stop");
    });
    /** Whether a stopped container was made from the approved image. The name can move between our look and `create`. */
    const right = ({ name, image }: Spec) =>
      Effect.map(stopped(name), (made) => image.endsWith(`@${made.image}`));
    const renew = Effect.fnUntraced(function* (spec: Spec) {
      yield* prepare(spec, { newContainer: true });
      if (!(yield* right(spec))) return yield* no("image", "the container got another image");
    });

    /** From a container in any state to a tested one. Nothing an earlier start did or proved counts. */
    const start = Effect.fnUntraced(function* (spec: Spec) {
      const { name } = spec;
      // A stopped container stops again without an error.
      yield* ran(["stop", name]);
      // Before the start, since the first program of the image runs with it.
      const fits = yield* right(spec);
      if (!fits) yield* renew(spec);
      // One that cannot start, as on a network that is gone, is made again. One start does that once.
      if ((yield* run(["start", name])).code !== 0) {
        if (!fits) return yield* no("failed", "a container that was just made did not start");
        yield* renew(spec);
        yield* ran(["start", name]);
      }
      const { state, mounts, networks } = yield* inspect(name);
      const [network, ...more] = networks;
      if (state !== "running") return yield* no("failed", "did not start");
      if (
        !network ||
        more.length > 0 ||
        network.network !== name ||
        mounts.filter((mount) => mount.volume !== undefined).length !== 1 ||
        !mounts.every(
          ({ volume, tmpfs, destination }) => tmpfs || (volume === name && destination === HOME),
        )
      )
        return yield* no("mounted", "what the container was created with");
      // The first program may come before the container is ready for one. All its tries share one limit of time.
      yield* ran(asRoot(name, ["/usr/bin/chown", "--no-dereference", "1000:1000", HOME])).pipe(
        Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 20 }),
        Effect.timeoutOrElse({
          duration: time,
          orElse: () => no("failed", "the container's first program took too long"),
        }),
      );
      // A program may have closed its home, and that stays on the volume. Only the owner may open it, which root is not.
      // The mode of the folder itself does not matter for that: only the way to it has to be open, and that is `/`.
      // This is the first program of the agent's user, so the first one that an image without the filter stops.
      yield* ran(asRoot(name, asAgent(spec, "/", ["/usr/bin/chmod", "u+rwx", HOME])), (detail) =>
        Effect.flatMap(unfiltered(name, run), (rebuild) =>
          rebuild ? new Refused({ reason: "failed", detail, rebuild }) : no("failed", detail),
        ),
      );
      return yield* prove(spec, network.ipv4Gateway, run, computer);
    });

    const checked = (spec: Spec) =>
      Schema.is(Spec)(spec)
        ? Effect.succeed(spec)
        : no("failed", "the spec does not fit its schema");

    return {
      find: (labels) =>
        list("container").pipe(
          Effect.map((all) => all.filter((one) => has(one, labels))),
          Effect.withSpan("container.find"),
        ),
      make: Effect.fn("container.make")(function* (input) {
        const spec = yield* checked(input);
        yield* prepare(spec, { newVolume: true }).pipe(Semaphore.withPermit(lock(spec.name)));
      }),
      open: Effect.fn("container.open")(function* (input) {
        const spec = yield* checked(input);
        // Its own scope, so a refused open stops the container and gives the name back at once.
        const scope = yield* Scope.fork(yield* Effect.scope);
        return yield* Effect.gen(function* () {
          yield* Semaphore.takeScoped(lock(spec.name), 1);
          yield* prepare(spec, {});
          // Ending `exec` leaves its program running inside, so only a stop ends them all.
          yield* Effect.addFinalizer(() =>
            ran(["stop", spec.name]).pipe(Effect.ignore({ log: "Warn" })),
          );
          const table = yield* start(spec);
          return guest(spec, table, tool, spawner, run, () => scope.state._tag === "Closed");
        }).pipe(
          Scope.provide(scope),
          Effect.onExit((exit) => (Exit.isFailure(exit) ? Scope.close(scope, exit) : Effect.void)),
        );
      }),
      keep: (input, ready) =>
        Effect.gen(function* () {
          const spec = yield* checked(input);
          return yield* Effect.gen(function* () {
            yield* prepare(spec, {});
            let closed = false;
            return yield* Effect.gen(function* () {
              const name = Start.make(yield* start(spec));
              const inside = guest(spec, name, tool, spawner, run, () => closed);
              const value = yield* ready(inside);
              // After `ready`, which may have put anything on the volume.
              yield* inside.read(["/usr/bin/mkdir", "-p", TEMPORARY], { bytes, time });
              return { start: name, value };
            }).pipe(
              Effect.ensuring(Effect.sync(() => (closed = true))),
              Effect.onExit((exit) =>
                Exit.isFailure(exit)
                  ? ran(["stop", spec.name]).pipe(Effect.ignore({ log: "Warn" }))
                  : Effect.void,
              ),
            );
          }).pipe(Semaphore.withPermit(lock(spec.name)));
        }).pipe(Effect.withSpan("container.keep")),
      kept: (spec, start) => {
        const job = kept(
          { spec, start, run, time, stopWait },
          look("container", spec).pipe(
            Effect.tap((found) => (found ? Effect.void : approved(spec.image))),
          ),
          Effect.map(inspect(spec.name), ({ state }) => state),
        );
        const right = Effect.andThen(
          checked(spec),
          Schema.is(Start)(start) ? Effect.void : no("failed", "no keep gave this start"),
        );
        return {
          run: (input) =>
            Schema.is(Job)(input)
              ? Effect.andThen(right, job.run(input))
              : no("failed", "the job does not fit its schema"),
          look: Effect.andThen(right, job.look),
          stop: Effect.andThen(right, job.stop),
        };
      },
      stop: Effect.fn("container.stop")(function* (input) {
        const spec = yield* checked(input);
        const { name } = spec;
        yield* Effect.gen(function* () {
          if (!(yield* look("container", spec))) return;
          yield* ran(["stop", name]);
          yield* stopped(name);
        }).pipe(Semaphore.withPermit(lock(name)));
      }),
      remove: Effect.fn("container.remove")(function* (input) {
        const spec = yield* checked(input);
        const { name } = spec;
        return yield* Effect.gen(function* () {
          const container = yield* look("container", spec);
          const volume = yield* look("volume", spec);
          const network = yield* look("network", spec);
          // Any trouble with the image is an answer here and no refusal, so that whoever only wants it gone can go on.
          if (!container && !volume && !network)
            return yield* approved(spec.image).pipe(
              Effect.as("gone" as const),
              Effect.orElseSucceed(() => "unsure" as const),
            );
          if (container) yield* ran(["delete", "--force", name]);
          if (volume) yield* ran(["volume", "delete", name]);
          if (network) yield* ran(["network", "delete", name]);
          return "gone" as const;
        }).pipe(Semaphore.withPermit(lock(name)));
      }),
    };
  });
