// What a person who starts a build host is told, and what they can ask of its file without a project (ticket 4207). The runner is in memory. What
// is expected comes from the drawn case alone.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Context, Duration, Effect, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import { JobName } from "../Build.ts";
import {
  asBuildId,
  between,
  buildText,
  commitsFrom,
  HEX,
  ID_CHARS,
  pick,
  text,
} from "../BuildHost.test-support.ts";
import { BuildHost } from "../BuildHost.ts";
import { type Note, Trouble } from "../Builds.ts";
import { Start } from "../Slots.ts";
import * as Local from "./index.ts";
import { client, connect, exited, poll } from "./LocalBuildHost.test-support.ts";
import { ended, killable, memoryRunner, nameOf, refusal } from "./MemoryRunner.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 15, full: 150 }) } };
const tick = TestClock.adjust(poll);
const RETRY = Duration.seconds(30);
const FILE = "file:operator?mode=memory&cache=shared";
const JOB = JobName.make("lint");

const draw = { id: text(ID_CHARS, 1, 30), pool: text(HEX, 40, 100) };

const scene = Effect.fnUntraced(function* (input: { readonly id: string; readonly pool: string }) {
  const db = yield* connect(FILE);
  const commit = Arr.getUnsafe(commitsFrom(input.pool, 1), 0);
  const context = yield* Layer.build(client(db, new Set([commit])));
  const project = Context.get(context, BuildHost);
  const builds = Context.get(context, Local.Builds);
  const buildOf = (nth: number) => asBuildId(buildText(`${input.id}.${nth}`));
  const rows = (nth?: number) =>
    ["builds", "changes", "launches"].map((table) =>
      db
        .run(`SELECT * FROM ${table}`, [])
        .filter((row) => nth === undefined || (row["id"] ?? row["build"]) === buildOf(nth)),
    );
  return {
    buildOf,
    rows,
    /** What CI does before a build has a slot. */
    ask: (nth: number) =>
      project.ask?.(new Start({ build: buildOf(nth), commit, jobs: [JOB] })) ??
      Effect.die("a local host takes asks"),
    start: (nth: number) => project.start(buildOf(nth), commit, [JOB]),
    read: (nth: number) =>
      Effect.map(
        builds.read(new Start({ build: buildOf(nth), commit, jobs: [JOB] })),
        Option.getOrThrow,
      ),
    /** From a connection of its own, as the command of a person is. */
    cancel: (nth: number) =>
      Effect.flatMap(connect(FILE), (database) => Local.cancel({ database }, buildOf(nth))),
    serve: (runner: Local.JobRunner["Service"], tell?: Local.Tell) =>
      Effect.flatMap(connect(FILE), (database) =>
        killable(
          Local.serve({
            database,
            poll,
            commands: new Map([[JOB, ["lint"]]]),
            logBytes: 1024,
            logWait: Duration.seconds(1),
            retry: RETRY,
            ...(tell && { tell }),
          }).pipe(Effect.provideService(Local.JobRunner, runner)),
        ),
      ),
  };
});

/** Where a build stands when a person cancels it, and what the cancel does. The last word says what the refusal is for. */
const STANDS = {
  "never asked for": "unknown",
  "only asked for": "unknown",
  "not begun": "Done",
  "at a job": "Asked",
  ended: "ended",
  canceled: "canceled",
  "asked to end": "asked",
} as const;

// Plants: write the ask for any id; answer before the write; ask again for a build that was asked.
it.effect.prop(
  "C8 a person's cancel says what it did: it ends a build nobody took, asks the host for one it has, and writes nothing for any other",
  {
    ...draw,
    stands: Arbitrary.array(pick(["at a job", ...Object.keys(STANDS)] as (keyof typeof STANDS)[]), {
      minLength: 1,
      maxLength: 5,
    }),
    down: pick([true, false]),
  },
  ({ stands, down, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      const world = memoryRunner({ ending: () => ended(exited(0)), stubborn: true });
      const first = yield* project.serve(world.runner);
      for (const [nth, stand] of stands.entries()) {
        if (stand === "never asked for" || stand === "not begun" || stand === "canceled") continue;
        if (stand === "only asked for") {
          yield* project.ask(nth);
          continue;
        }
        yield* project.start(nth);
        yield* tick;
        yield* tick;
        if (stand === "ended") {
          const place = world.places.get(nameOf({ build: project.buildOf(nth), job: JOB }))!;
          place.state = ended(exited(0));
          yield* tick;
        }
      }
      yield* first.kill;
      for (const [nth, stand] of stands.entries()) {
        if (stand === "not begun" || stand === "canceled") yield* project.start(nth);
        if (stand === "canceled" || stand === "asked to end") yield* project.cancel(nth);
      }
      // A host takes each build that is there, so one that nobody took is only there while none runs.
      const up = !down && !stands.includes("not begun");
      if (up) yield* project.serve(world.runner);
      yield* tick;
      for (const [nth, stand] of stands.entries()) {
        const before = project.rows(nth);
        const others = project.rows().map((rows) => rows.length);
        const answer = yield* project.cancel(nth);
        // A host that runs has ended the asked one in the meantime.
        const expected = up && stand === "asked to end" ? "canceled" : STANDS[stand];
        if (expected === "Done" || expected === "Asked") {
          expect(answer, stand).toEqual({ _tag: expected });
          if (expected === "Done") {
            const { state, cancelAccount } = yield* project.read(nth);
            expect([state._tag, cancelAccount]).toEqual(["HostCanceled", undefined]);
          } else expect((yield* project.read(nth)).state._tag).toBe("HostRunning");
        } else {
          expect(answer, stand).toEqual({ _tag: "Refused", because: expected });
          expect(project.rows(nth), "nothing was written").toEqual(before);
          expect(project.rows().map((rows) => rows.length)).toEqual(others);
        }
      }
      if (!up) yield* project.serve(world.runner);
      yield* tick;
      // The keeper dies, so nothing of a job can run once its place is gone.
      world.restart();
      yield* tick;
      yield* TestClock.adjust(RETRY);
      for (const [nth, stand] of stands.entries())
        if (stand === "at a job" || stand === "asked to end")
          expect((yield* project.read(nth)).state._tag, "the host ends it").toBe("HostCanceled");
    }),
  check,
);

// Plants: tell every try; tell only the first of a build; tell nothing of a lost result.
it.effect.prop(
  "a host tells why a build does not go on when that changes, and not at each try",
  {
    ...draw,
    prepare: Arbitrary.array(pick(Trouble.literals), { maxLength: 4 }),
    run: Arbitrary.array(pick(Trouble.literals), { maxLength: 4 }),
    repeats: between(1, 3),
    lost: pick([true, false]),
  },
  ({ prepare, run, repeats, lost, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      const left = {
        "before prepare": prepare.flatMap((reason) => Arr.makeBy(repeats, () => reason)),
        "before run": run.flatMap((reason) => Arr.makeBy(repeats, () => reason)),
      };
      const tries = left["before prepare"].length + left["before run"].length;
      const world = memoryRunner({
        ending: () => ended(exited(0)),
        around: (moment) =>
          Effect.suspend(() => {
            const reason =
              moment === "before prepare" || moment === "before run"
                ? left[moment].shift()
                : undefined;
            return reason ? refusal(reason) : Effect.void;
          }),
      });
      const told: Array<readonly [string, Note]> = [];
      yield* project.serve(world.runner, {
        ready: Effect.void,
        note: (build, note) => Effect.sync(() => void told.push([build, note])),
      });
      yield* project.start(0);
      yield* tick;
      for (let i = 0; i < tries; i++) yield* TestClock.adjust(RETRY);
      yield* tick;
      expect(world.starts.get(nameOf({ build: project.buildOf(0), job: JOB }))).toBe(1);
      if (lost) world.restart();
      yield* tick;
      yield* tick;
      const reasons = Arr.dedupeAdjacent([...prepare, ...run]);
      expect(told).toEqual(
        [
          ...reasons.map((reason): Note => ({ _tag: "NotStarted", job: JOB, reason })),
          ...(lost ? [{ _tag: "ResultLost", job: JOB } as const] : []),
        ].map((note) => [project.buildOf(0), note]),
      );
    }),
  check,
);

// Plant: remember a note that is gone, and so tell the same one no second time.
it.effect.prop(
  "a trouble that comes back is told again",
  { ...draw, times: between(1, 3), reason: pick(Trouble.literals) },
  ({ times, reason, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      let silent = false;
      const world = memoryRunner({
        ending: () => ended(exited(0)),
        stubborn: true,
        around: (moment) =>
          Effect.suspend(() =>
            silent && moment === "before look" ? refusal(reason) : Effect.void,
          ),
      });
      const told: Note[] = [];
      yield* project.serve(world.runner, {
        ready: Effect.void,
        note: (_, note) => Effect.sync(() => void told.push(note)),
      });
      yield* project.start(0);
      yield* tick;
      yield* tick;
      for (let i = 0; i < times; i++) {
        silent = true;
        yield* TestClock.adjust(RETRY);
        yield* tick;
        yield* tick;
        silent = false;
        yield* tick;
        yield* tick;
      }
      expect(told).toEqual(Arr.makeBy(times, () => ({ _tag: "NoAnswer", job: JOB, reason })));
    }),
  check,
);

// Plant: tell it before the host took the file.
it.effect("a host says that it is ready once, when the file is its own and before any job", () =>
  Effect.gen(function* () {
    const project = yield* scene({ id: "one", pool: "a".repeat(40) });
    const world = memoryRunner({ ending: () => ended(exited(0)) });
    const { commands } = yield* Local.history({ database: yield* connect(FILE) });
    yield* project.start(0);
    const seen: unknown[] = [];
    yield* project.serve(world.runner, {
      ready: Effect.gen(function* () {
        seen.push([
          Option.isSome(yield* Effect.orDie(commands)),
          world.calls.filter(({ step }) => step !== "left").length,
        ]);
      }),
      note: () => Effect.void,
    });
    yield* tick;
    yield* tick;
    expect(seen).toEqual([[true, 0]]);
    expect(world.starts.size).toBe(1);
  }),
);

const LEFT = ["runs", "silent", "ended", "cannot be made", "cannot start", "lost", "new"] as const;
// Plants: count every open build; count every saved start; leave out a job whose tool does not answer.
it.effect.prop(
  "a stopped host leaves the jobs that run, and its file names those and no other",
  { ...draw, left: Arbitrary.array(pick(LEFT), { maxLength: 6 }) },
  ({ left, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      const kindOf = (build: string) =>
        left[left.findIndex((_, nth) => project.buildOf(nth) === build)];
      const world = memoryRunner({
        ending: () => ended(exited(0)),
        around: (moment, key) =>
          Effect.suspend(() => {
            const kind = key && kindOf(key.build);
            return (moment === "before prepare" && kind === "cannot be made") ||
              (moment === "before run" && kind === "cannot start") ||
              (moment === "before look" &&
                kind === "silent" &&
                key &&
                world.starts.has(nameOf(key)))
              ? refusal("failed")
              : Effect.void;
          }),
      });
      const host = yield* project.serve(world.runner);
      for (const [nth, kind] of left.entries()) if (kind !== "new") yield* project.start(nth);
      yield* tick;
      yield* tick;
      for (const place of world.places.values()) {
        const kind = kindOf(place.key.build);
        if (kind === "ended") place.state = ended(exited(0));
        if (kind === "lost") delete place.start;
      }
      yield* tick;
      // Long enough for a host to say that the tool does not answer. Such a job may well go on.
      yield* TestClock.adjust(RETRY);
      yield* tick;
      yield* host.kill;
      for (const [nth, kind] of left.entries()) if (kind === "new") yield* project.start(nth);
      const found = yield* Local.running({ database: yield* connect(FILE) });
      expect(found.map(nameOf).toSorted()).toEqual(
        left
          .flatMap((kind, nth) =>
            kind === "runs" || kind === "silent"
              ? [nameOf({ build: project.buildOf(nth), job: JOB })]
              : [],
          )
          .toSorted(),
      );
      expect(host.fiber.pollUnsafe()).toBeDefined();
    }),
  check,
);
