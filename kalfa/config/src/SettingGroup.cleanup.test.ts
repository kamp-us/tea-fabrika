// Ticket 2014, kalfa/config (new work): CU1 and CU2 of the approved plan (.kalfa/quests/kalfa-config-cleanup-PLAN.md), for the
// folder a failed `SettingGroup.set` takes away again (internal/disk.ts). Written before the code. CU3 and CU4, which run on a
// real temp folder, are in SettingGroup.cleanup.integration.test.ts, and CU5 is the disk laws and the command's laws, unchanged.
//
// What a failed set does with the `.<app>/` folder it made, as these laws hold it to:
// - It takes the folder away only while the folder is empty, in one call (`FileSystem.remove` without `recursive`, one
//   `rmdir` on Node, which the system refuses for a folder that holds anything). A lock, a finished file, a file of another
//   name or a folder that another writer has put in it since stays, and the folder with it (ticket 3234).
// - A removal that leaves the folder (not empty, either POSIX code, or already gone) is no failure. Only an actual removal
//   refusal logs that the folder was not removed, once at Warn. The set still fails with its own first error, as it fails
//   alone.
//
// CU1 draws one writer and puts what arrives in its folder just before its clean-up. CU2 draws two writers on one disk, in a
// forced order (no sleep, no clock: three `Deferred`s), and holds B to finish whole whatever A's clean-up does. Both run on the
// stand-in in MemoryFiles.test-support.ts, the same race that CU3 runs on a real folder. Each law names its plant: break one
// thing in the code, run the law, see it red, undo it.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Effect, PlatformError } from "effect";

import { Setting, SettingGroup } from "./index.ts";
import * as MemoryFiles from "./MemoryFiles.test-support.ts";
import {
  ARRIVALS,
  cleanup,
  CleanupDraw,
  FAULTS,
  holdsCleanup,
  holdsRace,
  race,
  SITES,
  sceneFor,
  setOn,
  shown,
  TURNS,
} from "./SettingGroup.cleanup.test-support.ts";
import { type Answer, names, placeFor, run } from "./SettingGroup.disk.test-support.ts";
import {
  doSet,
  filePlace,
  mustText,
  Reach,
  targetSetting,
  valued,
} from "./SettingGroup.edit.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

// ---------------------------------------------------------------------------------------------
// CU1, a failed set's clean-up leaves what another writer put in the folder
// ---------------------------------------------------------------------------------------------

// Plants, each run once and never kept, in internal/disk.ts. Ticket 3234: call `fs.remove(path, { recursive: true })` in
// `unmake`: (l), (f), (o) and (d) lose the entry, red; take `DirectoryNotEmpty` out of the answers that mean left: a lock
// that arrives logs the warning, red; take `NotFound` out: `gone` logs it, red. Ticket 2014's `unmake` (list, then remove
// with `recursive: true`): (l), (f), (o) and (d) lose the entry, red. Decide the folder is empty while leaving out names that end `.lock`: (l) is lost,
// red; leave out the file's own name: (f) is lost, red; keep the folder only when it holds the lock or the file: (o) is lost,
// red; count only plain files (`readDirectoryEntries`, `type === "File"`): (d) is lost, red. Drop `unmake`: with (n) the
// folder is left, red. Skip the clean-up when the lock was never taken: with (c) and (n) the folder is left, red. On a refused
// lock write, remove the folder with `recursive: true` inside `replace`: (w) loses the entry, red; the same on a refused
// rename: (r), red. Log "left" at `Warn`: the line shows, red. For the refused removal: set the options of `Effect.ignore` in
// `unmake` to `{}`: no line is logged, red; replace `Effect.ignore({...})` by `Effect.orDie`: the set dies and no longer fails
// as it fails alone, red. Ticket 2370: change `log: "Warn"` to `log: "Debug"` in `unmake` alone: the matching event has the
// wrong level, red.
it.effect.prop(
  "CU1 a failed set's clean-up leaves what another writer put in the folder: for each place, each fault and each arrival, the folder stays with what arrived and the set fails as it fails with nothing arriving, and only a refused removal logs that the folder was not removed, once at Warn",
  CleanupDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const reach = new Reach<string>([
        ...SITES.map((site) => `u:${site}`),
        ...FAULTS.map((fault) => `f:${fault}`),
        ...ARRIVALS.map((arrival) => `a:${arrival}`),
      ]);

      for (const site of SITES) {
        const scene = sceneFor(draw, site, "");

        for (const fault of FAULTS) {
          const none = yield* cleanup(MemoryFiles.writable(), scene, fault, "none");

          for (const arrival of ARRIVALS) {
            const found =
              arrival === "none"
                ? none
                : yield* cleanup(MemoryFiles.writable(), scene, fault, arrival);

            holdsCleanup(found, none.answer, scene, arrival, `${site} ${fault} ${arrival}`);
            reach.mark(`u:${site}`, `f:${fault}`, `a:${arrival}`);
          }
        }
      }

      reach.done();
    }),
  check,
);

// ---------------------------------------------------------------------------------------------
// CU2, two writers, in a forced order
// ---------------------------------------------------------------------------------------------

// Plants, each run once and never kept. Today's `unmake`: (i) deletes B's lock, so B's rename fails `NotFound` and B fails, red.
// Keep the folder only when it holds the file: (i) loses B's lock, red; keep it only when it holds a `.lock`: (j) loses B's
// file, red. Drop `unmake`: A never reaches its removal, red. A removal that leaves the folder (`unmake` that never calls
// `fs.remove`): for turn (a) the folder is still there between the writers, red. Take the gate out of `race` (B's hook does
// not wait for `aDone`): B is not held when A's removal ends, so the held check fails, red.
it.live.prop(
  "CU2 two writers, in a forced order: A fails and B, whose folder A may not take away, finishes with its own text, whether B holds its lock, has finished or starts after A has ended",
  CleanupDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const reach = new Reach<string>([
        ...SITES.map((site) => `u:${site}`),
        ...FAULTS.map((fault) => `f:${fault}`),
        ...TURNS.map((turn) => `t:${turn}`),
      ]);

      for (const site of SITES) {
        const scene = sceneFor(draw, site, "");

        for (const fault of FAULTS) {
          const alone = yield* cleanup(MemoryFiles.writable(), scene, fault, "none");

          for (const turn of TURNS) {
            const found = yield* race(MemoryFiles.writable(), scene, fault, turn);

            yield* holdsRace(found, alone.answer, scene, turn, `${site} ${fault} ${turn}`);
            reach.mark(`u:${site}`, `f:${fault}`, `t:${turn}`);
          }
        }
      }

      reach.done();
    }),
  check,
);

// CL1–CL4 (#2363): only a set whose unowned, allowed lock parent vanished can try again.
type Scene = ReturnType<typeof sceneFor>;
type Raced = Effect.Success<ReturnType<typeof race>>;

const bSteps = (found: Raced) =>
  found.order.filter(({ writer }) => writer === "b").map(({ step }) => step);
const wx = (step: MemoryFiles.Step) => step.method === "writeFileString" && step.flag === "wx";
const stepName = (step: MemoryFiles.Step) => (wx(step) ? "wx" : step.method);

const holdsRecovered = Effect.fnUntraced(function* (scene: Scene, fault: (typeof FAULTS)[number]) {
  const label = `${scene.site} ${scene.repo} ${fault}`;
  const alone = yield* cleanup(MemoryFiles.writable(), scene, fault, "none");
  const found = yield* race(MemoryFiles.writable(), scene, fault, "pre-lock");
  const wanted = mustText(yield* doSet(scene.group, "", scene.file, scene.setting, scene.values.b));

  expect(found.held, `${label}: B waits at its first wx`).toBe(true);
  expect(
    found.recovery.slice(0, 3),
    `${label}: A removes the folder before B's wx answers NotFound`,
  ).toEqual(lostFolder);
  expect(shown(found.b), `${label}: B recovers`).toEqual(["done"]);
  expect(found.recovery.slice(3), `${label}: mkdir then one more wx`).toEqual([
    ["makeDirectory", "done"],
    ["wx", "done"],
  ]);
  expect(shown(found.a), `${label}: A's own error`).toEqual(shown(alone.answer));
  expect(
    bSteps(found),
    `${label}: one path resolution, one locked edit and one publication`,
  ).toEqual([
    { method: "realPath", path: scene.path },
    { method: "makeDirectory", path: scene.dir },
    { method: "writeFileString", path: scene.lock, flag: "wx" },
    { method: "makeDirectory", path: scene.dir },
    { method: "writeFileString", path: scene.lock, flag: "wx" },
    { method: "readFileString", path: scene.path },
    { method: "writeFileString", path: scene.lock, flag: "w" },
    { method: "rename", path: scene.lock },
  ]);
  const absolute = (path: string) => (path.startsWith("/") ? path : `/${path}`);

  expect(found.after, `${label}: only B's file and its folder remain`).toEqual({
    files: { [absolute(scene.path)]: wanted },
    folders: [...found.before.folders, absolute(scene.dir)].sort(),
  });
  expect(found.bLogs, `${label}: the completed recovery logs no failure`).toEqual([]);
  expect(
    found.bSpans.map((span) => [span.name, Object.fromEntries(span.attributes), span.events]),
  ).toEqual([
    [
      "config.set",
      {
        "kalfa.config.app": scene.group.app,
        "kalfa.config.setting": scene.setting.name,
        "kalfa.config.file": scene.file,
        "kalfa.config.changed": true,
      },
      [],
    ],
  ]);
});

it.live.prop(
  "CL1 the first lost folder is made again",
  CleanupDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const reach = new Reach(SITES.flatMap((site) => FAULTS.map((fault) => `${site}:${fault}`)));

      for (const site of SITES) {
        const scene = sceneFor(draw, site, "");

        for (const fault of FAULTS) {
          yield* holdsRecovered(scene, fault);
          reach.mark(`${site}:${fault}`);
        }
      }

      yield* holdsRecovered(sceneFor(draw, "repo", "", true), "write");
      reach.done();
    }),
  check,
);

const lostFolder = [
  ["makeDirectory", "AlreadyExists"],
  ["remove", "done"],
  ["wx", "NotFound"],
];

const refusalAt = (step: string, path: string, tag: PlatformError.SystemErrorTag) =>
  // oxlint-disable-next-line fabrika/no-hand-tag -- edge: Effect PlatformError requires its own system error tag
  PlatformError.systemError({
    _tag: tag,
    module: "FileSystem",
    method: step === "wx" ? "writeFileString" : step,
    pathOrDescriptor: path,
  });

const FINAL_CUTS = ["wx", "writeFileString", "rename"] as const;
const OWNED_ARRIVALS = ["none", "sibling", "refused"] as const;
const RETRY_ENDS = ["held", "unowned", "existing", "exhausted", "mkdir"] as const;
type RetryEnd = (typeof RETRY_ENDS)[number];
type RetryCase = RetryEnd | (typeof FINAL_CUTS)[number];

const tryAgain = Effect.fnUntraced(function* (
  scene: Scene,
  draw: CleanupDraw,
  cut: RetryCase,
  arrival: (typeof OWNED_ARRIVALS)[number] = "none",
) {
  const base = MemoryFiles.writable();
  const fs = base.fileSystem;
  const drawn = valued(draw)[0];

  if (drawn === undefined) {
    throw new Error("the disk draw needs an existing setting");
  }

  const text = drawn.located.text;
  const { app } = scene.group;
  const settings: ReadonlyArray<Setting.Any> = [scene.setting, targetSetting(drawn)];
  const peer = { ...scene, group: SettingGroup.make(app, ...settings) };
  const putText = cut === "held" || cut === "existing";
  const putFolder = putText || cut === "unowned" || cut === "exhausted";
  const files = {
    ...(putText ? { [scene.path]: text } : {}),
    ...(cut === "held" ? { [scene.lock]: draw.disk.lock } : {}),
  };
  const finalStep =
    cut === "mkdir" ? "makeDirectory" : cut === "rename" || cut === "writeFileString" ? cut : "wx";
  const finalPath = finalStep === "makeDirectory" ? scene.dir : scene.lock;
  const failure = refusalAt(
    finalStep,
    finalPath,
    cut === "wx" || cut === "unowned"
      ? draw.disk.create
      : cut === "mkdir"
        ? draw.disk.read
        : "NotFound",
  );
  const refuse = (step: MemoryFiles.Step) =>
    cut !== "held" && cut !== "existing" && step.path === finalPath && stepName(step) === finalStep
      ? Effect.fail(failure)
      : Effect.void;
  let creates = 0;

  const found = yield* race(base, peer, "write", "pre-lock", (step) =>
    Effect.suspend(() => {
      if (wx(step)) {
        creates++;
      }

      if (creates === 1 && step.method === "makeDirectory") {
        if (cut === "mkdir") {
          return refuse(step);
        }

        if (putFolder) {
          return Effect.gen(function* () {
            yield* fs.makeDirectory(scene.dir);

            for (const [path, bytes] of Object.entries(files)) {
              yield* fs.writeFileString(path, bytes);
            }
          });
        }
      }

      if (creates === 2 && step.method === "remove" && step.path === scene.dir) {
        if (arrival === "sibling") {
          return fs.writeFileString(scene.other, scene.text);
        }

        if (arrival === "refused") {
          return Effect.fail(scene.refused);
        }
      }

      return creates === 2 ? refuse(step) : Effect.void;
    }),
  );

  // On a fresh attempt, the same final operation fails without a lost folder. For exhausted wx,
  // start without the folder so the fresh set owns it and the injected NotFound is not retryable.
  const parent = scene.site === "repo" ? scene.repo : scene.env.HOME;
  const freshDisk = MemoryFiles.writable({
    folders: [putFolder && cut !== "exhausted" ? scene.dir : parent],
    files,
  });
  const fresh = yield* setOn(peer, MemoryFiles.hooked(freshDisk, refuse), scene.values.b);

  return { found, fresh, peer, text, files, putFolder };
});

const recoveryPrefix = ["realPath", "makeDirectory", "wx", "makeDirectory"];

const sameFailure = (actual: Answer, fresh: Answer, path: string) => {
  expect(actual._tag).toBe("failed");
  expect(fresh._tag).toBe("failed");

  if (actual._tag === "failed" && fresh._tag === "failed") {
    const { printed, ...data } = actual;
    const { printed: freshPrinted, ...freshData } = fresh;

    expect(data).toEqual(freshData);
    expect(printed).not.toContain(path);
    expect(freshPrinted).not.toContain(path);
    expect(printed).toContain("<redacted>");
  }
};

it.live.prop(
  "CL2 only the owner cleans up the second attempt",
  CleanupDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const owned = FINAL_CUTS.flatMap((cut) =>
        OWNED_ARRIVALS.map((arrival) => ({ cut, arrival })),
      );
      const unowned = (["held", "unowned", "existing"] as const).map((cut) => ({
        cut,
        arrival: "none" as const,
      }));
      const cases = [...owned, ...unowned];
      const reach = new Reach(
        SITES.flatMap((site) => cases.map(({ cut, arrival }) => `${site}:${cut}:${arrival}`)),
      );

      for (const site of SITES) {
        const scene = sceneFor(draw, site, "");

        for (const { cut, arrival } of cases) {
          const label = `${site}:${cut}:${arrival}` as const;
          const { found, fresh, peer, text, files, putFolder } = yield* tryAgain(
            scene,
            draw,
            cut,
            arrival,
          );
          const order = bSteps(found).map(stepName);

          expect(found.recovery[3], `${label}: second mkdir establishes ownership`).toEqual(
            putFolder ? ["makeDirectory", "AlreadyExists"] : ["makeDirectory", "done"],
          );

          if (cut === "existing") {
            expect(shown(found.b), `${label}: B finishes in the peer's folder`).toEqual(["done"]);
            expect(order).toEqual([
              ...recoveryPrefix,
              "wx",
              "readFileString",
              "writeFileString",
              "rename",
            ]);
            expect(found.after.files).toEqual({
              [scene.path]: mustText(
                yield* doSet(peer.group, text, scene.file, scene.setting, scene.values.b),
              ),
            });
          } else {
            sameFailure(found.b, fresh.answer, scene.dir);

            if (cut === "held") {
              expect(names(found.b, `${scene.name}.lock`)).toBe(true);
            }

            const use =
              cut === "writeFileString" || cut === "rename"
                ? [
                    "readFileString",
                    "writeFileString",
                    ...(cut === "rename" ? ["rename"] : []),
                    "remove",
                  ]
                : [];

            expect(order, `${label}: release only what B acquired, lock before folder`).toEqual([
              ...recoveryPrefix,
              "wx",
              ...use,
              ...(putFolder ? [] : ["remove"]),
            ]);
            expect(found.after.files).toEqual(
              arrival === "sibling" ? { [scene.other]: scene.text } : files,
            );
          }

          expect(found.after.folders).toEqual(
            [
              ...found.before.folders,
              ...(putFolder || arrival !== "none" ? [scene.dir] : []),
            ].sort(),
          );
          expect(found.bLogs.map(({ level }) => level)).toEqual(
            arrival === "refused" ? ["WARN"] : [],
          );
          reach.mark(label);
        }
      }

      reach.done();
    }),
  check,
);

it.live.prop(
  "CL3 a retry ends at its own result",
  CleanupDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const cuts = [...FINAL_CUTS, ...RETRY_ENDS.filter((end) => end !== "existing")];
      const reach = new Reach(SITES.flatMap((site) => cuts.map((cut) => `${site}:${cut}`)));

      for (const site of SITES) {
        const scene = sceneFor(draw, site, "");

        for (const cut of cuts) {
          const label = `${site}:${cut}` as const;
          const { found, fresh } = yield* tryAgain(scene, draw, cut);

          expect(found.recovery.slice(0, 3), `${label}: the first loss`).toEqual(lostFolder);
          expect(
            found.recovery.slice(3).map(([method]) => method),
            `${label}: the retry is bounded`,
          ).toEqual(cut === "mkdir" ? ["makeDirectory"] : ["makeDirectory", "wx"]);
          sameFailure(found.b, fresh.answer, scene.dir);

          if (cut === "writeFileString" || cut === "rename") {
            const uses = bSteps(found)
              .filter((step) => !wx(step))
              .map(stepName)
              .filter(
                (step) =>
                  step === "readFileString" || step === "writeFileString" || step === "rename",
              );

            expect(uses, `${label}: the locked edit is not replayed`).toEqual([
              "readFileString",
              "writeFileString",
              ...(cut === "rename" ? ["rename"] : []),
            ]);
          }

          if (cut === "exhausted") {
            expect(
              found.recovery.slice(3),
              `${label}: the peer owns the folder and B never takes the lock`,
            ).toEqual([
              ["makeDirectory", "AlreadyExists"],
              ["wx", "NotFound"],
            ]);
            expect(
              bSteps(found).map(stepName),
              `${label}: B cleans up neither a lock nor the folder`,
            ).toEqual([...recoveryPrefix, "wx"]);
            expect(found.after, `${label}: the peer's empty folder remains`).toEqual({
              files: found.before.files,
              folders: [...found.before.folders, scene.dir].sort(),
            });

            if (found.b._tag === "failed") {
              expect(found.b.message).toContain("its folder is not there");
            }
          }

          reach.mark(label);
        }
      }

      reach.done();
    }),
  check,
);

it.live.prop(
  "CL4 nothing else enters recovery",
  CleanupDraw.fields,
  (draw) =>
    Effect.gen(function* () {
      const { app } = draw;
      const explicit = placeFor(app, "demo-home", draw.disk.moved);
      const noHome = placeFor(app, "no-home", draw.disk.moved);
      const cases = [
        "held",
        "refused",
        "owned",
        "explicit",
        "linked",
        "remove",
        "scope",
        "no-file",
        "no-home",
        "no-home-remove",
        "no-parent",
      ] as const;
      const reach = new Reach(SITES.flatMap((site) => cases.map((kind) => `${site}:${kind}`)));

      for (const site of SITES) {
        const scene = sceneFor(draw, site, "");
        const allowed = {
          ...placeFor(app, site, draw.disk.moved),
          dir: scene.dir,
          path: scene.path,
          env: scene.env,
        };
        const parent = site === "repo" ? scene.repo : scene.env.HOME;
        const target = `/dots/${draw.disk.dots}/${app}.toml`;
        const scoped = scene.setting.pipe(Setting.files([scene.file === "repo" ? "user" : "repo"]));
        const settings: ReadonlyArray<Setting.Any> = [scoped];

        for (const kind of cases) {
          const label = `${site}:${kind}` as const;
          const place =
            kind === "explicit"
              ? explicit
              : kind === "no-home" || kind === "no-home-remove"
                ? noHome
                : allowed;
          const lock = kind === "linked" ? `${target}.lock` : `${place.path}.lock`;
          const faults =
            kind === "refused" || kind === "owned" || kind === "linked"
              ? [
                  {
                    method: "writeFileString" as const,
                    path: lock,
                    flag: "wx" as const,
                    error: refusalAt(
                      "wx",
                      lock,
                      kind === "refused" ? draw.disk.create : "NotFound",
                    ),
                  },
                ]
              : [];
          const remove =
            kind === "remove" ||
            kind === "scope" ||
            kind === "no-file" ||
            kind === "no-home-remove";
          const found = yield* run({
            group: kind === "scope" ? SettingGroup.make(app, ...settings) : scene.group,
            setting: kind === "scope" ? scoped : scene.setting,
            place,
            seed: {
              folders:
                kind === "held" || kind === "refused" || kind === "no-file"
                  ? [scene.dir]
                  : kind === "no-parent"
                    ? []
                    : [parent],
              files:
                kind === "held"
                  ? { [scene.lock]: draw.disk.lock }
                  : kind === "linked"
                    ? { [target]: scene.text }
                    : {},
              links: kind === "linked" ? { [scene.path]: target } : {},
              faults,
            },
            op: remove ? { kind: "remove" } : { kind: "set", value: scene.values.b },
          });
          const noPath = place.path === undefined;
          const mkdir = !remove && !noPath && kind !== "explicit";
          const expectedWx = !noPath && kind !== "no-parent";

          expect(found.after, `${label}: no changes to the disk`).toEqual(found.before);
          expect(
            found.calls.map(({ method, args }) => [method, args[0]]),
            `${label}: no retry and no stray paths`,
          ).toEqual([
            ...(noPath ? [] : [["realPath", place.path]]),
            ...(mkdir ? [["makeDirectory", scene.dir]] : []),
            ...(expectedWx ? [["writeFileString", lock]] : []),
            ...(kind === "no-file"
              ? [
                  ["readFileString", scene.path],
                  ["remove", lock],
                ]
              : []),
            // The one set here that made its folder takes it away again, in one removal.
            ...(kind === "owned" ? [["remove", scene.dir]] : []),
          ]);
          expect(
            found.calls
              .filter(({ method }) => method === "writeFileString")
              .map(({ args }) => args.slice(1)),
          ).toEqual(expectedWx ? [["", { flag: "wx" }]] : []);
          expect(found.answer._tag, label).toBe(remove && kind !== "scope" ? "done" : "failed");

          if (found.answer._tag === "failed") {
            const shownName = kind === "held" ? `${place.name}.lock` : place.name;

            expect(found.answer.reason, label).toBe(kind === "scope" ? "scope" : "write");
            expect(found.answer.place, label).toEqual(filePlace(place.file, shownName));
          }

          reach.mark(label);
        }
      }

      reach.done();
      yield* holdsRecovered(sceneFor(draw, "repo", ""), "write");
    }),
  check,
);
