/**
 * What the laws of a failed set's folder clean-up share (ticket 2014, kalfa/config, new work): the draw, the three classes
 * the plan names, the CU1 runner, the race of two writers and the checks both laws and the real-disk law hold them to.
 *
 * When `SettingGroup.set` makes the `.<app>/` folder and then fails, it takes the folder away again, and a file another
 * writer has put in it since must stay. The classes, each built in every run:
 * - where writer A fails, after it made the folder: its lock's create is refused (`create`), its lock's write is refused
 *   (`write`), or its rename is refused (`rename`);
 * - what is in A's folder at its clean-up (CU1): a lock (`lock`), a finished file (`file`), a file of another name
 *   (`other`), an empty folder (`folder`), or nothing (`none`); or the folder is gone already (`gone`), or the disk leaves
 *   it with an answer that means left (`kept`: not empty, either POSIX code, or not there), or refuses the removal
 *   (`refused`);
 * - where writer B is at A's clean-up (CU2 and CU3): it holds its lock (`inside`), it has finished (`finished`), or it starts
 *   only after A has ended (`after`).
 *
 * Both places a set makes a folder are in every run: the repo's `.<app>/` and `$HOME/.<app>/`. Each law keeps the ids it
 * reached (slice 2's `Reach`) and fails when one is missing.
 *
 * The disk is a `Platform`. A set removes its folder with `FileSystem.remove` and no `recursive`, which takes away only an
 * empty folder (one `rmdir` on Node). The same runner and the same race run on the stand-in (`MemoryFiles.writable`) and on a real folder, each wrapped by `MemoryFiles.hooked`, so a
 * hook can act between two calls. Nothing sleeps and nothing reads a clock: three `Deferred`s force the order.
 */
import { expect } from "@effect/vitest";
import {
  ConfigProvider,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Logger,
  References,
  Schema,
  Tracer,
} from "effect";
import * as PlatformError from "effect/PlatformError";

import { Setting, SettingGroup } from "./index.ts";
import * as MemoryFiles from "./MemoryFiles.test-support.ts";
import {
  type Answer,
  answer,
  createRefused,
  DiskDraw,
  names,
  renameRefused,
  writeRefused,
} from "./SettingGroup.disk.test-support.ts";
import { doSet, mustText } from "./SettingGroup.edit.test-support.ts";

// ---------------------------------------------------------------------------------------------
// The draw: the disk laws' draw, and what arrives in A's folder.
// ---------------------------------------------------------------------------------------------

const Word = Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u));

/** Text that a file can hold: no lone surrogate, no DEL. */
const Held = Schema.String.check(
  Schema.isPattern(/^[^\uD800-\uDFFF\u007f]*$/u),
  Schema.isMaxLength(12),
);

export const CleanupDraw = Schema.Struct({
  ...DiskDraw.fields,
  cleanup: Schema.Struct({
    /** The name of the file of another name, and of the empty folder, that arrive. */
    other: Word,
    folder: Word,
    /** What an arriving file holds. */
    text: Held,
    /** What the disk answers to a removal that leaves the folder: not empty (POSIX allows either code), or not there. */
    left: Schema.Literals(["DirectoryNotEmpty", "AlreadyExists", "NotFound"]),
  }),
});

export type CleanupDraw = typeof CleanupDraw.Type;

// ---------------------------------------------------------------------------------------------
// The classes.
// ---------------------------------------------------------------------------------------------

/** Where writer A fails: its lock's create, its lock's write, or its rename is refused. */
export type Fault = "create" | "write" | "rename";

/**
 * What is in A's folder at its clean-up; or `gone`: another writer took the empty folder away just before; or `kept`:
 * nothing arrives and the disk answers the removal as one that leaves the folder; or `refused`: nothing arrives, and the
 * disk refuses the removal itself.
 */
export type Arrival = "lock" | "file" | "other" | "folder" | "none" | "gone" | "kept" | "refused";

/** Where writer B is at A's clean-up: holding its lock, finished, or not yet started. */
export type Turn = "inside" | "finished" | "after";

export const FAULTS: ReadonlyArray<Fault> = ["create", "write", "rename"];

export const ARRIVALS: ReadonlyArray<Arrival> = [
  "lock",
  "file",
  "other",
  "folder",
  "none",
  "gone",
  "kept",
  "refused",
];

export const TURNS: ReadonlyArray<Turn> = ["inside", "finished", "after"];

/** The two places a set makes a folder: the repo's `.<app>/` and `$HOME/.<app>/`. */
type Site = "repo" | "home";

export const SITES: ReadonlyArray<Site> = ["repo", "home"];

// ---------------------------------------------------------------------------------------------
// The scene: one set, in one place, on a disk under `root`.
// ---------------------------------------------------------------------------------------------

/**
 * The set A makes (and B, of another value), where its file is, and everything a case needs from the draw. `root` is the
 * disk's own name for its folder: a real temp folder's, or none for the stand-in, so every path below it reads the same on both.
 */
export const sceneFor = (draw: CleanupDraw, site: Site, root: string, relativeRepo = false) => {
  const port = Setting.make(`${draw.w}.port`, Schema.Int).pipe(
    Setting.withDefault(1),
    Setting.withDescription("A generated port."),
  );

  const settings: ReadonlyArray<Setting.Any> = [port];
  const repo = relativeRepo ? "work" : `${root}/work`;
  const home = `${root}/home`;
  const dir = `${site === "repo" ? repo : home}/.${draw.app}`;
  const path = `${dir}/${draw.app}.toml`;
  const lock = `${path}.lock`;

  return {
    site,
    root,
    repo,
    env: { HOME: home },
    group: SettingGroup.make(draw.app, ...settings),
    setting: port,
    file: site === "repo" ? ("repo" as const) : ("user" as const),
    /** The file as a person reads it. */
    name: site === "repo" ? `.${draw.app}/${draw.app}.toml` : `~/.${draw.app}/${draw.app}.toml`,
    dir,
    path,
    lock,
    /** What A sets, and what B sets: another value, so the file shows whose text it holds. */
    values: { a: draw.values.port, b: draw.values.port + 1 },
    /** The text of a file or a lock that arrives. */
    text: draw.cleanup.text,
    other: `${dir}/${draw.cleanup.other}.txt`,
    folder: `${dir}/${draw.cleanup.folder}`,
    /** What the disk answers to a removal it refuses: a drawn refusal. */
    refused: PlatformError.systemError({
      // oxlint-disable-next-line fabrika/no-hand-tag -- edge: Effect PlatformError requires its own system error tag
      _tag: draw.disk.read,
      module: "FileSystem",
      method: "remove",
      pathOrDescriptor: dir,
    }),
    /** What the disk answers to a removal that leaves the folder in place: a drawn answer that means left. */
    kept: PlatformError.systemError({
      // oxlint-disable-next-line fabrika/no-hand-tag -- edge: Effect PlatformError requires its own system error tag
      _tag: draw.cleanup.left,
      module: "FileSystem",
      method: "remove",
      pathOrDescriptor: dir,
    }),
    faults: {
      create: createRefused(lock, draw.disk.create),
      write: writeRefused(lock, draw.disk.write),
      rename: renameRefused(lock, draw.disk.rename),
    } satisfies Record<Fault, MemoryFiles.Fault>,
  };
};

type Scene = ReturnType<typeof sceneFor>;

/** The file an arrival leaves in A's folder, and its text: none for a folder or nothing. */
const arrivedFile = (
  scene: Scene,
  arrival: Arrival,
): { readonly path: string; readonly text: string } | undefined => {
  switch (arrival) {
    case "lock":
      return { path: scene.lock, text: scene.text };
    case "file":
      return { path: scene.path, text: scene.text };
    case "other":
      return { path: scene.other, text: scene.text };
    case "folder":
    case "none":
    case "gone":
    case "kept":
    case "refused":
      return undefined;
  }
};

/** Puts an arrival in A's folder, or takes the folder away, through the disk itself and never through a hook. `kept` and a refusal are the failure of the removal itself. */
const arrive = (
  fs: FileSystem.FileSystem,
  scene: Scene,
  arrival: Arrival,
): Effect.Effect<void, PlatformError.PlatformError> => {
  const file = arrivedFile(scene, arrival);

  if (file !== undefined) {
    return fs.writeFileString(file.path, file.text);
  }

  switch (arrival) {
    case "folder":
      return fs.makeDirectory(scene.folder);
    case "gone":
      return fs.remove(scene.dir);
    case "kept":
      return Effect.fail(scene.kept);
    case "refused":
      return Effect.fail(scene.refused);
    default:
      return Effect.void;
  }
};

// ---------------------------------------------------------------------------------------------
// What a disk holds, and what a call saw.
// ---------------------------------------------------------------------------------------------

/** The files and folders below `root`, by path with `root` taken off. */
interface State {
  readonly files: Readonly<Record<string, string>>;
  readonly folders: ReadonlyArray<string>;
}

/** Reads everything below `root` through the file system and nothing else. `root` is none for the stand-in. */
export const survey = Effect.fnUntraced(function* (fs: FileSystem.FileSystem, root: string) {
  const files: Record<string, string> = {};
  const folders: Array<string> = [];

  const walk: (folder: string) => Effect.Effect<void, PlatformError.PlatformError> =
    Effect.fnUntraced(function* (folder: string) {
      for (const entry of yield* fs.readDirectoryEntries(folder)) {
        const full = `${folder === "/" ? "" : folder}/${entry.name}`;

        if (entry.type === "File") {
          files[full.slice(root.length)] = yield* fs.readFileString(full);
        } else if (entry.type === "Directory") {
          folders.push(full.slice(root.length));
          yield* walk(full);
        }
      }
    });

  yield* walk(root === "" ? "/" : root);

  return { files, folders: folders.sort() } satisfies State;
});

/** The folders a case starts on: the repo and the home, made through the disk, so a real folder and the stand-in start alike. */
const prepare = Effect.fnUntraced(function* (fs: FileSystem.FileSystem, scene: Scene) {
  yield* fs.makeDirectory(scene.repo, { recursive: true });
  yield* fs.makeDirectory(scene.env.HOME, { recursive: true });
});

/** A step with `root` taken off its path. */
const below = (scene: Scene, step: MemoryFiles.Step): MemoryFiles.Step => ({
  ...step,
  path: step.path.slice(scene.root.length),
});

/** Whether a fault names this step. */
const planted = (fault: MemoryFiles.Fault, step: MemoryFiles.Step) =>
  fault.path === step.path &&
  (Array.isArray(fault.method)
    ? fault.method.some((m) => m === step.method)
    : fault.method === step.method) &&
  (fault.flag === undefined || fault.flag === step.flag);

/** A removal of A's folder: the call whose gap another writer's file falls into. */
const removal = (dir: string, step: MemoryFiles.Step) =>
  step.path === dir && step.method === "remove";

/** The parts of an answer a law compares across runs: the reason, the file, the line and the message, never the text of the stack that `printed` holds. */
export const shown = (found: Answer) =>
  found._tag === "failed"
    ? ["failed", found.reason, found.file, found.line, found.message]
    : ["done"];

// ---------------------------------------------------------------------------------------------
// One writer.
// ---------------------------------------------------------------------------------------------

type CleanupLog = Pick<ReturnType<(typeof Logger.formatStructured)["log"]>, "message" | "level">;

/** One `set` of `value` on a disk, with its answer and the message and level of every log event. */
export const setOn = (scene: Scene, view: ReturnType<typeof MemoryFiles.hooked>, value: number) => {
  const logs: Array<CleanupLog> = [];
  const spans: Array<Tracer.NativeSpan> = [];
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);

      spans.push(span);

      return span;
    },
  });

  const logger = Logger.map(Logger.formatStructured, ({ message, level }) => {
    logs.push({ message, level });
  });

  return SettingGroup.set(scene.group, scene.setting, value, scene.file, { repo: scene.repo }).pipe(
    Effect.exit,
    Effect.map((exit) => ({ answer: answer(exit), logs: [...logs], spans })),
    Effect.provide(
      view.layer.pipe(
        Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { ...scene.env } }))),
        Layer.provideMerge(Logger.layer([logger])),
      ),
    ),
    Effect.provideService(References.MinimumLogLevel, "All"),
    Effect.provideService(Tracer.Tracer, tracer),
  );
};

// ---------------------------------------------------------------------------------------------
// CU1: one writer fails, and a file arrives in its folder just before its clean-up.
// ---------------------------------------------------------------------------------------------

/** What one failed set left: its answer, its log events, every call in the order it started, and the disk before and after. */
interface Cleaned {
  readonly answer: Answer;
  readonly logs: ReadonlyArray<CleanupLog>;
  readonly order: ReadonlyArray<MemoryFiles.Step>;
  readonly before: State;
  readonly after: State;
}

/**
 * A set into a place with no folder, on `base`: the hook fails A's planted step, and just before A removes its folder it puts
 * `arrival` in it, once, through the base disk.
 */
export const cleanup = Effect.fnUntraced(function* (
  base: MemoryFiles.Platform,
  scene: Scene,
  fault: Fault,
  arrival: Arrival,
) {
  yield* prepare(base.fileSystem, scene);

  const before = yield* survey(base.fileSystem, scene.root);
  const order: Array<MemoryFiles.Step> = [];
  const refusal = scene.faults[fault];
  let arrived = false;

  const view = MemoryFiles.hooked(base, (step) =>
    Effect.suspend(() => {
      order.push(below(scene, step));

      if (planted(refusal, step)) {
        return Effect.fail(refusal.error);
      }

      if (removal(scene.dir, step) && !arrived) {
        arrived = true;

        return arrive(base.fileSystem, scene, arrival);
      }

      return Effect.void;
    }),
  );

  const ran = yield* setOn(scene, view, scene.values.a);
  const after = yield* survey(base.fileSystem, scene.root);

  return { answer: ran.answer, logs: ran.logs, order, before, after } satisfies Cleaned;
});

/** What a case leaves, by arrival. `none` is the answer of the same set with nothing arriving. */
export const holdsCleanup = (
  found: Cleaned,
  none: Answer,
  scene: Scene,
  arrival: Arrival,
  label: string,
) => {
  const dir = scene.dir.slice(scene.root.length);
  const file = arrivedFile(scene, arrival);

  // What is in the folder stays, and the folder with it. Nothing arrived, and the folder goes; another writer took it, and it
  // stays gone. A removal the disk answers as left or refuses leaves it.
  expect(found.after.files, `${label}: the files after`).toEqual(
    file === undefined ? found.before.files : { [file.path.slice(scene.root.length)]: file.text },
  );

  expect(found.after.folders, `${label}: the folders after`).toEqual(
    arrival === "none" || arrival === "gone"
      ? found.before.folders
      : [
          ...found.before.folders,
          dir,
          ...(arrival === "folder" ? [scene.folder.slice(scene.root.length)] : []),
        ].sort(),
  );

  expect(shown(found.answer), `${label}: the answer is the one with nothing arriving`).toEqual(
    shown(none),
  );
  expect(none._tag, `${label}: the set fails`).toBe("failed");

  if (none._tag === "failed") {
    expect(none.reason, `${label}: it is a write error`).toBe("write");
    expect(names(none, scene.name), `${label}: it names the file`).toBe(true);
  }

  expect(
    found.order.filter((step) => step.method === "remove" && step.path === dir),
    `${label}: one removal of the folder, with one call and no \`recursive\``,
  ).toEqual([{ method: "remove", path: dir }]);

  expect(
    found.order.filter(
      (step) =>
        step.path === dir &&
        (step.method === "readDirectory" || step.method === "readDirectoryEntries"),
    ),
    `${label}: the folder is never listed or removed by another call`,
  ).toEqual([]);

  const message = `${scene.name}'s folder was not removed.`;
  const levels = found.logs
    .filter((entry) => entry.message === message)
    .map((entry) => entry.level);

  expect(levels, `${label}: the folder clean-up log levels`).toEqual(
    arrival === "refused" ? ["WARN"] : [],
  );
};

// ---------------------------------------------------------------------------------------------
// CU2: two writers on one disk, in a forced order.
// ---------------------------------------------------------------------------------------------

type RecoveryCall = "makeDirectory" | "wx" | "remove";
type Recovery = readonly [RecoveryCall, "done" | PlatformError.PlatformError["reason"]["_tag"]];

/** What one race left: each writer's answer, every call in the order it began its work, and the disk before, between (turn `after` only) and after. */
interface Raced {
  readonly a: Answer;
  readonly b: Answer;
  readonly bLogs: ReadonlyArray<CleanupLog>;
  readonly bSpans: ReadonlyArray<Tracer.NativeSpan>;
  readonly recovery: ReadonlyArray<Recovery>;
  readonly order: ReadonlyArray<{ readonly writer: "a" | "b"; readonly step: MemoryFiles.Step }>;
  /** Whether B was held at the gate (it had asked A to go and was waiting for A to end) at the moment A's removal of its folder finished. */
  readonly held: boolean | undefined;
  readonly before: State;
  readonly between?: State;
  readonly after: State;
}

/**
 * Two sets of one file on one `base`: A fails at its planted step and B does not. Each writer has its own hooked view and its
 * own fiber, and three `Deferred`s set the order. A runs alone until it is about to remove its folder, and then it waits, so B
 * starts while A's folder is there: B's `makeDirectory` answers `AlreadyExists` and B does not own the folder.
 * - `inside`: B holds its lock and, at its read, lets A go and waits for A to end.
 * - `finished`: B runs to its end, and then A goes.
 * - `after`: A goes and ends, and then B starts.
 * - `pre-lock`: B lets A go just before B's first exclusive create. Only the stand-in uses this turn.
 * Under a 10-second limit, so a gate that never opens fails with a name and never hangs.
 */
export const race = (
  base: MemoryFiles.Platform,
  scene: Scene,
  fault: Fault,
  turn: Turn | "pre-lock",
  beforeB: (step: MemoryFiles.Step) => Effect.Effect<void, PlatformError.PlatformError> = () =>
    Effect.void,
) =>
  Effect.gen(function* () {
    yield* prepare(base.fileSystem, scene);

    const before = yield* survey(base.fileSystem, scene.root);
    const aWaits = yield* Deferred.make<void>();
    const go = yield* Deferred.make<void>();
    const aDone = yield* Deferred.make<void>();
    const order: Array<{ readonly writer: "a" | "b"; readonly step: MemoryFiles.Step }> = [];
    const refusal = scene.faults[fault];
    const recovery: Array<Recovery> = [];
    let firstLock = true;
    let held = false;
    let heldAtRemoval: boolean | undefined;

    // What A's removal of its folder answered, once it has done its work, whether it took the folder away or left it.
    const removed = (path: string, result: Recovery[1]) =>
      Effect.sync(() => {
        if (path === scene.dir) {
          heldAtRemoval = held;

          if (turn === "pre-lock") {
            recovery.push(["remove", result]);
          }
        }
      });

    const watched: MemoryFiles.Platform = {
      ...base,
      fileSystem: {
        ...base.fileSystem,
        remove: (path, options) =>
          base.fileSystem.remove(path, options).pipe(
            Effect.tap(() => removed(path, "done")),
            Effect.tapError((cause) => removed(path, cause.reason._tag)),
          ),
      },
    };

    const viewA = MemoryFiles.hooked(watched, (step) =>
      Effect.suspend(() => {
        if (planted(refusal, step)) {
          order.push({ writer: "a", step: below(scene, step) });

          return Effect.fail(refusal.error);
        }

        if (removal(scene.dir, step)) {
          // The removal is noted once it is let go, so the record says when it did its work.
          return Deferred.succeed(aWaits, undefined).pipe(
            Effect.andThen(Deferred.await(go).pipe(Effect.interruptible)),
            // A gives B the turn once it is let go, so a B that is not held by the gate runs before A's removal ends.
            Effect.andThen(Effect.yieldNow),
            Effect.andThen(
              Effect.sync(() => {
                order.push({ writer: "a", step: below(scene, step) });
              }),
            ),
          );
        }

        order.push({ writer: "a", step: below(scene, step) });

        return Effect.void;
      }),
    );

    const viewB = MemoryFiles.hooked(base, (step) =>
      Effect.suspend(() => {
        order.push({ writer: "b", step: below(scene, step) });

        const wx =
          step.method === "writeFileString" && step.flag === "wx" && step.path === scene.lock;
        const preLock = turn === "pre-lock" && wx && firstLock;

        if (preLock) {
          firstLock = false;
        }

        const gate =
          preLock ||
          (turn === "inside" && step.method === "readFileString" && step.path === scene.path)
            ? Effect.sync(() => {
                held = true;
              }).pipe(
                Effect.andThen(Deferred.succeed(go, undefined)),
                Effect.andThen(Deferred.await(aDone).pipe(Effect.interruptible)),
                Effect.ensuring(
                  Effect.sync(() => {
                    held = false;
                  }),
                ),
              )
            : Effect.void;

        return gate.pipe(Effect.andThen(beforeB(step)));
      }),
    );

    // Observe what the gated operations actually answered, not just which calls were made.
    const observed = <A>(
      name: RecoveryCall,
      action: Effect.Effect<A, PlatformError.PlatformError>,
    ) =>
      action.pipe(
        Effect.tap(() => Effect.sync(() => recovery.push([name, "done"]))),
        Effect.tapError((cause) => Effect.sync(() => recovery.push([name, cause.reason._tag]))),
      );
    const disk = viewB.fileSystem;
    const b = setOn(
      scene,
      turn === "pre-lock"
        ? {
            ...viewB,
            layer: Layer.merge(
              viewB.layer,
              Layer.succeed(FileSystem.FileSystem)({
                ...disk,
                makeDirectory: (path, options) =>
                  observed("makeDirectory", disk.makeDirectory(path, options)),
                writeFileString: (path, text, options) =>
                  options?.flag === "wx"
                    ? observed("wx", disk.writeFileString(path, text, options))
                    : disk.writeFileString(path, text, options),
              }),
            ),
          }
        : viewB,
      scene.values.b,
    );

    const fiberA = yield* Effect.forkChild(setOn(scene, viewA, scene.values.a));

    // A is to stop at the removal of its folder. A that ends without one never put its folder at risk, and the race says so.
    const reached = yield* Effect.raceFirst(
      Deferred.await(aWaits).pipe(Effect.as(true)),
      Fiber.join(fiberA).pipe(Effect.as(false)),
    );

    expect(reached, "A removes its folder").toBe(true);

    const [a, ranB, between] = yield* Effect.gen(function* () {
      switch (turn) {
        case "pre-lock":
        case "inside": {
          // If B never reaches its gate, let A finish and report the missed cut in the law.
          const fiberB = yield* Effect.forkChild(
            b.pipe(Effect.ensuring(Deferred.succeed(go, undefined))),
          );
          const a = yield* Fiber.join(fiberA);

          yield* Deferred.succeed(aDone, undefined);

          return [a, yield* Fiber.join(fiberB), undefined] as const;
        }

        case "finished": {
          const ran = yield* b;

          yield* Deferred.succeed(go, undefined);

          return [yield* Fiber.join(fiberA), ran, undefined] as const;
        }

        case "after": {
          yield* Deferred.succeed(go, undefined);

          const a = yield* Fiber.join(fiberA);
          const between = yield* survey(base.fileSystem, scene.root);

          return [a, yield* b, between] as const;
        }
      }
    });

    const after = yield* survey(base.fileSystem, scene.root);

    return {
      a: a.answer,
      b: ranB.answer,
      bLogs: ranB.logs,
      bSpans: ranB.spans,
      recovery,
      order,
      held: heldAtRemoval,
      before,
      after,
      ...(between === undefined ? {} : { between }),
    } satisfies Raced;
  }).pipe(Effect.timeout("10 seconds"));

/** What a race must leave: A's own failure, B done with its own text, the folder and the file, and each turn's order of calls. */
export const holdsRace = Effect.fnUntraced(function* (
  found: Raced,
  alone: Answer,
  scene: Scene,
  turn: Turn,
  label: string,
) {
  const wanted = mustText(yield* doSet(scene.group, "", scene.file, scene.setting, scene.values.b));
  const dir = scene.dir.slice(scene.root.length);
  const path = scene.path.slice(scene.root.length);
  const lock = scene.lock.slice(scene.root.length);

  expect(shown(found.b), `${label}: B is done`).toEqual(["done"]);
  expect(
    found.after.files,
    `${label}: only B's file is there, holding B's text, and no lock is left`,
  ).toEqual({
    [path]: wanted,
  });
  expect(found.after.folders, `${label}: the folder is there`).toEqual(
    [...found.before.folders, dir].sort(),
  );
  expect(shown(found.a), `${label}: A fails as it fails alone`).toEqual(shown(alone));

  const at = found.order.findIndex(({ writer, step }) => writer === "a" && removal(dir, step));

  expect(at, `${label}: A removes its folder`).toBeGreaterThanOrEqual(0);
  expect(
    found.held,
    `${label}: B is held at the gate when A's removal ends, and only in turn (i)`,
  ).toBe(turn === "inside");

  const first = (predicate: (step: MemoryFiles.Step) => boolean) =>
    found.order.findIndex(({ writer, step }) => writer === "b" && predicate(step));

  switch (turn) {
    case "inside": {
      const created = first(
        (step) => step.method === "writeFileString" && step.flag === "wx" && step.path === lock,
      );
      const renamed = first((step) => step.method === "rename");

      expect(created, `${label}: B made its lock`).toBeGreaterThanOrEqual(0);
      expect(at, `${label}: A removes its folder after B made its lock`).toBeGreaterThan(created);
      expect(renamed, `${label}: B renames its lock`).toBeGreaterThan(at);

      break;
    }

    case "finished": {
      expect(at, `${label}: A removes its folder after B's rename`).toBeGreaterThan(
        first((step) => step.method === "rename"),
      );

      break;
    }

    case "after": {
      expect(
        found.order.slice(0, at + 1).filter(({ writer }) => writer === "b"),
        `${label}: B calls nothing before A has ended`,
      ).toEqual([]);
      expect(found.between, `${label}: between the writers, the disk is as it was`).toEqual({
        files: found.before.files,
        folders: found.before.folders,
      });

      break;
    }
  }
});
