// What the laws of a build host share (`BuildHostTest.ts`, the `/test` entry point, and the memory host's own laws): the small
// tools every generator of `@kalfa/ci` is drawn with, the commit, job and build-id helpers, and the host scenes, the plan's classes (s) to (w). It
// imports only the seam and its values, and the Ledger's id functions the seam's build ids are made with, so a host package that runs `/test` loads no
// Ledger service, settings or Slots code.
import { CommitId } from "@kalfa/git/CommitId";
import { child, EntryId, EntryName } from "@kalfa/ledger";
import { Arbitrary, Array as Arr, Effect, Match, Schema } from "effect";

import { BuildId, JobName, Report } from "./Build.ts";

const decodeCommit = Schema.decodeUnknownSync(CommitId);

const decodeReport = Schema.decodeUnknownSync(Report);

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

/** Between `minLength` and `maxLength` characters, each one of `alphabet`. */
export const text = (
  alphabet: ReadonlyArray<string>,
  minLength: number,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet), { minLength, maxLength }).pipe(
    Arbitrary.map((drawn) => drawn.join("")),
  );

export const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

const UPPER = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

export const DIGITS = [..."0123456789"];

/** The characters a job name holds, and the ones it may start with. */
export const JOB_FIRST = [...UPPER, ...LOWER, ...DIGITS];

/** The characters of an entry id: letters, digits, `-`, `_`, `.` and `:`. */
export const ID_CHARS = [...JOB_FIRST, "-", "_", ".", ":"];

export const HEX = [...DIGITS, ..."abcdef"];

export const verdicts = ["passed", "failed"] as const;

const buildName = Schema.decodeUnknownSync(EntryName)("build");

const decodeId = Schema.decodeUnknownSync(EntryId);

/** The build id of a request id, by the Ledger's own `child`: the test's oracle for the id, so the code under test is not asked what its ids are. */
export const buildText = (request: string): string => child(buildName, decodeId(request));

const decodeBuildId = Schema.decodeUnknownSync(BuildId);

const known = new Map<string, BuildId>();

/** A build id from its text, decoded once for each text, since a law asks for the same few hundred ids thousands of times. */
export const asBuildId = (text: string): BuildId => {
  const found = known.get(text);

  if (found !== undefined) {
    return found;
  }

  const made = decodeBuildId(text);
  known.set(text, made);

  return made;
};

const decodeJob = Schema.decodeUnknownSync(JobName);

/** A commit id from its text. */
export const toCommit = (text: string): CommitId => decodeCommit(text);

/** A job name from its text. */
export const toJob = (text: string): JobName => decodeJob(text);

/** `count` distinct commits made from a pool of hex text: each is 40 characters, and its index is written into its last characters. */
export const commitsFrom = (pool: string, count: number, from = 0): ReadonlyArray<CommitId> =>
  Arr.makeBy(count, (index) => {
    const mark = (from + index).toString(16).padStart(6, "0");
    const start = (from + index) % Math.max(1, pool.length - 34);

    return toCommit(`${pool.slice(start, start + 34)}${mark}`);
  });

/** Waits for something a fiber does: reads again after `Effect.yieldNow`, at most 100 times, then fails the law loudly. No real time passes. */
export const eventually = <E, R>(
  check: Effect.Effect<boolean, E, R>,
  goal: string,
): Effect.Effect<void, E, R> =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 100; tries += 1) {
      if (yield* check) {
        return;
      }

      yield* Effect.yieldNow;
    }

    return yield* Effect.die(new Error(`${goal}: not so after 100 yields`));
  });

// ---- hosts: the plan's classes (s) to (w)

/** What a host law draws once: a pool of commit text, how many commits are held, not held and held later, how often one build is started, and the moves. */
export const hostTexture = Arbitrary.all({
  pool: text(HEX, 120, 120),
  ids: text(ID_CHARS, 80, 80),
  held: between(1, 4),
  unheld: between(1, 4),
  later: between(1, 3),
  inTurn: between(1, 5),
  atOnce: between(1, 5),
  builds: between(2, 5),
  rolls: Arbitrary.array(between(0, 1_000_000), { minLength: 16, maxLength: 16 }),
  gaps: Arbitrary.array(between(0, 3), { minLength: 16, maxLength: 16 }),
  join: between(1, 1_000),
  verdicts: Arbitrary.array(pick(verdicts), { minLength: 6, maxLength: 6 }),
});

type HostTexture = typeof hostTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One move on a host: start a build (new, or one it started before), end a running one with a report, or cancel a running one. */
type HostMove =
  | {
      readonly kind: "start";
      readonly build: BuildId;
      readonly commit: CommitId;
      readonly again: boolean;
    }
  | { readonly kind: "end"; readonly build: BuildId; readonly jobs: Report }
  | { readonly kind: "cancel"; readonly build: BuildId };

/** A host scene: the commits held, not held and held later, the build started in turn and the one started at once, the moves, and the jobs builds run. */
export interface HostScene {
  readonly held: ReadonlyArray<CommitId>;
  /** A held commit, for builds whose commit does not matter. */
  readonly commit: CommitId;
  readonly unheld: ReadonlyArray<CommitId>;
  readonly later: ReadonlyArray<CommitId>;
  readonly jobs: Arr.NonEmptyReadonlyArray<JobName>;
  readonly inTurn: { readonly build: BuildId; readonly times: number };
  readonly atOnce: { readonly build: BuildId; readonly times: number };
  readonly moves: ReadonlyArray<HostMove>;
  /** How long the clock moves before each move, in milliseconds: 0 makes two changes at the same time. */
  readonly gaps: ReadonlyArray<number>;
  /** How many moves a late subscriber misses: at least one, and fewer than all of them. */
  readonly join: number;
  /** A fresh build id for each probe a law sends: a law tells its subscriber has joined by the first probe it sees. */
  readonly probe: (index: number) => BuildId;
}

/** The host scene a texture makes, walked against a model of the host: an end or a cancel only of a running build, and a cancel of a running build always. */
export const hostScene = (texture: HostTexture): HostScene => {
  const commits = commitsFrom(texture.pool, texture.held + texture.unheld + texture.later);
  const held = commits.slice(0, texture.held);
  const unheld = commits.slice(texture.held, texture.held + texture.unheld);
  const later = commits.slice(texture.held + texture.unheld);
  const build = (name: string) => asBuildId(buildText(`${texture.ids.slice(0, 20)}.${name}`));
  const jobs: Arr.NonEmptyReadonlyArray<JobName> = [toJob("check"), toJob("lint"), toJob("e2e.0")];
  const state = new Map<BuildId, "running" | "ended" | "canceled">();
  // A host serves one repository, so a build is started again only under the commit it was started under.
  const startedUnder = new Map<BuildId, CommitId>();
  const moves: Array<HostMove> = [];
  let made = 0;
  let roll = 0;
  const next = (): number => texture.rolls[roll++ % texture.rolls.length] ?? 0;
  const commit = (): CommitId => Arr.getUnsafe(held, next() % held.length);

  const startNew = (): void => {
    const id = build(`b${made}`);
    const under = commit();
    made += 1;
    state.set(id, "running");
    startedUnder.set(id, under);
    moves.push({ kind: "start", build: id, commit: under, again: false });
  };

  const running = (): ReadonlyArray<BuildId> =>
    [...state].flatMap(([id, now]) => (now === "running" ? [id] : []));

  for (let index = 0; index < 12; index += 1) {
    const word = next() % 4;
    const live = running();
    const some = live[next() % Math.max(1, live.length)];

    if (some === undefined || (word === 0 && made < texture.builds)) {
      startNew();
    } else if (word === 1) {
      const known = [...state.keys()];
      const again = Arr.getUnsafe(known, next() % known.length);
      moves.push({
        kind: "start",
        build: again,
        commit: startedUnder.get(again) ?? commit(),
        again: true,
      });
    } else if (word === 2) {
      const report = Object.fromEntries(
        jobs.flatMap((job, at) =>
          next() % 5 === 0 ? [] : [[job, Arr.getUnsafe(texture.verdicts, at)] as const],
        ),
      );

      state.set(some, "ended");
      moves.push({ kind: "end", build: some, jobs: decodeReport(report) });
    } else {
      state.set(some, "canceled");
      moves.push({ kind: "cancel", build: some });
    }
  }

  // (w): a cancel of a running build, in every scene.
  if (!moves.some((move) => move.kind === "cancel")) {
    startNew();
    const last = Arr.getUnsafe(running(), 0);
    state.set(last, "canceled");
    moves.push({ kind: "cancel", build: last });
  }

  return {
    held,
    commit: Arr.getUnsafe(held, 0),
    unheld,
    later,
    jobs,
    inTurn: { build: build("in-turn"), times: texture.inTurn },
    atOnce: { build: build("at-once"), times: texture.atOnce },
    moves,
    gaps: Arr.makeBy(moves.length, (index) => texture.gaps[index % texture.gaps.length] ?? 1),
    join: 1 + (texture.join % (moves.length - 1)),
    probe: (index) => build(`probe${index}`),
  };
};

/** The tag of the change a move makes, or none for a start of a build the host already has. */
export const changeFor = (
  move: HostMove,
): "HostRunning" | "HostEnded" | "HostCanceled" | undefined =>
  Match.value(move).pipe(
    Match.when({ kind: "start" }, (each) => (each.again ? undefined : ("HostRunning" as const))),
    Match.when({ kind: "end" }, () => "HostEnded" as const),
    Match.when({ kind: "cancel" }, () => "HostCanceled" as const),
    Match.exhaustive,
  );

// ---- a running build's time: the plan's classes (al) to (an)

/**
 * What H5 draws once. (al): 1 to 3 progress moves of a running build. (am): a gap of 0 to 50 ms before each move, so a read falls in a start's own
 * millisecond, in its second, or in a later one, and one move that first crosses into the next whole second. (an): a start of a running build again, after
 * at least 1 ms. Builds started: 2 to 4; builds ended: 0 to 2. The gaps stay short because a host that polls polls once each millisecond of a law's clock.
 */
export const runningHostTexture = Arbitrary.all({
  pool: text(HEX, 40, 40),
  ids: text(ID_CHARS, 40, 40),
  builds: between(2, 4),
  ends: between(0, 2),
  progress: between(1, 3),
  rolls: Arbitrary.array(between(0, 1_000_000), { minLength: 16, maxLength: 16 }),
  gaps: Arbitrary.array(between(0, 50), { minLength: 12, maxLength: 12 }),
  verdicts: Arbitrary.array(pick(verdicts), { minLength: 3, maxLength: 3 }),
});

type RunningHostTexture =
  typeof runningHostTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One move of a running scene: start a build (new, or one the host has), note progress on a running one, or end a running one. */
type RunningMove =
  | { readonly kind: "start"; readonly build: BuildId; readonly again: boolean }
  | { readonly kind: "progress"; readonly build: BuildId }
  | { readonly kind: "end"; readonly build: BuildId; readonly jobs: Report };

/** A running scene: the commit every build runs under, its jobs, the moves, the clock's move before each, and the probes. */
interface RunningScene {
  readonly held: ReadonlyArray<CommitId>;
  readonly commit: CommitId;
  readonly jobs: Arr.NonEmptyReadonlyArray<JobName>;
  readonly moves: ReadonlyArray<RunningMove>;
  /** How long the clock moves before each move, in milliseconds: 0 to 50, so some fall in one second and some cross it. */
  readonly gaps: ReadonlyArray<number>;
  /** The move before which the clock first moves to the next whole second, then by its gap: a progress move, so a running build is read in a later second. */
  readonly crossing: number;
  /** A fresh build id for each probe a law sends. */
  readonly probe: (index: number) => BuildId;
}

/**
 * The running scene a texture makes, walked against a model of which builds run: progress, a repeated start and an end only of a running build. Every
 * scene notes progress on a running build in a later whole second than the move before it (al, am), and starts a running build again after a gap of 1 ms
 * or more (an).
 */
export const runningHostScene = (texture: RunningHostTexture): RunningScene => {
  const commit = Arr.getUnsafe(commitsFrom(texture.pool, 1), 0);
  const build = (name: string) => asBuildId(buildText(`${texture.ids.slice(0, 20)}.${name}`));
  const jobs: Arr.NonEmptyReadonlyArray<JobName> = [toJob("check"), toJob("lint"), toJob("e2e.0")];
  const running = new Set<BuildId>();
  const moves: Array<RunningMove> = [];
  const gaps: Array<number> = [];
  let made = 0;
  let ended = 0;
  let progressed = 0;
  let crossing = -1;
  let roll = 0;
  const next = (): number => texture.rolls[roll++ % texture.rolls.length] ?? 0;
  const gap = (): number => texture.gaps[gaps.length % texture.gaps.length] ?? 0;
  const some = (): BuildId => Arr.getUnsafe([...running], next() % running.size);

  const push = (move: RunningMove, wait: number): void => {
    moves.push(move);
    gaps.push(wait);
  };

  const startNew = (): void => {
    const id = build(`b${made}`);
    made += 1;
    running.add(id);
    push({ kind: "start", build: id, again: false }, gap());
  };

  // (al), (am): progress on a running build; the first one in the next whole second, so it is read in a later second than its start.
  const progress = (): void => {
    if (progressed === 0) {
      crossing = moves.length;
    }

    push({ kind: "progress", build: some() }, gap());
    progressed += 1;
  };

  // (an): a start of a running build again, after time passed.
  const again = (): void => push({ kind: "start", build: some(), again: true }, Math.max(1, gap()));

  for (let index = 0; index < 8; index += 1) {
    const word = next() % 4;

    if (running.size === 0 || (word === 0 && made < texture.builds)) {
      startNew();
    } else if (word === 1 && progressed < texture.progress) {
      progress();
    } else if (word === 2 && ended < texture.ends && running.size > 1) {
      const id = some();
      const report = Object.fromEntries(
        jobs.map((job, at) => [job, Arr.getUnsafe(texture.verdicts, at)] as const),
      );
      running.delete(id);
      ended += 1;
      push({ kind: "end", build: id, jobs: decodeReport(report) }, gap());
    } else {
      again();
    }
  }

  while (made < 2) {
    startNew();
  }

  if (progressed === 0) {
    progress();
  }

  if (!moves.some((move) => move.kind === "start" && move.again)) {
    again();
  }

  return {
    held: [commit],
    commit,
    jobs,
    moves,
    gaps,
    crossing,
    probe: (index) => build(`probe${index}`),
  };
};
