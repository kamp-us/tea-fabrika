/**
 * Test code only: a computer's containers in memory, with the promises of `@kalfa/container`. An open begins with a stop, a
 * volume is made by `make` alone, and an open guest holds its name. It proves nothing about a real container.
 */
import { type Containers, type Guest, Refused, type Spec } from "@kalfa/container";
import { type Duration, Effect, PlatformError, Semaphore, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export type Moment = `${"before" | "after"} ${"make" | "open" | "remove"}`;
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

type Answer =
  | { readonly code: number; readonly out?: string; readonly err?: string }
  | "hang"
  /** It hangs, and it ignores the first signal too: only a kill ends it. */
  | "holds"
  | "cannot start";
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
  /** The `container` command itself, for whoever asks it past the package. Nothing here starts a service that is down. */
  const cli = {
    up: true,
    /** Every command it was given, whatever became of it. */
    commands: [] as string[][],
    /** Answers in its place. */
    fault: undefined as ((args: readonly string[]) => Answer | undefined) | undefined,
    /** What the container of this name says it is labeled with, where that is not what it was made with. */
    labels: undefined as Spec["labels"] | undefined,
    /** How long every command takes to end. */
    slow: undefined as Duration.Input | undefined,
  };
  const answer = (args: readonly string[]): Answer => {
    const [first, name = ""] = args;
    if (!cli.up) return { code: 1, err: 'interrupted: "XPC connection error: Connection invalid"' };
    if (first === "stop" && args.length === 2) {
      const box = boxes.get(name);
      if (!box) return { code: 1 };
      note("stop", name);
      box.runs = undefined;
      return { code: 0 };
    }
    if (args.join(" ") !== "list --all --format json")
      throw new Error("unexpected: " + args.join(" "));
    const all = [...boxes].map(([id, { spec, runs }]) => ({
      id,
      configuration: { labels: cli.labels ?? spec.labels, cpus: 1 },
      status: { state: runs ? "running" : "stopped", networks: [] },
    }));
    return { code: 0, out: JSON.stringify(all) };
  };
  const tool = ChildProcessSpawner.make(
    Effect.fnUntraced(function* (command) {
      if (!ChildProcess.isStandardCommand(command) || command.command !== "container")
        return yield* Effect.die("unexpected spawn");
      const args = command.args.map(String);
      cli.commands.push(args);
      const reply = cli.fault?.(args) ?? answer(args);
      if (reply === "cannot start")
        return yield* PlatformError.badArgument({ module: "Tool", method: "spawn" });
      const hangs = reply === "hang" || reply === "holds";
      // As the platform's spawner ends a command: it asks, and kills after `forceKillAfter`. Without one it waits for good.
      if (reply === "holds") {
        const { forceKillAfter } = command.options;
        yield* Effect.addFinalizer(() =>
          forceKillAfter === undefined ? Effect.never : Effect.sleep(forceKillAfter),
        );
      }
      const code = ChildProcessSpawner.ExitCode(hangs ? 0 : reply.code);
      const late = cli.slow === undefined ? Effect.void : Effect.sleep(cli.slow);
      const text = (of: string | undefined) =>
        hangs ? Stream.never : Stream.make(new TextEncoder().encode(of ?? ""));
      const stdout = text(hangs ? undefined : reply.out);
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: hangs ? Effect.never : Effect.as(late, code),
        exitStatus: hangs ? Effect.never : Effect.as(late, { _tag: "Exited", code }),
        isRunning: Effect.succeed(hangs),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout,
        stderr: text(hangs ? undefined : reply.err),
        all: stdout,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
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
    cli,
    tool,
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
    /** Someone else deletes a container, and its volume stays. */
    drop: (name: string) => boxes.delete(name),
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
