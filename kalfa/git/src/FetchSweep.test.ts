// The laws of the sweep a layer runs when it opens (W1 to W4): which `kalfa-fetch-*` folders it removes, that nothing it meets fails the layer or
// holds it past one `limits.kill` wait, that it follows only an open that succeeded and the git directory git printed, and that its span holds
// counts and no path. A stand-in spawner answers git, a recording file system answers the listing, `lstat` and the removals, and `TestClock` is the
// clock. Real git and the real file system answer the same call in FetchSweep.integration.test.ts.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  ByteSize,
  Cause,
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Match,
  Option,
  PlatformError,
  Predicate,
  Result,
  Schema,
  type Tracer,
} from "effect";
import * as FileSystem from "effect/FileSystem";
import { TestClock } from "effect/testing";

import { byBytes } from "./internal/object.ts";
import { traced } from "./Laws.test-support.ts";
import * as ProcessRepository from "./ProcessRepository.ts";
import { expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";
import { settle } from "./Settle.test-support.ts";
import { standIn, type Call, type Reply } from "./StandIn.test-support.ts";

const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <const A extends ReadonlyArray<string>>(values: A): Arbitrary.Arbitrary<A[number]> =>
  Arbitrary.schema(Schema.Literals(values));

// What the layer is asked to open: a path no printed git directory equals.
const PATH = "repo.git";

// What the stand-in's `git version` says, and what a time limit and a kill wait are unless a law draws them.
const GOOD_VERSION = "git version 2.40.1\n";

const TIME = Duration.seconds(10);

/** The kinds of entry a git directory holds, each one a class of the plan's generator. */
const CLASSES = [
  "a leftover",
  "a young folder",
  "exactly stale",
  "another name",
  "not a folder in the listing",
  "a link by lstat",
  "no mtime",
  "an mtime in the future",
] as const;

type Class = (typeof CLASSES)[number];

/** One entry of the listing: what the listing says it is, and what `lstat` answers for it. */
interface Entry {
  readonly name: string;
  readonly cls: Class;
  readonly listed: FileSystem.File.Type;
  readonly lstat: { readonly type: FileSystem.File.Type; readonly mtime: Option.Option<number> };
}

interface World {
  /** The clock, in milliseconds, when the layer opens. */
  readonly now: number;
  readonly staleMs: number;
  readonly killSeconds: number;
  /** What git prints for `--absolute-git-dir`, never the path the layer is asked to open. */
  readonly gitDir: string;
  /** The entries in the order the listing gives them. */
  readonly entries: ReadonlyArray<Entry>;
  readonly pick: number;
}

const isLeftover = (entry: Entry): boolean =>
  entry.cls === "a leftover" || entry.cls === "exactly stale";

const TAIL = ["a", "Z", "0", "7", "-", "_", ".", " ", "é", "日"] as const;

interface Seed {
  readonly cls: Class;
  readonly tail: string;
  readonly variant: number;
  readonly delta: number;
  readonly near: "near" | "far";
}

const seedArb: Arbitrary.Arbitrary<Seed> = Arbitrary.all({
  cls: pick(CLASSES),
  tail: Arbitrary.array(pick(TAIL), { minLength: 0, maxLength: 5 }).pipe(
    Arbitrary.map((tail) => tail.join("")),
  ),
  variant: int(0, 1000),
  delta: int(0, 1_000_000_000),
  near: pick(["near", "far"]),
});

const OTHER_NAMES: ReadonlyArray<(tail: string, at: number) => string> = [
  (_tail, at) => `objects.${at}`,
  (tail, at) => `kalfa-fetch.${at}~${tail}`,
  (tail, at) => `kalfa_fetch-${at}~${tail}`,
  (tail, at) => `xkalfa-fetch-${at}~${tail}`,
  (tail, at) => `KALFA-FETCH-${at}~${tail}`,
  (tail, at) => `a-kalfa-fetch-${at}~${tail}`,
  (tail, at) => ` kalfa-fetch-${at}~${tail}`,
  (tail, at) => `Kalfa-fetch-${at}~${tail}`,
];

const NOT_FOLDERS = ["File", "SymbolicLink", "Unknown"] as const;

const makeEntry = (seed: Seed, at: number, world: Pick<World, "now" | "staleMs">): Entry => {
  const { now, staleMs } = world;
  const leftoverName = `kalfa-fetch-${at}~${seed.tail}`;
  const aged = (age: number) => ({ type: "Directory" as const, mtime: Option.some(now - age) });

  switch (seed.cls) {
    case "a leftover":
      return {
        name: leftoverName,
        cls: seed.cls,
        listed: "Directory",
        lstat: aged(staleMs + 1 + seed.delta),
      };
    case "a young folder": {
      // From one millisecond below the age, down to a folder made at this very millisecond.
      const age = seed.near === "near" ? staleMs - 1 : staleMs - 1 - (seed.delta % staleMs);

      return { name: leftoverName, cls: seed.cls, listed: "Directory", lstat: aged(age) };
    }

    case "exactly stale":
      return { name: leftoverName, cls: seed.cls, listed: "Directory", lstat: aged(staleMs) };
    case "another name": {
      const make = OTHER_NAMES[seed.variant % OTHER_NAMES.length] ?? OTHER_NAMES[0];

      return {
        name: make?.(seed.tail, at) ?? `objects.${at}`,
        cls: seed.cls,
        listed: "Directory",
        lstat: aged(staleMs + 1 + seed.delta),
      };
    }

    case "not a folder in the listing":
      return {
        name: leftoverName,
        cls: seed.cls,
        listed: NOT_FOLDERS[seed.variant % NOT_FOLDERS.length] ?? "File",
        lstat: aged(staleMs + 1 + seed.delta),
      };
    case "a link by lstat":
      return {
        name: leftoverName,
        cls: seed.cls,
        listed: "Directory",
        lstat: { type: "SymbolicLink", mtime: Option.some(now - (staleMs + 1 + seed.delta)) },
      };
    case "no mtime":
      return {
        name: leftoverName,
        cls: seed.cls,
        listed: "Directory",
        lstat: { type: "Directory", mtime: Option.none() },
      };
    case "an mtime in the future":
      // Either a clock that moved back by a millisecond, or by more than the age: no leftover is older than now.
      return {
        name: leftoverName,
        cls: seed.cls,
        listed: "Directory",
        lstat: {
          type: "Directory",
          mtime: Option.some(now + (seed.near === "near" ? 1 : staleMs + seed.delta)),
        },
      };
  }
};

const GIT_DIRS = [
  "/work/repo.git",
  "/srv/r.git",
  "/a b/c d.git",
  "/t/é日.git",
  "/x/.git/worktrees/w1",
] as const;

/** A git directory: one entry of each class, then up to four more of any class, listed in a drawn order. */
const sweepWorldArb: Arbitrary.Arbitrary<World> = Arbitrary.all({
  now: int(1_000_000_000_000, 2_000_000_000_000),
  // Above remote (10 minutes) plus two kill waits (at most 20 minutes), as the settings need.
  staleMs: int(1_900_000, 400_000_000),
  killSeconds: int(1, 600),
  gitDir: pick(GIT_DIRS),
  required: Arbitrary.array(seedArb, { minLength: CLASSES.length, maxLength: CLASSES.length }),
  extra: Arbitrary.array(seedArb, { minLength: 0, maxLength: 4 }),
  rotate: int(0, 100),
  pick: int(0, 100),
}).pipe(
  Arbitrary.map(
    ({ now, staleMs, killSeconds, gitDir, required, extra, rotate, pick: chosen }): World => {
      const seeds = [
        ...required.map((seed, at) => ({ ...seed, cls: CLASSES[at] ?? seed.cls })),
        ...extra,
      ];
      const entries = seeds.map((seed, at) => makeEntry(seed, at, { now, staleMs }));
      const turn = rotate % entries.length;

      return {
        now,
        staleMs,
        killSeconds,
        gitDir,
        entries: [...entries.slice(turn), ...entries.slice(0, turn)],
        pick: chosen,
      };
    },
  ),
);

type RemoveOptions = Parameters<FileSystem.FileSystem["remove"]>[1];

// What the layer's file system was asked: any call a sweep could make to list or read or remove, and where.
interface Touch {
  readonly op: string;
  readonly path: string;
  readonly options?: RemoveOptions | undefined;
}

type Removal = "removes" | "fails" | "hangs";

/** What goes wrong in a scenario beside the world: a removal, the listing, an `lstat`, the open, and how soon the layer must have ended. */
interface How {
  readonly removal?: (entry: Entry) => Removal;
  readonly listing?: "fails";
  readonly lstatFails?: (entry: Entry) => boolean;
  readonly git?: { readonly version?: Reply; readonly gitDir?: Reply };
  /** The layer is still building 1 ms before this, and has ended at it. */
  readonly endsAt?: Duration.Duration;
}

const refused = (method: string, path: string) =>
  PlatformError.badArgument({
    module: "FileSystem",
    method,
    description: `the recorder refuses ${path}`,
  });

const info = (type: FileSystem.File.Type, mtime: Option.Option<number>): FileSystem.File.Info => ({
  type,
  mtime: Option.map(mtime, (millis) => new Date(millis)),
  atime: Option.none(),
  birthtime: Option.none(),
  dev: 0n,
  ino: Option.none(),
  mode: 0o755,
  nlink: Option.none(),
  uid: Option.none(),
  gid: Option.none(),
  rdev: Option.none(),
  size: ByteSize.bytes(0),
  blksize: Option.none(),
  blocks: Option.none(),
});

// A file system that notes every call a sweep could make, and answers the listing, `lstat` and the removals from the world.
const recordingDisk = (world: World, wrong: How, touched: Array<Touch>) => {
  const note = (op: string, path: string, options?: RemoveOptions) =>
    Effect.sync(() => {
      touched.push({ op, path, options });
    });

  const byPath = new Map(world.entries.map((entry) => [`${world.gitDir}/${entry.name}`, entry]));

  const unseen = (method: string, path: string) =>
    Effect.andThen(note(method, path), Effect.fail(refused(method, path)));

  return FileSystem.layerNoop({
    readDirectoryEntries: (path) =>
      Effect.andThen(
        note("readDirectoryEntries", path),
        wrong.listing === "fails"
          ? Effect.fail(refused("readDirectoryEntries", path))
          : Effect.succeed(
              world.entries.map((entry) => ({ name: entry.name, type: entry.listed })),
            ),
      ),
    lstat: (path) =>
      Effect.andThen(note("lstat", path), () => {
        const entry = byPath.get(path);

        return entry === undefined || wrong.lstatFails?.(entry) === true
          ? Effect.fail(refused("lstat", path))
          : Effect.succeed(info(entry.lstat.type, entry.lstat.mtime));
      }),
    remove: (path, options) =>
      Effect.andThen(note("remove", path, options), () => {
        const entry = byPath.get(path);

        switch (entry === undefined ? "removes" : (wrong.removal?.(entry) ?? "removes")) {
          case "removes":
            return Effect.void;
          case "fails":
            return Effect.fail(refused("remove", path));
          case "hangs":
            return Effect.never;
        }
      }),
    readDirectory: (path) => unseen("readDirectory", path),
    stat: (path) => unseen("stat", path),
    exists: (path) => Effect.as(note("exists", path), false),
    readLink: (path) => unseen("readLink", path),
    readFileString: (path) => unseen("readFileString", path),
    makeTempDirectory: (options) => unseen("makeTempDirectory", options?.directory ?? ""),
  });
};

const gitScript =
  (world: World, wrong: How) =>
  (call: Call): Reply => {
    switch (call.verb) {
      case "version":
        return wrong.git?.version ?? { code: 0, stdout: GOOD_VERSION };
      case "rev-parse":
        return wrong.git?.gitDir ?? { code: 0, stdout: `${world.gitDir}\n` };
      default:
        return { code: 0 };
    }
  };

/** Everything a scenario saw: how the layer ended, every span it made, and every call it made on the file system. */
interface Played {
  readonly result: Result.Result<unknown, unknown>;
  readonly spans: ReadonlyArray<Tracer.NativeSpan>;
  readonly touched: ReadonlyArray<Touch>;
}

/** Open a layer on the world, with `wrong` going wrong, on the test clock set to the world's now. */
const play = (world: World, wrong: How = {}) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(world.now);
    const stand = yield* standIn(gitScript(world, wrong));
    const touched: Array<Touch> = [];

    // What the file system had seen by the time the layer was open, before its scope ended.
    const opened: Array<Touch> = [];

    const build = Effect.scoped(
      Effect.gen(function* () {
        const context = yield* Layer.build(
          ProcessRepository.layer({
            path: PATH,
            settings: settings({
              stale: `${world.staleMs} millis`,
              kill: `${world.killSeconds} seconds`,
            }),
          }).pipe(Layer.provide(Layer.mergeAll(stand.layer, recordingDisk(world, wrong, touched)))),
        );

        opened.push(...touched);

        return context;
      }),
    ).pipe(
      Effect.provide(
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: "/usr/bin:/bin" } })).pipe(
          Layer.provideMerge(Logger.layer([Logger.tracerLogger])),
        ),
      ),
      Effect.result,
    );

    const fiber = yield* Effect.forkChild(traced(build));

    // The checks on the clock run only for a scenario that names a limit.
    yield* Effect.forEach(
      Option.toArray(Option.fromNullishOr(wrong.endsAt)),
      (limit) =>
        Effect.gen(function* () {
          yield* settle;
          yield* TestClock.adjust(Duration.subtract(limit, Duration.millis(1)));
          yield* settle;
          expect(
            fiber.pollUnsafe(),
            "the layer is still building 1 ms before its limit",
          ).toBeUndefined();
          yield* TestClock.adjust(Duration.millis(1));
          yield* settle;
          expect(fiber.pollUnsafe(), "the layer has ended at its limit").toBeDefined();
        }),
      { concurrency: 1, discard: true },
    );

    const { answer, spans } = yield* Fiber.join(fiber);

    // A layer that opened has done its sweep by then: nothing is left for its close.
    expect(
      touched.length,
      "the sweep is done when the layer is open, and never runs in its close",
    ).toBe(Result.isSuccess(answer) ? opened.length : touched.length);

    return { result: answer, spans, touched } satisfies Played;
  });

const sweepAttributes = (
  spans: ReadonlyArray<Tracer.NativeSpan>,
  name: string,
): Record<string, unknown> | undefined => {
  const named = spans.filter((span) => span.name === name);

  return named.length === 1 ? Object.fromEntries(named[0]?.attributes ?? []) : undefined;
};

const removes = (touched: ReadonlyArray<Touch>): ReadonlyArray<string> =>
  touched.filter((touch) => touch.op === "remove").map((touch) => touch.path);

const entryPath = (world: World, entry: Entry): string => `${world.gitDir}/${entry.name}`;

const sortedPaths = (world: World, entries: ReadonlyArray<Entry>): ReadonlyArray<string> =>
  entries.map((entry) => entryPath(world, entry)).toSorted(byBytes);

const reached = (world: World): void => {
  expect(
    CLASSES.filter((cls) => world.entries.some((entry) => entry.cls === cls)),
    "the generator reaches every class of entry",
  ).toEqual(CLASSES);
  expect(
    world.entries.filter(isLeftover).length,
    "the generator draws two leftovers at least",
  ).toBeGreaterThanOrEqual(2);
};

// Plant (W1): make the sweep remove nothing, so (a) is red; compare with `>` in place of `>=`, so (c) is red; drop the prefix check, so (d) is red; check `includes`
// in place of `startsWith`, so (d) is red; drop the listing's type check, so (e) is red; drop the `lstat` type re-check, so (f) is red; read a missing mtime as 0, so (g)
// is red; use `Math.abs` of the age, so (h) is red; compare with `stale` minus `kill`, so (b) is red.
it.effect.prop(
  "W1 the sweep removes exactly the leftovers: after a layer opens, each folder named kalfa-fetch- whose mtime is stale or older, and no other entry, is removed once with recursive true, under the printed git directory, the span counts them, and no other-named or non-folder entry is asked about",
  { world: sweepWorldArb },
  ({ world }) =>
    Effect.gen(function* () {
      reached(world);
      const { result, spans, touched } = yield* play(world);

      expect(Result.isSuccess(result), "the layer opens").toBe(true);

      const leftovers = world.entries.filter(isLeftover);
      expect(
        removes(touched).toSorted(byBytes),
        "the removals are the leftovers, each once",
      ).toEqual(sortedPaths(world, leftovers));

      for (const touch of touched.filter((each) => each.op === "remove")) {
        expect(touch.options, `${touch.path}: removed with recursive`).toEqual({ recursive: true });
      }

      expect(
        touched.filter((touch) => touch.op === "readDirectoryEntries").map((touch) => touch.path),
        "the printed git directory is listed, once",
      ).toEqual([world.gitDir]);

      const unasked = world.entries.filter(
        (entry) => entry.cls === "another name" || entry.cls === "not a folder in the listing",
      );

      const looked = new Set(
        touched.filter((touch) => touch.op === "lstat").map((touch) => touch.path),
      );

      for (const entry of unasked) {
        expect(
          looked.has(entryPath(world, entry)),
          `${entry.cls}: ${entry.name} is never asked about`,
        ).toBe(false);
      }

      expect(
        sweepAttributes(spans, "git.sweep"),
        "the sweep's span counts and says how it ended",
      ).toMatchObject({
        "kalfa.git.removed": leftovers.length,
        "kalfa.git.failed": 0,
        "kalfa.git.ended": "swept",
      });
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

/** The scenarios of W2 and W4, each one a thing the sweep meets. */
const SCENARIOS = [
  "a removal fails",
  "a removal hangs",
  "the second removal hangs",
  "a listing fails",
  "an lstat fails",
] as const;

type Scenario = (typeof SCENARIOS)[number];

const howIs = (world: World, scenario: Scenario): How => {
  const leftovers = world.entries.filter(isLeftover);
  const one = leftovers[world.pick % leftovers.length];

  switch (scenario) {
    case "a removal fails":
      // Every leftover but one fails, so a sweep that stops at its first failure leaves some alone, whatever order it goes in.
      return { removal: (entry) => (isLeftover(entry) && entry !== one ? "fails" : "removes") };
    case "a removal hangs":
      return {
        removal: (entry) => (isLeftover(entry) ? "hangs" : "removes"),
        endsAt: Duration.seconds(world.killSeconds),
      };
    case "the second removal hangs": {
      // The smallest name in byte order removes, and every other leftover hangs: the first removal tried says the order the sweep goes in.
      const [first] = leftovers.toSorted((a, b) => byBytes(a.name, b.name));

      return {
        removal: (entry) => (isLeftover(entry) && entry !== first ? "hangs" : "removes"),
        endsAt: Duration.seconds(world.killSeconds),
      };
    }

    case "a listing fails":
      return { listing: "fails" };
    case "an lstat fails":
      return { lstatFails: (entry) => entry === one };
  }
};

// Plant (W2): stop the loop at the first failed removal, so (i) is red; leave the sweep unbounded, so (j) is red; bound each removal by `kill` in place of the whole sweep,
// so (j) is red with two hanging removals; let the listing's failure out of the layer, so (k) is red; let an `lstat` failure end the loop, so (l) is red; count an `lstat` failure as nothing, so (l) is red at the failed count; drop `.toSorted` in the sweep, so the first removal tried is not the smallest name and the second-removal-hangs case is red.
it.effect.prop(
  "W2 nothing the sweep meets fails the layer or holds it past one limits.kill wait: a removal that fails leaves every other leftover removed and counted, a removal that hangs ends the layer at limits.kill, a listing that fails leaves no lstat or removal, and an lstat that fails keeps that folder and removes the rest",
  { world: sweepWorldArb },
  ({ world }) =>
    Effect.gen(function* () {
      reached(world);
      const leftovers = world.entries.filter(isLeftover);
      const one = leftovers[world.pick % leftovers.length];
      const seen: Array<Scenario> = [];

      for (const scenario of SCENARIOS) {
        const { result, spans, touched } = yield* play(world, howIs(world, scenario));
        seen.push(scenario);

        expect(Result.isSuccess(result), `${scenario}: the layer opens`).toBe(true);
        const span = sweepAttributes(spans, "git.sweep");

        switch (scenario) {
          case "a removal fails":
            expect(
              removes(touched).toSorted(byBytes),
              `${scenario}: every leftover is tried, once`,
            ).toEqual(sortedPaths(world, leftovers));
            expect(
              span,
              `${scenario}: the span counts the one removed and the rest failed`,
            ).toMatchObject({
              "kalfa.git.removed": 1,
              "kalfa.git.failed": leftovers.length - 1,
              "kalfa.git.ended": "swept",
            });
            break;
          case "a removal hangs":
            expect(removes(touched).length, `${scenario}: a removal was started`).toBeGreaterThan(
              0,
            );
            expect(span, `${scenario}: the span says the wait cut it`).toMatchObject({
              "kalfa.git.ended": "cut",
            });
            break;
          case "the second removal hangs": {
            const [first] = leftovers.toSorted((a, b) => byBytes(a.name, b.name));
            expect(
              removes(touched),
              `${scenario}: the smallest name in byte order is tried first, then the one that hangs`,
            ).toHaveLength(2);
            expect(
              removes(touched)[0],
              `${scenario}: the first removal tried is the smallest name`,
            ).toBe(first === undefined ? "" : entryPath(world, first));
            expect(
              span,
              `${scenario}: the first one is counted, and the wait cut the rest`,
            ).toMatchObject({
              "kalfa.git.removed": 1,
              "kalfa.git.ended": "cut",
            });
            break;
          }

          case "a listing fails":
            expect(
              touched.map((touch) => touch.op),
              `${scenario}: the listing is the only call`,
            ).toEqual(["readDirectoryEntries"]);
            expect(span, `${scenario}: the span says it could not list`).toMatchObject({
              "kalfa.git.ended": "unlisted",
            });
            break;
          case "an lstat fails":
            expect(
              removes(touched).toSorted(byBytes),
              `${scenario}: the rest are removed, that one kept`,
            ).toEqual(
              sortedPaths(
                world,
                leftovers.filter((entry) => entry !== one),
              ),
            );
            expect(
              span,
              `${scenario}: the span counts the one it could not look at as failed, and ends swept`,
            ).toMatchObject({
              "kalfa.git.removed": leftovers.length - 1,
              "kalfa.git.failed": 1,
              "kalfa.git.ended": "swept",
            });
            break;
        }
      }

      expect(seen, "every scenario ran").toEqual(SCENARIOS);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

/** What `rev-parse --absolute-git-dir` prints that the open cannot use as a directory. */
const UNUSABLE: ReadonlyArray<readonly [string, Reply]> = [
  ["nothing at all", { code: 0, stdout: "" }],
  ["a line break alone", { code: 0, stdout: "\n" }],
  ["no final line break", { code: 0, stdout: "/w/r.git" }],
  ["two lines", { code: 0, stdout: "/w/a.git\n/w/b.git\n" }],
  ["a blank line after the directory", { code: 0, stdout: "/w/r.git\n\n" }],
  ["bytes that are not UTF-8", { code: 0, stdout: Uint8Array.of(0x2f, 0x77, 0xff, 0xfe, 0x0a) }],
];

/** Each open that fails, and what git does to fail it. */
const OPENS = ["NoRepository", "GitTooOld", "TimedOut"] as const;

const TROUBLE: Readonly<Record<(typeof OPENS)[number], How>> = {
  NoRepository: { git: { gitDir: { code: 128, stderr: "fatal: not a git repository\n" } } },
  GitTooOld: { git: { version: { code: 0, stdout: "git version 2.30.1\n" } } },
  TimedOut: { git: { version: "hang" }, endsAt: TIME },
};

// Plant (W3): sweep before `open`, or in a finalizer of the layer, so (m) is red; list `options.path`, so (o) is red; parse the stdout with `stdoutText`, so bad bytes fail the
// open `Unreadable` and (n) is red; strip every line break, so two lines join into one path and (n) is red.
it.effect.prop(
  "W3 a sweep follows only an open that succeeded and a git directory git printed: a failing open fails as before with the file system never asked, a printed directory the open cannot use opens with the file system never asked, and the listing is of the printed directory, never the path the layer was given",
  { world: sweepWorldArb },
  ({ world }) =>
    Effect.gen(function* () {
      const seen: Array<string> = [];

      for (const open of OPENS) {
        const wrong = TROUBLE[open];

        const { result, spans, touched } = yield* play(world, wrong);
        seen.push(open);
        expect(touched, `${open}: the file system saw no call`).toEqual([]);
        expect(sweepAttributes(spans, "git.sweep"), `${open}: no sweep ran`).toBeUndefined();
        expect(Result.isFailure(result), `${open}: the layer fails`).toBe(true);

        if (Result.isFailure(result)) {
          switch (open) {
            case "NoRepository":
              expectFailure(result.failure, Repository.NoRepository, { path: PATH }, open);
              break;
            case "GitTooOld":
              expectFailure(result.failure, Repository.GitTooOld, { found: "2.30.1" }, open);
              break;
            case "TimedOut":
              expect(
                Schema.is(Repository.TimedOut)(result.failure),
                `${open}: it is TimedOut`,
              ).toBe(true);

              if (Schema.is(Repository.TimedOut)(result.failure)) {
                expect(
                  Duration.equals(result.failure.after, TIME),
                  `${open}: after is limits.time`,
                ).toBe(true);
              }

              break;
          }
        }
      }

      for (const [label, reply] of UNUSABLE) {
        const { result, spans, touched } = yield* play(world, { git: { gitDir: reply } });
        seen.push(label);
        expect(Result.isSuccess(result), `${label}: the layer opens`).toBe(true);
        expect(touched, `${label}: the file system saw no call`).toEqual([]);
        expect(
          sweepAttributes(spans, "git.sweep"),
          `${label}: the span says it was skipped`,
        ).toMatchObject({
          "kalfa.git.ended": "skipped",
        });
      }

      const listed = (yield* play(world)).touched.filter(
        (touch) => touch.op === "readDirectoryEntries",
      );
      expect(
        listed.map((touch) => touch.path),
        "the listing is of the directory git printed",
      ).toEqual([world.gitDir]);

      expect(seen, "every failing open and every unusable stdout ran").toEqual([
        ...OPENS,
        ...UNUSABLE.map(([label]) => label),
      ]);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);

// What a span holds, as text: its attributes, its events and the failure it ended with, whatever shape each is in.
const describe = Match.type<unknown>().pipe(
  Match.when(Predicate.isString, (text) => text),
  Match.when(Cause.isCause, (cause) => Cause.pretty(cause)),
  Match.orElse((other) => inspect(other, { depth: 8 })),
);

const spanText = (span: Tracer.NativeSpan): string =>
  [
    ...[...span.attributes].map(([key, value]) => `${key}=${describe(value)}`),
    ...span.events.map(([name, , attributes]) => `${name} ${describe(attributes)}`),
    Predicate.isTagged(span.status, "Ended") && Exit.isFailure(span.status.exit)
      ? Cause.pretty(span.status.exit.cause)
      : "",
  ].join("\n");

const SWEEP_KEYS = ["kalfa.git.ended", "kalfa.git.failed", "kalfa.git.removed"];

// Plant (W4): annotate the removed path, so a sweep that removes is red; let the listing's `PlatformError` end the span as its failure, so (k) is red; `Effect.ignore({ log: "Warn" })`
// in place of the record, so the path rides in a log event and (i) is red.
it.effect.prop(
  "W4 the sweep's span holds only its counts and how it ended, and no span, event or failure holds the git directory or the name of an entry, whether the sweep removes, has a removal fail, is cut or cannot list",
  { world: sweepWorldArb },
  ({ world }) =>
    Effect.gen(function* () {
      reached(world);
      const seen: Array<string> = [];

      for (const scenario of ["swept", ...SCENARIOS] as const) {
        const { spans } = yield* play(world, scenario === "swept" ? {} : howIs(world, scenario));
        seen.push(scenario);
        const sweep = sweepAttributes(spans, "git.sweep");
        expect(sweep, `${scenario}: the sweep has one span`).toBeDefined();

        expect(
          Object.keys(sweep ?? {}).filter((key) => !SWEEP_KEYS.includes(key)),
          `${scenario}: the sweep's span holds nothing but its three counts`,
        ).toEqual([]);

        const text = spans.map(spanText).join("\n");

        for (const secret of [world.gitDir, ...world.entries.map((entry) => entry.name)]) {
          expect(
            text.includes(secret),
            `${scenario}: no span, event or failure holds ${JSON.stringify(secret)}`,
          ).toBe(false);
        }
      }

      expect(seen, "every scenario ran").toEqual(["swept", ...SCENARIOS]);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);
