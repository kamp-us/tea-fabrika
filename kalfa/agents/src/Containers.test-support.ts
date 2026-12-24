/**
 * Test code only: a computer's containers in memory, with the promises of `@kalfa/container`. An open begins with a stop, a
 * volume is made by `make` alone, and an open guest holds its name. It proves nothing about a real container.
 */
import { type Containers, type Guest, Refused, type Spec } from "@kalfa/container";
import { Effect, Semaphore, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";

export type Moment = `${"before" | "after"} ${"make" | "open" | "stop" | "remove"}`;
export interface Call {
  readonly what: "make" | "open" | "stop" | "read" | "remove";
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
  /** What a law's own container answers to the look at the image's files, and what it starts. */
  const inside: {
    look: (limit: Parameters<Guest["read"]>[1]) => Effect.Effect<string, Refused>;
    spawn: (
      name: string,
    ) => Pick<ChildProcessSpawner.ChildProcessSpawner["Service"], "spawn">["spawn"];
  } = {
    look: () => Effect.die("nobody looks at the files of an image"),
    spawn: () => () => Effect.die("no program runs here"),
  };
  const there = (spec: Spec) => !elsewhere && spec.image === approved;
  const absent = () => new Refused({ reason: "image", detail: "no such image" });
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
      const spawner = ChildProcessSpawner.make((command) => inside.spawn(name)(command));
      spawners.set(spawner, name);
      return {
        spawner,
        read: (args, limit, stdin) =>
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
            if (args.some((arg) => arg.includes("sha256sum")))
              return say(yield* inside.look(limit));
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
      find: () => Effect.die("nobody lists containers"),
      make: Effect.fnUntraced(function* (spec) {
        const { name } = spec;
        note("make", name);
        yield* Effect.gen(function* () {
          yield* at("before make", name);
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
      /** It stops what the last process left there too. A container that is not there is none to stop. */
      stop: Effect.fnUntraced(function* ({ name }) {
        yield* Effect.gen(function* () {
          const box = boxes.get(name);
          if (!box || elsewhere) return;
          note("stop", name);
          yield* at("before stop", name);
          if (gone()) return yield* Effect.never;
          box.runs = undefined;
          yield* at("after stop", name);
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
    inside,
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
