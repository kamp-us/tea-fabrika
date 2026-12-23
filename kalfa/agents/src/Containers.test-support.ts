/**
 * Test code only: a computer's containers in memory, with the promises of `@kalfa/container`. An open begins with a stop, a
 * volume is made by `make` alone, and an open guest holds its name. It proves nothing about a real container.
 */
import { type Containers, type Guest, Refused, Spec } from "@kalfa/container";
import { Effect, Semaphore, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";

export type Moment = `${"before" | "after"} ${"make" | "open" | "remove"}` | "before stop";
export interface Call {
  /** `stop` is a container that ended, and `look` an ask to stop one, whether it was there or not. */
  readonly what: "make" | "open" | "look" | "stop" | "read" | "remove";
  readonly name: string;
  readonly args: ReadonlyArray<string>;
}

/** A name for an image that is on no computer. */
export const image = "kalfa-test:1@sha256:" + "a".repeat(64);
/** The same, built anew. */
export const newer = "kalfa-test:2@sha256:" + "b".repeat(64);
const failed = (detail: string) => new Refused({ reason: "failed", detail });

export const computer = () => {
  const volumes = new Map<string, Map<string, string>>();
  /** What each container was made from, and the guest it runs. */
  const boxes = new Map<string, { readonly spec: Spec; runs: object | undefined }>();
  const spawners = new WeakMap<object, string>();
  const calls: Call[] = [];
  /** Volumes made so far, by name. A second one for a name is a home that was replaced. */
  const made: string[] = [];
  /** The one image in the data folder of all this. */
  let approved = image;
  /** The container service runs over another data folder, with nothing in it. */
  let elsewhere = false;
  const there = (spec: Spec) => !elsewhere && spec.image === approved;
  const absent = () => new Refused({ reason: "image", detail: "no such image" });
  /** What has the name of a spec, and is somebody else's. */
  const foreign = ({ name, labels }: Spec) => {
    const found = boxes.get(name)?.spec.labels;
    return found && Object.entries(labels).some(([key, text]) => found[key] !== text)
      ? Effect.fail(new Refused({ reason: "foreign", detail: "a container without our labels" }))
      : Effect.void;
  };
  const note = (what: Call["what"], name: string, args: Call["args"] = []) =>
    void calls.push({ what, name, args });

  /**
   * The package in one process. `at` runs around each call: a law refuses there, waits there or ends the process there.
   * Once `gone` answers yes the process is dead, and nothing it held gets a last word.
   */
  const process = (
    at: (moment: Moment, name: string) => Effect.Effect<void, Refused> = () => Effect.void,
    gone: () => boolean = () => false,
  ): Containers => {
    const locks = new Map<string, Semaphore.Semaphore>();
    const lock = (name: string) => {
      const held = locks.get(name) ?? Semaphore.makeUnsafe(1);
      locks.set(name, held);
      return held;
    };
    const guest = (name: string, token: object): Guest => {
      const runs = () => !gone() && boxes.get(name)?.runs === token;
      const spawner = ChildProcessSpawner.make(() => Effect.die("no program runs here"));
      spawners.set(spawner, name);
      return {
        spawner,
        read: (args, _limit, stdin) =>
          Effect.gen(function* () {
            note("read", name, args);
            const files = volumes.get(name);
            if (!runs() || !files) return yield* failed("not running");
            const [program, path = ""] = args;
            const input = stdin
              ? new TextDecoder().decode(yield* Stream.mkUint8Array(stdin))
              : undefined;
            // Its stop ends every program that runs in it.
            yield* Effect.yieldNow;
            if (!runs()) return yield* failed("stopped");
            const say = (text: string) => new TextEncoder().encode(text);
            if (program === "put") files.set(path, input ?? "");
            else if (program === "names") return say([...files.keys()].join("\n"));
            else if (program === "get") {
              const text = files.get(path);
              return text === undefined ? yield* failed("no such file") : say(text);
            }
            return say("");
          }),
      } as Guest;
    };
    return {
      find: (labels) =>
        Effect.sync(() =>
          [...boxes].flatMap(([name, { spec }]) =>
            Object.entries(labels).every(([key, text]) => spec.labels[key] === text)
              ? [{ name, labels: spec.labels }]
              : [],
          ),
        ),
      make: Effect.fnUntraced(function* (spec) {
        const { name } = spec;
        note("make", name);
        yield* Effect.gen(function* () {
          yield* at("before make", name);
          yield* foreign(spec);
          if (!there(spec)) return yield* absent();
          if (!volumes.has(name)) {
            if (boxes.has(name))
              return yield* new Refused({ reason: "lost", detail: "no volume has this name" });
            made.push(name);
            volumes.set(name, new Map());
          }
          boxes.set(name, { spec, runs: boxes.get(name)?.runs });
          return yield* at("after make", name);
        }).pipe(Semaphore.withPermit(lock(name)));
      }),
      open: Effect.fnUntraced(function* (spec) {
        const { name } = spec;
        yield* Semaphore.takeScoped(lock(name), 1);
        note("open", name);
        yield* at("before open", name);
        yield* foreign(spec);
        if (!there(spec)) return yield* absent();
        if (!volumes.has(name))
          return yield* new Refused({ reason: "lost", detail: "no volume has this name" });
        const token = {};
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            const box = boxes.get(name);
            if (gone() || !box) return;
            note("stop", name);
            box.runs = undefined;
          }),
        );
        boxes.set(name, { spec, runs: token });
        yield* at("after open", name);
        return guest(name, token);
      }),
      stop: Effect.fnUntraced(function* (spec) {
        const { name } = spec;
        note("look", name);
        yield* Effect.gen(function* () {
          yield* at("before stop", name);
          yield* foreign(spec);
          const box = boxes.get(name);
          if (!box?.runs) return;
          note("stop", name);
          box.runs = undefined;
        }).pipe(Semaphore.withPermit(lock(name)));
      }),
      /**
       * As the real one: the container goes first, then the volume, and what is gone already is no failure. With neither there
       * and no image, it cannot say that they are gone.
       */
      remove: Effect.fnUntraced(function* (spec) {
        const { name } = spec;
        note("remove", name);
        return yield* Effect.gen(function* () {
          yield* at("before remove", name);
          yield* foreign(spec);
          const found = !elsewhere && (boxes.has(name) || volumes.has(name));
          if (found) {
            boxes.delete(name);
            yield* Effect.yieldNow;
            if (gone()) return yield* Effect.never;
            volumes.delete(name);
          }
          yield* at("after remove", name);
          return found || there(spec) ? ("gone" as const) : ("unsure" as const);
        }).pipe(Semaphore.withPermit(lock(name)));
      }),
      keep: () => Effect.die("nobody keeps a container"),
      kept: () => {
        throw new Error("nobody keeps a container");
      },
    };
  };
  return {
    calls,
    made,
    process,
    /** Whose guest a spawner is of. */
    nameOf: (spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]) => spawners.get(spawner),
    names: () => [...boxes.keys()],
    specOf: (name: string) => boxes.get(name)?.spec,
    running: (name: string) => boxes.get(name)?.runs !== undefined,
    files: (name: string) => volumes.get(name),
    /** A person starts the service over another folder, or over the right one again. No container runs after that. */
    move: (away: boolean) => {
      for (const box of boxes.values()) box.runs = undefined;
      elsewhere = away;
    },
    /** A person builds the image anew and deletes the old one. */
    rebuild: (next: string) => {
      approved = next;
    },
    /** Someone else makes a container with this name, which runs, or a volume alone, and puts a file in it. */
    put: (name: string, labels: Spec["labels"], alone = false) => {
      if (!alone)
        boxes.set(name, {
          spec: { ...Spec.make({ name, labels: { any: "one" }, image }), labels },
          runs: {},
        });
      volumes.set(name, new Map([["theirs", name]]));
    },
    /** Someone else deletes a volume. */
    lose: (name: string) => volumes.delete(name),
    /** Someone else deletes the volume and its container. */
    clear: (name: string) => volumes.delete(name) && boxes.delete(name),
    count: (what: Call["what"], name?: string) =>
      calls.filter((call) => call.what === what && (name === undefined || call.name === name))
        .length,
  };
};
export type Computer = ReturnType<typeof computer>;
