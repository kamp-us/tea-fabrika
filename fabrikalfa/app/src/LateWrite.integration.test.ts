// S6 of https://github.com/kamp-us/tea-fabrika/issues/4595: a `land` is killed while its first push writes a commit, and that write goes on by itself
// later. What a person reads, what the next `land` does, and that nobody's commit goes away. Every program and script is the real one, over real Git.
// The builder is a script, so nothing is paid.
import { createRequire } from "node:module";

import { beforeAll, expect, inject, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Digest } from "effect/crypto";

import type * as BuildChange from "./BuildChange.test-support.ts";
import type * as ScriptStage from "./ScriptStage.test-support.ts";

// Keep Node's versioned module and the host in a single ESM graph, outside Vitest's module cache.
const load = createRequire(import.meta.url);
const { loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");
const { lateLaw }: typeof BuildChange = load("./BuildChange.test-support.ts");
const { passes, until }: typeof ScriptStage = load("./ScriptStage.test-support.ts");

type Scene = BuildChange.Scene;
type Life = Effect.Success<Scene["open"]>;

let pack: Effect.Success<ReturnType<typeof loadPack>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    loadPack(inject("pack")).pipe(Effect.provide(Digest.layerWebCrypto)),
  );
});

const LEFT =
  "a person to delete this ticket's branch. An earlier job left it without a change request, and no job can go on with it. After that this job builds again, which costs another agent run";
const UNPROVEN =
  "a person to look at this ticket's branch. It has no change request, and it may hold commits that no job made. Save what you need from it before you delete it. After that this job builds again, which costs another agent run";

const isWaits = Schema.is(Schema.Struct({ waits: Schema.NonEmptyArray(Schema.String) }));
/** Every line after "Waiting for", wherever it is in what the job list says of one job. */
const linesIn = (value: unknown): readonly string[] =>
  typeof value !== "object" || value === null
    ? []
    : [...(isWaits(value) ? value.waits : []), ...Object.values(value).flatMap(linesIn)];
const linesOf = (life: Life, job: string) =>
  Effect.map(life.waits(job), (found) => [...new Set(linesIn(found))]);
/** Looks every 5 seconds of the test's clock, since a look at the job list takes long. The jobs that get there need less than 150. */
const wait = Effect.fnUntraced(function* <E, R>(isThere: Effect.Effect<boolean, E, R>) {
  for (let n = 0; n < 40 && !(yield* isThere); n++) yield* passes(5);
});
/** Waits until the job list says this of a job, and nothing else beside it. */
const says = Effect.fnUntraced(function* (life: Life, job: string, line: string) {
  yield* wait(Effect.map(linesOf(life, job), (all) => all.includes(line)));
  yield* passes(5);
  expect(yield* linesOf(life, job)).toEqual([line]);
});
/** Waits until a commit is asked to be reviewed, which is where `land` gets to by itself here. */
const reviewed = Effect.fnUntraced(function* (f: Scene, life: Life, job: string, count: number) {
  yield* wait(Effect.sync(() => f.reviews.length >= count));
  expect(f.reviews, (yield* linesOf(life, job)).join("\n")).toHaveLength(count);
});
const kill = (life: Life, name: string) => life.type(`kill @${name} --yes`, "kill-" + name);
/** The project is opened again, and the person stops the first job before its push goes on. */
const stopped = Effect.fnUntraced(function* (f: Scene, { job }: BuildChange.Late) {
  const life = yield* f.open;
  yield* kill(life, "tea");
  yield* life.ends(job);
  expect(f.paid).toHaveLength(1);
  return life;
});
/** The work was built once more, there is one change on the newest branch, and it is reviewed. */
const builtAgain = Effect.fnUntraced(function* (f: Scene, branches: number) {
  yield* passes(20);
  const { commits, changes } = yield* f.outside;
  expect(commits).toHaveLength(branches);
  expect(changes).toHaveLength(1);
  expect(f.reviews).toHaveLength(1);
  expect(commits.map((all) => all.at(-1))).toContain(f.reviews[0]);
  expect(f.paid).toHaveLength(2);
});
/** The person's commit is on the branch, and the job that waits did nothing. */
const kept = Effect.fnUntraced(function* (f: Scene, theirs: string) {
  yield* passes(20);
  const { commits, changes } = yield* f.outside;
  expect(commits).toHaveLength(1);
  expect(commits[0]!.at(-1)).toBe(theirs);
  expect(changes).toEqual([]);
  expect(f.paid).toHaveLength(1);
});

type Row = readonly [
  what: string,
  /** Which commit of the edit is on its way. */
  th: 1 | 2,
  law: (f: Scene, late: BuildChange.Late, life: Life) => ReturnType<Parameters<typeof lateLaw>[0]>,
];
// Plants: send the write without the commit it expects; keep today's rule for a branch beside a change; call the branch ours whatever is on it.
const rows: readonly Row[] = [
  [
    "the second commit lands while the next job waits, and nobody does anything: it waits on, and pays for nothing",
    2,
    Effect.fnUntraced(function* (f, { lands }, life) {
      yield* f.start(life, "again");
      yield* says(life, "again", LEFT);
      expect(yield* lands).toBe(0);
      yield* says(life, "again", LEFT);
      const { commits, changes } = yield* f.outside;
      expect(commits).toEqual([[expect.any(String), expect.any(String)]]);
      expect(changes).toEqual([]);
      expect(f.paid).toHaveLength(1);
    }),
  ],
  [
    "a person deletes the branch before the second commit lands: that write loses, and the next job builds once more",
    2,
    Effect.fnUntraced(function* (f, { branch, lands }, life) {
      yield* f.start(life, "again");
      yield* says(life, "again", LEFT);
      yield* f.deletes(branch);
      expect(yield* lands).not.toBe(0);
      yield* reviewed(f, life, "again", 1);
      yield* builtAgain(f, 1);
    }),
  ],
  [
    "a person deletes the branch after the second commit landed: the next job builds once more",
    2,
    Effect.fnUntraced(function* (f, { branch, lands }, life) {
      expect(yield* lands).toBe(0);
      yield* f.start(life, "again");
      yield* says(life, "again", LEFT);
      yield* f.deletes(branch);
      yield* reviewed(f, life, "again", 1);
      yield* builtAgain(f, 1);
    }),
  ],
  [
    "a person puts a commit on the branch before the second commit lands: that write loses, and the person's commit stays",
    2,
    Effect.fnUntraced(function* (f, { branch, lands }, life) {
      const theirs = yield* f.pushesByHand(branch);
      expect(yield* lands).not.toBe(0);
      yield* f.start(life, "again");
      yield* says(life, "again", UNPROVEN);
      yield* kept(f, theirs);
    }),
  ],
  [
    "a person puts a commit on top of the second one: it stays, and the words change",
    2,
    Effect.fnUntraced(function* (f, { branch, lands }, life) {
      expect(yield* lands).toBe(0);
      yield* f.start(life, "again");
      yield* says(life, "again", LEFT);
      const theirs = yield* f.pushesByHand(branch);
      yield* says(life, "again", UNPROVEN);
      yield* kept(f, theirs);
    }),
  ],
  [
    "the first commit lands after the next job opened its change: a third `land` goes on with that change, and pays for nothing",
    1,
    Effect.fnUntraced(function* (f, { lands }, life) {
      const again = yield* f.start(life, "again");
      yield* until(
        "the change",
        Effect.map(f.changes, ([change]) => change),
      );
      yield* kill(life, "again");
      yield* life.ends(again);
      const before = f.reviews.length;
      expect(yield* lands).toBe(0);
      const third = yield* f.start(life, "third");
      yield* reviewed(f, life, "third", before + 1);
      yield* passes(20);
      const { commits, changes } = yield* f.outside;
      expect(commits.map((all) => all.length).toSorted()).toEqual([1, 2]);
      expect(changes).toHaveLength(1);
      expect(f.reviews.at(-1)).toBe(commits.find((all) => all.length === 2)![1]);
      expect(yield* life.told(third)).toEqual([]);
      expect(f.paid).toHaveLength(2);
    }),
  ],
  [
    "a person makes a branch of that name before the first commit lands: that write loses, and the person's commit stays",
    1,
    Effect.fnUntraced(function* (f, { branch, lands }, life) {
      const theirs = yield* f.pushesByHand(branch, f.base);
      expect(yield* lands).not.toBe(0);
      yield* f.start(life, "again");
      yield* says(life, "again", UNPROVEN);
      yield* kept(f, theirs);
    }),
  ],
];
for (const [what, th, law] of rows)
  it.effect(
    `S6 scenario: ${what}`,
    () =>
      lateLaw(
        Effect.fnUntraced(function* (f, late) {
          const life = yield* stopped(f, late);
          yield* law(f, late, life);
        }),
        pack,
        th,
      ),
    120_000,
  );
