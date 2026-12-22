// Ticket 2014, kalfa/config (new work): CU3 and CU4 of the approved plan (.kalfa/quests/kalfa-config-cleanup-PLAN.md), moved
// to `FileSystem.remove` by ticket 3234 (.kalfa/quests/3200-config-npm-PLAN.md, slice 1). CU1 and CU2
// (SettingGroup.cleanup.test.ts) run on the writable stand-in in MemoryFiles.test-support.ts, so these two check it against a
// real temp folder through NodeServices, whose `remove` without `recursive` is one `rmdir` on a folder: the same failed set,
// the same race and the same calls must leave the same disk and give the same answers on both, and each must leave what CU1
// and CU2 say. They write to a temp folder, so they are integration laws and run in main's full run, never narrowly on the
// laptop. No stand-in will do: their one job is to check Node's real `remove` against the stand-in.
//
// CU3 is a property: each run draws the disk laws' draw, and on a fresh temp folder per case runs each turn of the race and
// each of three arrivals of CU1 (a lock, a file of another name, nothing), with the fault drawn in turn so every fault is
// reached, on the real folder and then in memory. CU4 is a scenario: six fixed calls, then the same six in memory.
//
// Plants, each run once and never kept. CU3, in internal/disk.ts: call `fs.remove(path, { recursive: true })` in `unmake`: a
// lock that arrives or that B holds is deleted on the real folder, red. CU4, in MemoryFiles.test-support.ts: fail every
// folder `BadResource` without `recursive`, as before effect 4.2: the first answer differs, red; answer `NotFound` with
// `force` too: the fifth differs, red; take a folder that holds anything away: the second differs, red.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, FileSystem } from "effect";

import * as MemoryFiles from "./MemoryFiles.test-support.ts";
import {
  type Arrival,
  cleanup,
  CleanupDraw,
  FAULTS,
  type Fault,
  holdsCleanup,
  holdsRace,
  race,
  sceneFor,
  shown,
  survey,
  type Turn,
  TURNS,
} from "./SettingGroup.cleanup.test-support.ts";
import { Reach } from "./SettingGroup.edit.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 5, full: 20 }), size: 100 } };

/** The three arrivals of CU1 that CU3 runs on a real folder: a lock, a file of another name, and nothing. */
const ARRIVALS: ReadonlyArray<Arrival> = ["lock", "other", "none"];

// ---------------------------------------------------------------------------------------------
// CU3, the race on a real disk
// ---------------------------------------------------------------------------------------------

/** A real temp folder under its real name, as a disk to run a case on, and the same case's names in memory. */
const disks = Effect.fnUntraced(function* (draw: CleanupDraw) {
  const fs = yield* FileSystem.FileSystem;
  const temp = yield* fs.makeTempDirectoryScoped({ prefix: "kalfa-config-cleanup-" });
  // A program that follows links names the real folder, which is not the temp folder's own name on every disk.
  const root = yield* fs.realPath(temp);

  return {
    real: { fileSystem: fs } satisfies MemoryFiles.Platform,
    scene: sceneFor(draw, "repo", root),
    stand: sceneFor(draw, "repo", ""),
  };
});

/** One turn of the race, on a real folder and in memory: the same answers, calls and disk, and what CU2 says. */
const turned = (draw: CleanupDraw, fault: Fault, turn: Turn) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { real, scene, stand } = yield* disks(draw);
      const alone = yield* cleanup(MemoryFiles.writable(), stand, fault, "none");
      const label = `repo ${fault} ${turn}`;
      const onDisk = yield* race(real, scene, fault, turn);
      const inMemory = yield* race(MemoryFiles.writable(), stand, fault, turn);

      yield* holdsRace(onDisk, alone.answer, scene, turn, `${label}, the temp folder`);
      yield* holdsRace(inMemory, alone.answer, stand, turn, `${label}, in memory`);

      expect(shown(onDisk.a), `${label}: A's answer, memory against the disk`).toEqual(
        shown(inMemory.a),
      );
      expect(shown(onDisk.b), `${label}: B's answer, memory against the disk`).toEqual(
        shown(inMemory.b),
      );
      expect(onDisk.order, `${label}: the calls, memory against the disk`).toEqual(inMemory.order);
      expect(onDisk.between, `${label}: between the writers, memory against the disk`).toEqual(
        inMemory.between,
      );
      expect(onDisk.after, `${label}: the disk after, memory against the disk`).toEqual(
        inMemory.after,
      );
    }),
  );

/** One arrival of CU1, on a real folder and in memory: the same answer, calls and disk, and what CU1 says. */
const arrived = (draw: CleanupDraw, fault: Fault, arrival: Arrival) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { real, scene, stand } = yield* disks(draw);
      const alone = yield* cleanup(MemoryFiles.writable(), stand, fault, "none");
      const label = `repo ${fault} ${arrival}`;
      const onDisk = yield* cleanup(real, scene, fault, arrival);
      const inMemory = yield* cleanup(MemoryFiles.writable(), stand, fault, arrival);

      holdsCleanup(onDisk, alone.answer, scene, arrival, `${label}, the temp folder`);
      holdsCleanup(inMemory, alone.answer, stand, arrival, `${label}, in memory`);

      expect(shown(onDisk.answer), `${label}: the answer, memory against the disk`).toEqual(
        shown(inMemory.answer),
      );
      expect(onDisk.order, `${label}: the calls, memory against the disk`).toEqual(inMemory.order);
      expect(onDisk.after, `${label}: the disk after, memory against the disk`).toEqual(
        inMemory.after,
      );
    }),
  );

// Each case is on a disk of its own, and the fault is turned in the order of the cases, so each run reaches each fault.
it.live.prop(
  "CU3 the race on a real disk: a failed set's clean-up and two writers in a forced order leave the same files, folders, answers and calls on a real temp folder as in memory, and what CU1 and CU2 say",
  CleanupDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const reach = new Reach<string>([
        "u:repo",
        ...FAULTS.map((fault) => `f:${fault}`),
        ...TURNS.map((turn) => `t:${turn}`),
        ...ARRIVALS.map((arrival) => `a:${arrival}`),
      ]);

      const faultFor = (n: number) => FAULTS[(n + draw.disk.turn) % FAULTS.length] ?? "create";

      for (const [n, turn] of TURNS.entries()) {
        yield* turned(draw, faultFor(n), turn);
        reach.mark("u:repo", `f:${faultFor(n)}`, `t:${turn}`);
      }

      for (const [n, arrival] of ARRIVALS.entries()) {
        yield* arrived(draw, faultFor(n + TURNS.length), arrival);
        reach.mark("u:repo", `f:${faultFor(n + TURNS.length)}`, `a:${arrival}`);
      }

      reach.done();
    }).pipe(Effect.provide(NodeServices.layer)),
  check,
);

// ---------------------------------------------------------------------------------------------
// CU4, the stand-in's `remove` is Node's
// ---------------------------------------------------------------------------------------------

/** Five folders and files under `root`, made with file system calls only, so a real folder and the stand-in are made the same way. */
const setUp = Effect.fnUntraced(function* (fs: FileSystem.FileSystem, root: string) {
  yield* fs.makeDirectory(`${root}/empty`, { recursive: true });
  yield* fs.makeDirectory(`${root}/full`, { recursive: true });
  yield* fs.writeFileString(`${root}/full/inside.txt`, "inside");
  yield* fs.makeDirectory(`${root}/nested/inner`, { recursive: true });
  yield* fs.writeFileString(`${root}/plain.txt`, "plain");
});

/**
 * The six calls, in order, none `recursive`: an empty folder, a folder with a file, a folder with an empty folder, a missing
 * path, the same with `force`, a file.
 */
const CALLS = [
  { path: "/empty" },
  { path: "/full" },
  { path: "/nested" },
  { path: "/gone" },
  { path: "/gone", force: true },
  { path: "/plain.txt" },
] as const;

const play = Effect.fnUntraced(function* (fs: FileSystem.FileSystem, root: string) {
  yield* setUp(fs, root);

  const answers: Array<string> = [];

  for (const { path, ...options } of CALLS) {
    answers.push(
      yield* fs.remove(`${root}${path}`, options).pipe(
        Effect.match({
          onFailure: (error) => `fails ${error.reason._tag}`,
          onSuccess: () => "removed",
        }),
      ),
    );
  }

  return { answers, left: yield* survey(fs, root) };
});

// scenario: six fixed calls on a temp folder, then the same six in memory (the reason label `fabrika/law-shape` takes for a
// check of a stand-in against the real thing).
it.effect(
  "CU4 scenario: on a real temp folder and in memory, `remove` without `recursive` gives the same six answers and leaves the same entries: an empty folder goes, a folder with anything in it fails `DirectoryNotEmpty` and stays, a missing path fails `NotFound` unless `force`, a file goes",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "kalfa-config-cleanup-" });
      const root = yield* fs.realPath(temp);
      const real = yield* play(fs, root);
      const memory = yield* play(MemoryFiles.writable().fileSystem, "");

      const wanted = {
        answers: [
          "removed",
          "fails DirectoryNotEmpty",
          "fails DirectoryNotEmpty",
          "fails NotFound",
          "removed",
          "removed",
        ],
        left: {
          files: { "/full/inside.txt": "inside" },
          folders: ["/full", "/nested", "/nested/inner"],
        },
      };

      expect(real, "the temp folder").toEqual(wanted);
      expect(memory, "in memory").toEqual(wanted);
      expect(memory, "memory against the disk").toEqual(real);
    }).pipe(Effect.provide(NodeServices.layer)),
);
