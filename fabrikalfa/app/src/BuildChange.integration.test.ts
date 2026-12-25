// B2, E1 and E2 of https://github.com/kamp-us/tea-fabrika/issues/3833: a person types `build`, and every program, script and host under it is
// the real one, over real Git and the two local processes. The builder is a script, so this shows nothing of what a paid one would do.
import { createRequire } from "node:module";

import { beforeAll, expect, inject, it } from "@effect/vitest";
import { Effect } from "effect";
import { Digest } from "effect/crypto";

import type * as BuildChange from "./BuildChange.test-support.ts";
import type * as ScriptStage from "./ScriptStage.test-support.ts";

// Keep Node's versioned module and the host in a single ESM graph, outside Vitest's module cache.
const load = createRequire(import.meta.url);
const { loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");
const { again, cutLaw, first, law }: typeof BuildChange = load("./BuildChange.test-support.ts");
const { passes, until }: typeof ScriptStage = load("./ScriptStage.test-support.ts");

type Scene = BuildChange.Scene;
type Life = Effect.Success<Scene["open"]>;
type Job = Effect.Success<ReturnType<Scene["start"]>>;

let pack: Effect.Success<ReturnType<typeof loadPack>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    loadPack(inject("pack")).pipe(Effect.provide(Digest.layerWebCrypto)),
  );
});

const event = (name: "pushed" | "stuck", data: object) => ({ _tag: "event", name, data });
const pushed = (commit: string) => event("pushed", { commit });
const stuck = (why: string) => event("stuck", { why });
/** Both fixes of E1 say the same. */
const NOTES = "Use less milk.";
/** Long enough for each script on the way to look at its steps twice, so anything too much would show. */
const rests = passes(60);
/** Waits until the builder's n-th turn runs. */
const works = (f: Scene, n: number) =>
  until(
    "turn " + n,
    Effect.sync(() => (f.paid.length >= n ? true : undefined)),
  );
/** What was refused to the person, by the id of the line they typed. */
const refusals = (life: Life) =>
  Effect.map(life.notices, (all) =>
    all.flatMap(
      (text) => /^Your input (?:.*:)?([^: ]+) was refused\.$/u.exec(text)?.slice(1) ?? [],
    ),
  );
const typed = Effect.fnUntraced(function* (f: Scene, life: Life, id: string) {
  const reply = yield* f.fix(life, id, NOTES);
  if (reply._tag !== "accepted") return yield* Effect.die(reply);
  return reply.entry;
});

// Plants: `@writer: pushed -> pushed` in `build_change`, which the checker takes.
it.effect(
  "B2 a commit that somebody else pushes to the change is told by the writer, and `build` does not say it is its own",
  () =>
    law(
      Effect.fnUntraced(function* (f) {
        const life = yield* f.open;
        yield* f.files(life);
        const job = yield* f.start(life);
        yield* f.told(life, job, 1);
        const { name, commits } = yield* f.branch(life, job);
        const foreign = yield* f.pushesByHand(name);
        const writer = yield* f.step(life, job, "writer");
        const said = yield* until(
          "the writer's word on it",
          Effect.map(life.said("/packs/fabrika/changerequest", writer), (all) => all.slice(1)[0]),
        );
        expect(said).toMatchObject(pushed(foreign));
        yield* rests;
        const told = yield* life.told(job);
        expect(told).toHaveLength(1);
        expect(told).toEqual([pushed(commits.at(-1)!.commit)]);
      }),
      pack,
      "fits",
      [first],
    ),
  120_000,
);

// Plants: take an early fix; answer the second fix with the commit of the first.
it.effect(
  "E1 one job pushes its first edit and two fixes with the same notes, each from its own checked turn, and an early fix fails for its sender alone",
  () =>
    law(
      Effect.fnUntraced(function* (f) {
        /** Nothing came of an early fix, but for what its sender reads. */
        const untouched = Effect.fnUntraced(function* (life: Life, job: Job, early: string[]) {
          expect(yield* refusals(life)).toEqual(early);
          expect(yield* life.told(job)).toEqual([]);
          const editor = yield* f.step(life, job, "editor");
          expect(yield* life.said("/packs/fabrika/work/edit", editor)).toEqual([]);
          expect(yield* f.turns(life)).toEqual(["job", "yes"]);
          expect(f.paid).toHaveLength(1);
        });
        const { job, early } = yield* Effect.scoped(
          Effect.gen(function* () {
            const life = yield* f.open;
            yield* f.files(life);
            const job = yield* f.start(life);
            yield* works(f, 1);
            const one = yield* typed(f, life, "early");
            yield* rests;
            yield* untouched(life, job, [one]);
            // The project stops right after it took this one.
            return { job, early: [one, yield* typed(f, life, "late")] };
          }),
        );
        const life = yield* f.open;
        yield* rests;
        yield* untouched(life, job, early);

        yield* f.ends;
        yield* f.told(life, job, 1);
        const fixes = [yield* typed(f, life, "fix-41")];
        yield* f.told(life, job, 2);
        fixes.push(yield* typed(f, life, "fix-42"));
        yield* f.told(life, job, 3);
        yield* rests;

        // By hand: the first edit is two commits, and each fix one more. The branch is read from the code host's own repository.
        const { commits } = yield* f.branch(life, job);
        expect(commits.map(({ text }) => text)).toEqual(["one", "two", "three", "four"]);
        const [, a1, a2, a3] = commits.map(({ commit }) => commit);
        expect(yield* life.told(job)).toEqual([a1, a2, a3].map((commit) => pushed(commit!)));
        expect(yield* refusals(life)).toEqual(early);

        expect(new Set(f.paid).size).toBe(3);
        const edits = yield* f.rows(life, "edits");
        const of = (tag: string) => edits.filter(({ _tag }) => _tag === tag);
        const accepted = of("accepted").map(({ request }) => request);
        // The request of each fix comes from the line that its sender typed.
        expect(accepted).toEqual([
          expect.any(String),
          ...fixes.map((entry) => expect.stringContaining(entry)),
        ]);
        expect(of("asked").map(({ reference }) => reference)).toEqual(f.paid);
        expect(of("verified").map(({ edit }) => edit)).toEqual(accepted);
        expect(new Set(of("verified").map(({ request }) => request)).size).toBe(3);
        const given = (yield* f.rows(life, "pushes")).filter(({ _tag }) => _tag === "given");
        expect(given.map(({ kind, turn, edit }) => ({ kind, turn, edit }))).toEqual(
          ["propose", "push", "push"].map((kind, n) => ({
            kind,
            turn: f.paid[n],
            edit: accepted[n],
          })),
        );
      }),
      pack,
      "fits",
      [{ ...first, ends: false }, again("three"), again("four")],
    ),
  180_000,
);

// Law V5 of ticket 4730. Plant: let the check of an edit want the worktree as that edit left it. The order of the checks is held by V3.
it.effect(
  "V5 two fixes sent at once are two verified requests and two right pushes, in the order they were sent",
  () =>
    law(
      Effect.fnUntraced(function* (f) {
        const life = yield* f.open;
        yield* f.files(life);
        const job = yield* f.start(life);
        yield* f.told(life, job, 1);
        const fixes = [yield* typed(f, life, "fix-41"), yield* typed(f, life, "fix-42")];
        yield* f.told(life, job, 3);
        yield* rests;

        const { commits } = yield* f.branch(life, job);
        expect(commits.map(({ text }) => text)).toEqual(["one", "two", "three", "four"]);
        const [, a1, a2, a3] = commits.map(({ commit }) => commit);
        expect(yield* life.told(job)).toEqual([a1, a2, a3].map((commit) => pushed(commit!)));
        const edits = yield* f.rows(life, "edits");
        const verified = edits.filter(({ _tag }) => _tag === "verified");
        expect(verified.map(({ edit }) => edit)).toEqual([
          expect.any(String),
          ...fixes.map((entry) => expect.stringContaining(entry)),
        ]);
        // The second turn had the worktree before the first one was checked. Else this law would show nothing.
        const at = (tag: string, entry: string) =>
          edits.findIndex(
            (row) =>
              row._tag === tag &&
              String(tag === "verified" ? row["edit"] : row["request"]).includes(entry),
          );
        expect(at("taken", fixes[1]!)).toBeLessThan(at("verified", fixes[0]!));
        const given = (yield* f.rows(life, "pushes")).filter(({ _tag }) => _tag === "given");
        expect(given.map(({ turn }) => turn)).toEqual(f.paid);
        expect(f.paid).toHaveLength(3);
      }),
      pack,
      "fits",
      [first, again("three"), again("four")],
    ),
  180_000,
);

// Law V8 of ticket 4730. Plant: wait for each earlier check that this life was not handed.
it.effect(
  "V8 a fix after the project closed and opened again is checked and pushed, though this life never heard of the check before it",
  () =>
    law(
      Effect.fnUntraced(function* (f) {
        const job = yield* Effect.scoped(
          Effect.gen(function* () {
            const life = yield* f.open;
            yield* f.files(life);
            const job = yield* f.start(life);
            yield* f.told(life, job, 1);
            yield* rests;
            return job;
          }),
        );
        const life = yield* f.open;
        yield* typed(f, life, "fix-41");
        yield* f.told(life, job, 2);
        const { commits } = yield* f.branch(life, job);
        expect(commits.map(({ text }) => text)).toEqual(["one", "two", "three"]);
        expect(yield* life.told(job)).toEqual(
          commits.slice(-2).map(({ commit }) => pushed(commit)),
        );
      }),
      pack,
      "fits",
      [first, again("three")],
    ),
  120_000,
);

const blocked: readonly {
  readonly what: string;
  readonly planned: BuildChange.Planned;
  readonly ticket?: number;
  readonly why: string;
}[] = [
  { what: "no plan", planned: "none", why: "There is no recorded plan." },
  {
    what: "a plan for the ticket as it was before",
    planned: "old",
    why: "The plan no longer fits the work.",
  },
  {
    what: "a plan whose own rows are not there",
    planned: "without its rows",
    why: "Verify the plan and its inputs before continuing.",
  },
  {
    what: "a plan, on a kalfa that cannot check one",
    planned: "without plan_work",
    why: "This kalfa has no plan_work, so it cannot check the saved plan. Install a kalfa that has it.",
  },
  { what: "no such ticket", planned: "fits", ticket: 2, why: "No local ticket" },
];
/** `build` says why once, and nobody was asked to pay. A fix of what was never written says so too, and pays for nothing either. */
const isBlocked = Effect.fnUntraced(function* (f: Scene, life: Life, job: Job, why: string) {
  const [edits, turns] = [yield* f.rows(life, "edits"), yield* f.turns(life)];
  yield* f.told(life, job, 1);
  yield* rests;
  expect(yield* life.told(job)).toEqual([stuck(why)]);
  yield* life.send(job, "fix-" + job.id, { _tag: "fix", data: { notes: NOTES } });
  yield* f.told(life, job, 2);
  yield* rests;
  expect(yield* life.told(job)).toEqual([stuck(why), stuck("nothing")]);
  expect([yield* f.rows(life, "edits"), yield* f.turns(life)]).toEqual([edits, turns]);
});
// Plants: `@checked: blocked -> @builder.fix { notes: why }` in `build`; the same for `@job: blocked`.
it.effect.each(blocked)(
  "E2 `build` with $what says why it is stuck, and asks for no turn",
  ({ planned, ticket, why }) =>
    law(
      Effect.fnUntraced(function* (f) {
        const life = yield* f.open;
        yield* f.files(life);
        yield* isBlocked(f, life, yield* f.start(life, "tea", ticket), why);
        expect(yield* f.rows(life, "edits")).toEqual([]);
        expect(yield* f.turns(life)).toEqual([]);
        expect(f.paid).toEqual([]);
      }),
      pack,
      planned,
      [],
    ),
  60_000,
);
it.effect(
  "E2 a second `build` of a ticket that a job has says why it is stuck, and asks for no turn",
  () =>
    law(
      Effect.fnUntraced(function* (f) {
        const life = yield* f.open;
        yield* f.files(life);
        const holder = yield* f.start(life);
        yield* works(f, 1);
        yield* isBlocked(f, life, yield* f.start(life, "second"), "Work already reserved");
        expect(f.paid).toHaveLength(1);
        expect(yield* life.told(holder)).toEqual([]);
      }),
      pack,
      "fits",
      [{ ...first, ends: false }],
    ),
  60_000,
);

// L10 of https://github.com/kamp-us/tea-fabrika/issues/3848: `land` over the same real builder, writer and hosts. Plants: a reader that calls an
// open change `absent`; a writer that does not know its own commit on the branch.
// The case of a job stopped before its change is open is https://github.com/kamp-us/tea-fabrika/issues/4595.
for (const [what, stops] of [
  ["the job goes on", false],
  ["the job is stopped once its change is open, and `land` is typed again", true],
] as const)
  it.effect(
    `L10 a project is killed after its push reached the branch and before it knew. Opened again, ${what}: nothing is pushed, opened, paid or built twice`,
    () =>
      cutLaw(
        Effect.fnUntraced(function* (f, first) {
          // The branch has both commits of the edit, and the project knows of the first alone. No change is open and nothing is built yet.
          const left = yield* f.outside;
          expect(left.commits).toEqual([[expect.any(String), expect.any(String)]]);
          expect(left).toMatchObject({ changes: [], builds: [] });
          expect(yield* f.known).toEqual([left.commits[0]![0]]);
          expect(f.paid).toHaveLength(1);

          const life = yield* f.open;
          let job = first;
          if (stops) {
            yield* until(
              "the change",
              Effect.map(f.changes, ([change]) => change),
            );
            yield* life.type("kill @tea --yes", "kill");
            yield* life.ends(first);
            job = yield* f.start(life, "again");
          }
          // The jobs that get there need 40 and 81 seconds of the test's clock.
          for (let n = 0; n < 300 && f.reviews.length === 0; n++) yield* passes(1);
          yield* rests;

          const [, c1] = left.commits[0]!;
          expect(f.reviews).toEqual([c1]);
          expect(yield* life.told(job)).toEqual([]);
          const { commits, changes, builds } = yield* f.outside;
          expect(commits).toEqual(left.commits);
          expect(changes).toHaveLength(1);
          expect(builds.map(({ evidence }) => String(evidence))).toEqual([
            expect.stringContaining(c1!),
          ]);
          expect(f.paid).toHaveLength(1);
          expect(yield* f.turns(life)).toEqual(["job", "yes", "told", "told"]);
          const pushes = (yield* f.rows(life, "pushes")).filter(({ _tag }) => _tag === "given");
          expect(pushes).toHaveLength(1);
        }),
        pack,
        2,
      ),
    // The first case took 32 to 56 seconds on CI's usual machines and ran out of 60 on slower ones, with no fault found
    // in the product (run 51768446670, and run 51700282482 on a change that was taken back with its cause not proven).
    // Twice the time leaves room for a machine twice as slow. @kalfa/quality's README says that a law never sets its
    // own time limit; this one had the base's 60 seconds written out, as its neighbors here have theirs.
    120_000,
  );
