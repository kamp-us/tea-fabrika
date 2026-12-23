// The laws of the service behind `edit` and `verify` that need no real git: what an edit is, how each turn and each fault is told, and what a
// stop at any call leaves. What real git makes of a builder's worktree is in Edits.integration.test.ts.
import { expect, it } from "@effect/vitest";
import * as edit from "@kalfa/fabrika/work/edit";
import { CommitId } from "@kalfa/git/CommitId";
import { Deferred, Effect, Fiber, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { connectCriteria, first, proof, verified } from "./Criteria.test-support.ts";
import {
  args,
  building,
  buildingOn,
  good,
  type Hitch,
  type Left,
  MARK,
  overheard,
  TESTS,
} from "./Edits.test-support.ts";
import { rulesOf } from "./Edits.ts";
import {
  broken,
  briefs,
  changed,
  later,
  roles,
  texts,
  versionOf,
} from "./RoleBriefs.test-support.ts";
import { nowhere } from "./SessionFiles.test-support.ts";
import { agent, request } from "./Tracker.test-support.ts";
import { empty, member } from "./Work.test-support.ts";

type World = Effect.Success<typeof building>;
type Edit = edit.Edit;
const id = Schema.decodeUnknownSync(CommitId);
const stuck = (why: string) => ({ _tag: "stuck", why });
const failed = (why: string) => ({ _tag: "failed", why });

/** One write of a fresh job, from its request to its answer. */
const wrote = Effect.fnUntraced(function* (world: World, id = "w1", n = 20) {
  const job = yield* world.job(n);
  const ask = yield* world.open();
  return yield* yield* ask({ kind: "write", id, by: job.step, data: world.data });
}, Effect.scoped);

/** Moves the clock on, one pause at a time, until this has ended. Nothing here ends by the clock alone, so a slow machine changes nothing. */
const inTime = <A, E, R>(run: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(run);
    yield* TestClock.adjust("70 seconds").pipe(
      Effect.andThen(Effect.yieldNow),
      Effect.repeat({ while: () => fiber.pollUnsafe() === undefined }),
    );
    return yield* Fiber.join(fiber);
  });

const settle = TestClock.adjust("1 second").pipe(Effect.repeat({ times: 15 }));

const commit = (n: number) => ({ message: `c${n}\n`, changes: { [`src/${n}.ts`]: String(n) } });
const [laws, build] = good.commits as readonly [Left["commits"][number], Left["commits"][number]];
/** What a builder may leave, and the one word for it, written by hand. */
const LEFT: readonly (readonly [what: string, left: Left, why: string | null])[] = [
  ["laws, then the build", good, null],
  ["no commit", { commits: [] }, "commits"],
  ["one commit", { commits: [laws] }, "commits"],
  ["three commits", { commits: [laws, build, commit(3)] }, "commits"],
  ["five commits", { commits: [laws, build, commit(3), commit(4), commit(5)] }, "commits"],
  [
    "more commits than are read",
    { commits: [laws, ...Array.from({ length: 10 }, (_, n) => commit(n))] },
    "size",
  ],
  [
    "a second commit that changes nothing",
    { commits: [laws, { ...build, changes: {} }] },
    "commits",
  ],
  [
    "a first commit that changes nothing",
    { commits: [{ ...laws, changes: {} }, build] },
    "commits",
  ],
  ["the build, then the laws", { commits: [build, laws] }, "tests"],
  ["no test at all", { commits: [commit(1), commit(2)] }, "tests"],
  [
    "a test-support file alone",
    { commits: [{ message: "s\n", changes: { "a.test-support.ts": "" } }, build] },
    null,
  ],
  [
    "a name that only looks like a test",
    { commits: [{ message: "s\n", changes: { "src/test.ts": "" } }, build] },
    "tests",
  ],
  ["no message on the first", { commits: [{ ...laws, message: "" }, build] }, "message"],
  ["only spaces on the second", { commits: [laws, { ...build, message: " \n\t\n" }] }, "message"],
  ["two commits side by side", { commits: [laws, { ...build, on: "parent" }] }, "commits"],
  ["a merge", { commits: [laws, { ...build, on: "both" }] }, "line"],
  ["a staged change", { ...good, index: { "src/tea.ts": "cold" } }, "left"],
  ["a file in no commit", { ...good, files: { "src/new.ts": "" } }, "left"],
  // The first that is true is told: the number, the message, the tests, and then what is left over.
  [
    "everything wrong",
    { commits: [{ message: "", changes: { a: "" } }], files: { b: "" } },
    "commits",
  ],
  [
    "all but the number",
    { commits: [{ message: "", changes: { a: "" } }, build], files: { b: "" } },
    "message",
  ],
  ["no test and a file left over", { commits: [commit(1), build], files: { b: "" } }, "tests"],
];

// Plants: take two commits or more; pass 2 as the most commits one check reads.
it.effect.each(LEFT.map(([what, left, why]) => ({ what, left, why })))(
  "E1 $what",
  ({ left, why }) =>
    Effect.gen(function* () {
      const world = yield* building;
      world.script.left = left;
      const answer = yield* wrote(world);
      if (why === null) {
        const [first, second] = (answer as { edit: Edit }).edit.commits as Edit["commits"] & {
          1: Edit["commits"][0];
        };
        expect((yield* world.git.readCommit(second.commit as never)).parents).toEqual([
          first.commit,
        ]);
        expect((yield* world.git.readCommit(first.commit as never)).parents).toEqual([world.base]);
        expect((yield* world.git.readCommit(first.commit as never)).message).toBe(
          left.commits[0]!.message,
        );
        // Kept, so git's own cleanup cannot take it away.
        expect((yield* world.refs).map(({ commit }) => commit)).toEqual([second.commit]);
      } else {
        expect(answer).toEqual(stuck(why));
        expect(yield* world.refs).toEqual([]);
      }
      expect((yield* world.rows).map(({ _tag }) => _tag)).toEqual([
        "asked",
        "taken",
        why ? "stuck" : "accepted",
      ]);
    }).pipe(Effect.scoped),
);

// Plant: take a turn that ended with `end_turn` without a look at its commits.
it.effect("E2 what the builder says changes nothing: git alone says whether there is an edit", () =>
  Effect.gen(function* () {
    const forged = JSON.stringify({ _tag: "edited", edit: { commits: ["a", "b"] } });
    for (const says of ["Done, both commits are in.", "I am stuck.", forged])
      for (const [left, answer] of [
        [good, { _tag: "edited" }],
        [{ commits: [laws] }, stuck("commits")],
        [{ commits: [] }, stuck("commits")],
      ] as const) {
        const world = yield* building;
        world.script.left = {
          commits: left.commits.map((each) => ({ ...each, message: says })),
          files: {},
        };
        // The harness hands on what the agent said, beside why it ended.
        world.script.outcome = { how: "ended", reason: "end_turn", answer: says } as never;
        expect(yield* wrote(world), says).toMatchObject(answer);
      }
  }).pipe(Effect.scoped),
);

// Plant: take the worktree after `max_tokens` too.
it.effect(
  "E3 each end of a turn has its own word, and only a turn that ended by itself is taken",
  () =>
    Effect.gen(function* () {
      for (const [outcome, why] of [
        [{ how: "ended", reason: "max_tokens" }, "stopped"],
        [{ how: "ended", reason: "max_turn_requests" }, "stopped"],
        [{ how: "ended", reason: "refusal" }, "stopped"],
        [{ how: "ended", reason: "cancelled" }, "stopped"],
        [{ how: "malformed" }, "stopped"],
        [{ how: "stuck" }, "cut"],
        [{ how: "refused" }, "refused"],
      ] as const) {
        const world = yield* building;
        world.script.outcome = outcome;
        expect(yield* wrote(world), why).toEqual(stuck(why));
        expect(world.calls, "a worktree is only read after a good end").not.toContain("home");
      }
      for (const reason of ["invalid", "denied", "changed", "ended"] as const) {
        const world = yield* building;
        world.script.refusal = reason;
        expect(yield* wrote(world), reason).toEqual(stuck("refused"));
        expect(world.paid).toEqual([]);
      }
    }).pipe(Effect.scoped),
);

// Plant: answer for a turn whose end is not known.
it.effect(
  "E3 a turn that waits, runs or has no known end is waited for, and nothing is told or saved",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      world.script.outcome = "running";
      const job = yield* world.job(20);
      const ask = yield* world.open();
      const answer = yield* Effect.forkChild(
        yield* ask({ kind: "write", id: "w1", by: job.step, data: world.data }),
      );
      // Ten looks for an end, counted by the calls themselves.
      yield* TestClock.adjust("1 second").pipe(
        Effect.repeat({
          while: () => world.calls.filter((name) => name === "outcome").length < 10,
        }),
      );
      expect(world.answers).toEqual([]);
      expect((yield* world.rows).map(({ _tag }) => _tag)).toEqual(["asked", "taken"]);
      const [turn] = world.turns.values();
      turn!.outcome = { how: "ended", reason: "end_turn" };
      expect(yield* inTime(Fiber.join(answer))).toMatchObject({ _tag: "edited" });
      expect(world.paid).toHaveLength(1);
    }).pipe(Effect.scoped),
);

const often = (hitch: Hitch, times: number): readonly Hitch[] =>
  Array.from({ length: times }, () => hitch);
// Plants: end on the first worktree that cannot be read; look once more than the setting says; give up on a fault of our own git.
it.effect(
  "E3 a worktree that cannot be read is looked at three times again, on the one paid turn",
  () =>
    Effect.gen(function* () {
      for (const [hitches, answer, looks] of [
        [["worktree"], { _tag: "edited" }, 2],
        [["container"], { _tag: "edited" }, 2],
        [["late"], { _tag: "edited" }, 2],
        [["container", "worktree", "late"], { _tag: "edited" }, 4],
        [often("worktree", 9), stuck("worktree"), 4],
        [often("container", 9), stuck("worktree"), 4],
        [often("late", 9), stuck("size"), 4],
        // Final at once: no later look can change these.
        [often("gone", 9), stuck("worktree"), 1],
        [often("bundle", 9), stuck("worktree"), 1],
        [often("size", 9), stuck("size"), 1],
        // Ours, so it says nothing of the edit, however often it comes.
        [often("ours", 9), { _tag: "edited" }, 10],
      ] as const) {
        const world = yield* building;
        world.hitches.push(...hitches);
        expect(yield* inTime(wrote(world)), String(hitches)).toMatchObject(answer);
        expect(
          world.calls.filter((name) => name === "read"),
          String(hitches),
        ).toHaveLength(looks);
        expect(world.paid).toHaveLength(1);
      }
    }).pipe(Effect.scoped),
);

// Plants: take any words that carry the ticket's number; compare the brief alone, or the plan alone; take a ticket with no plan.
it.effect(
  "E3 words or a plan that are not the ticket's saved ones, and a brief of another ticket, pay for no turn",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const job = yield* world.job(20);
      yield* world.env.api.fileTicket(request("another"));
      const { brief, plan } = world.data;
      const { project: _p, ticket: _t, accepted: _a, request: _r, ...words } = plan;
      yield* world.env.api.record(request("plan-2"), 2, 1, words);
      const second = yield* world.env.read(2);
      const [criterion] = brief.criteria;
      const { plan: _, ...bare } = brief;
      const ask = yield* world.open();
      for (const [what, data] of Object.entries({
        "another body": { brief: { ...brief, body: "Something else" }, plan },
        "another title": { brief: { ...brief, title: "Something else" }, plan },
        "a criterion reworded": {
          brief: { ...brief, criteria: [{ ...criterion, words: "Mouse access" }] },
          plan,
        },
        "a revision that was never saved": { brief: { ...brief, revision: 9 }, plan },
        "the words before the plan": { brief: { ...bare, revision: 1 }, plan },
        "another plan": { brief, plan: { ...plan, parts: [{ text: "Skip the pot." }] } },
        "another plan in both": {
          brief: { ...brief, plan: { ...plan, version: "v2" } },
          plan: { ...plan, version: "v2" },
        },
        "a correction left out": { brief, plan: { ...plan, corrections: [] } },
        "another ticket, and its own plan": { brief: second, plan: second.plan! },
      }))
        expect(
          yield* yield* ask({
            kind: "write",
            id: what.replaceAll(/\W+/g, "-"),
            by: job.step,
            data,
          }),
          what,
        ).toEqual(stuck("refused"));
      expect(world.issued).toEqual([]);
      expect((yield* world.rows).every(({ _tag }) => _tag === "stuck")).toBe(true);
    }).pipe(Effect.scoped),
);

// Plant: let any step ask for the ticket's builder.
it.effect(
  "E3 a step outside the job, a job without the ticket and a builder nobody knows pay for no turn",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const none = yield* world.job(20, world.before, false);
      const ask = yield* world.open();
      const write = Effect.fnUntraced(function* (id: string, by: typeof none.step, more = {}) {
        return yield* yield* ask({ kind: "write", id, by, data: world.data, ...more });
      });
      expect(yield* write("nobody", none.step)).toEqual(stuck("refused"));
      const job = yield* world.job(40);
      expect(yield* write("stranger", none.step)).toEqual(stuck("refused"));
      expect(yield* write("ticket", job.step, { args: { ...args, ticket: 2 } })).toEqual(
        stuck("refused"),
      );
      world.script.builder = "gone";
      expect(yield* write("builder", job.step)).toEqual(stuck("refused"));
      expect(world.issued).toEqual([]);
    }).pipe(Effect.scoped),
);

// Plants: tell an asker who lost access; stop the work of one.
it.effect(
  "E3 the work of an asker who is away or lost access goes on, and only its answer waits",
  () =>
    Effect.gen(function* () {
      for (const [asker, rows] of [
        ["Lost", ["asked", "taken", "accepted"]],
        ["Held", []],
      ] as const) {
        const world = yield* building;
        world.script.asker = asker;
        const job = yield* world.job(20);
        const ask = yield* world.open();
        const answer = yield* Effect.forkChild(
          yield* ask({ kind: "write", id: "w1", by: job.step, data: world.data }),
        );
        yield* TestClock.adjust("1 second").pipe(
          Effect.repeat({
            times: 20,
            while: () => Effect.map(world.rows, (all) => all.length < 3),
          }),
        );
        expect((yield* world.rows).map(({ _tag }) => _tag)).toEqual(rows);
        expect(world.answers).toEqual([]);
        world.script.asker = "Live";
        expect(yield* inTime(Fiber.join(answer))).toMatchObject({ _tag: "edited" });
        expect(world.paid).toHaveLength(1);
      }
    }).pipe(Effect.scoped),
);

// Plants: look the builder up again when the write starts again; repeat the ask for another agent.
it.effect(
  "E3 a write that starts again keeps its paid turn and its edit, also when its asker lost access and the builder's name finds nobody or another agent",
  () =>
    Effect.gen(function* () {
      for (const asker of ["Live", "Lost"] as const)
        for (const builder of ["here", "gone", "another"] as const) {
          const name = `${asker}, ${builder}`;
          const world = yield* building;
          const job = yield* world.job(20);
          const work = Effect.gen(function* () {
            const ask = yield* world.open();
            return yield* yield* ask({ kind: "write", id: "w1", by: job.step, data: world.data });
          }).pipe(Effect.scoped);
          world.script.outcome = "running";
          const first = yield* Effect.forkChild(work);
          yield* TestClock.adjust("3 seconds");
          expect(world.paid, name).toHaveLength(1);
          yield* Fiber.interrupt(first);
          Object.assign(world.script, { asker, builder });
          const second = yield* Effect.forkChild(work);
          yield* TestClock.adjust("3 seconds");
          expect(
            (yield* world.rows).map(({ _tag }) => _tag),
            name,
          ).toEqual(["asked", "taken"]);
          for (const turn of world.turns.values())
            turn.outcome = { how: "ended", reason: "end_turn" };
          yield* TestClock.adjust("3 seconds");
          expect(
            (yield* world.rows).map(({ _tag }) => _tag),
            name,
          ).toEqual(["asked", "taken", "accepted"]);
          world.script.asker = "Live";
          expect(yield* inTime(Fiber.join(second)), name).toMatchObject({ _tag: "edited" });
          expect(world.paid, name).toHaveLength(1);
        }
    }).pipe(Effect.scoped),
);

// Plants: take a refused turn for one that ended; do not look at the outcome before the prompt is sent.
it.effect(
  "E3 a write that stopped before its turn was asked for, whose builder is gone since, ends as refused and pays for nothing",
  () =>
    Effect.gen(function* () {
      const start = Effect.fnUntraced(function* (world: World) {
        const { step: by } = yield* world.job(20);
        return Effect.gen(function* () {
          const ask = yield* world.open();
          return yield* yield* ask({ kind: "write", id: "w1", by, data: world.data });
        }).pipe(Effect.scoped);
      });
      const whole = yield* building;
      const once = yield* start(whole);
      whole.goOn();
      yield* once;
      const at = whole.calls.indexOf("ask") + 1;
      expect(at).toBeGreaterThan(0);
      for (const builder of ["gone", "another"] as const) {
        const world = yield* building;
        const work = yield* start(world);
        const hit = yield* world.stopAt(at, "before");
        yield* Effect.raceFirst(Effect.asVoid(work), hit);
        expect((yield* world.rows).map(({ _tag }) => _tag)).toEqual(["asked"]);
        world.goOn();
        // An agent whose name is free has left, so its computer refuses the turn.
        Object.assign(world.script, { builder, stops: true });
        expect(yield* inTime(work), builder).toMatchObject({ _tag: "stuck", why: "refused" });
        expect(world.paid, builder).toEqual([]);
      }
    }).pipe(Effect.scoped),
);

const other = (id: string) => (id.startsWith("a") ? "b" : "a") + id.slice(1);
/** Each field of an edit changed alone. */
const altered = (is: Edit): readonly (readonly [string, Edit])[] => {
  const [first, second] = is.commits as Edit["commits"] & { 1: Edit["commits"][0] };
  return [
    ["job", { ...is, job: other(is.job) }],
    ["turn", { ...is, turn: other(is.turn) }],
    ["request", { ...is, request: "w9" }],
    ["request, no id at all", { ...is, request: "\0 not an id" }],
    ["parent", { ...is, parent: other(is.parent) }],
    ["tree", { ...is, tree: other(is.tree) }],
    ["fewer commits", { ...is, commits: [first] }],
    ["more commits", { ...is, commits: [first, second, second] }],
    ["the order", { ...is, commits: [second, first] }],
    ["a commit", { ...is, commits: [first, { ...second, commit: other(second.commit) }] }],
    ["a commit's tree", { ...is, commits: [{ ...first, tree: other(first.tree) }, second] }],
  ];
};
// Plants: leave `turn` out of the comparison; save the row of a check that failed.
it.effect(
  "E4 an accepted edit names its job, request, turn, parent, commits and tree, and with any one of them changed it is no edit of the job",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const job = yield* world.job(20);
      const ask = yield* world.open();
      const { edit: is } = (yield* yield* ask({
        kind: "write",
        id: "w1",
        by: job.step,
        data: world.data,
      })) as { edit: Edit };
      const line = yield* world.git.walk({
        include: [is.commits.at(-1)!.commit as never],
        exclude: [world.base],
      });
      expect(is).toEqual({
        job: job.owner.id,
        turn: world.paid[0],
        request: "w1",
        parent: world.base,
        commits: line.map(({ id, tree }) => ({ commit: id, tree })),
        tree: line.at(-1)!.tree,
      });
      const check = Effect.fnUntraced(function* (id: string, edit: Edit) {
        return yield* yield* ask({ kind: "check", id, by: job.step, data: { edit } });
      });
      for (const [n, [what, edit]] of altered(is).entries())
        expect(yield* check("c" + n, edit), what).toEqual(failed("other"));
      // A no writes nothing, so no later step can take one for a yes.
      expect((yield* world.rows).map(({ _tag }) => _tag)).toEqual(["asked", "taken", "accepted"]);
      expect(yield* check("yes", is)).toEqual({ _tag: "verified", edit: is, check: "yes" });
      expect((yield* world.rows).at(-1)).toEqual({ _tag: "verified", request: "yes", edit: "w1" });
      expect(world.paid).toHaveLength(1);
    }).pipe(Effect.scoped),
);

// Plants: compare with the saved row alone; do not look at the reservation; do not look at the ticket's words.
it.effect(
  "E5 a real edit is refused to another job, after its work moved and after the words of its ticket changed",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const job = yield* world.job(20);
      const stranger = yield* world.job(40, world.before, false);
      const ask = yield* world.open();
      const { edit } = (yield* yield* ask({
        kind: "write",
        id: "w1",
        by: job.step,
        data: world.data,
      })) as {
        edit: Edit;
      };
      const check = Effect.fnUntraced(function* (id: string, by = job.step) {
        return yield* yield* ask({ kind: "check", id, by, data: { edit } });
      });
      expect(yield* check("stranger", stranger.step)).toEqual(failed("other"));
      // An assignment is a new revision of the ticket and changes none of its words.
      yield* world.op.edit("assign", {
        _tag: "assign",
        ticket: 1,
        expected: empty,
        assignee: member,
      });
      expect(yield* check("assigned")).toMatchObject({ _tag: "verified" });
      yield* world.reword;
      expect(yield* check("words")).toEqual(failed("moved"));

      // In a world of its own: the job ends, and the next one takes the ticket.
      const next = yield* building;
      const first = yield* next.job(20);
      const second = yield* next.job(40, next.before, false);
      const asks = yield* next.open();
      const { edit: old } = (yield* yield* asks({
        kind: "write",
        id: "w1",
        by: first.step,
        data: next.data,
      })) as { edit: Edit };
      yield* next.end(first);
      yield* next.op.take("take-again", second, next.before);
      for (const [id, by, why] of [
        ["old", first.step, "moved"],
        ["new", second.step, "other"],
      ] as const)
        expect(yield* yield* asks({ kind: "check", id, by, data: { edit: old } }), id).toEqual(
          failed(why),
        );
    }).pipe(Effect.scoped),
);

/** One accepted edit, with the job that made it and a way to check it. */
const accepted = Effect.fnUntraced(function* () {
  const world = yield* building;
  const job = yield* world.job(20);
  const ask = yield* world.open();
  const { edit } = (yield* yield* ask({
    kind: "write",
    id: "w1",
    by: job.step,
    data: world.data,
  })) as { edit: Edit };
  const check = (id: string) =>
    Effect.flatten(ask({ kind: "check", id, by: job.step, data: { edit } }));
  return { world, job, check };
});
/** What can happen to a ticket while its job goes on. */
const MOVES = {
  "its words changed": ({ world }) => world.reword,
  "its job lost it and took it again": ({ world, job }) => world.retake(job),
  "its job ended": ({ world, job }) => world.end(job),
} satisfies Record<
  string,
  (made: Effect.Success<ReturnType<typeof accepted>>) => Effect.Effect<unknown, unknown, never>
>;
// Plants: do not look at the reservation's version; look at the ticket only before the look at the worktree.
for (const [what, move] of Object.entries(MOVES))
  it.effect(
    `E5 an edit is no longer verified once ${what}, also when that happens during the look at its worktree`,
    () =>
      Effect.gen(function* () {
        for (const during of [false, true]) {
          const made = yield* accepted();
          const { world, check } = made;
          if (during) world.hitches.push("container");
          else yield* move(made);
          const reads = () => world.calls.filter((name) => name === "read").length;
          const before = reads();
          const checking = yield* Effect.forkChild(check("c1"));
          if (during) {
            yield* TestClock.adjust("1 second").pipe(
              Effect.repeat({ while: () => reads() === before }),
            );
            yield* move(made);
          }
          expect(yield* inTime(Fiber.join(checking)), String(during)).toEqual(failed("moved"));
          expect((yield* world.rows).map(({ _tag }) => _tag)).toEqual([
            "asked",
            "taken",
            "accepted",
          ]);
        }
      }).pipe(Effect.scoped),
  );

// Plants: leave out the comparison of the files, of the index, of how many commits there are, or of their ids.
it.effect.each<{ what: string; left: Left; answer: object }>([
  { what: "nothing", left: good, answer: { _tag: "verified" } },
  { what: "a file alone", left: { ...good, files: { "a.ts": "" } }, answer: failed("changed") },
  {
    what: "the index alone",
    left: { ...good, index: { "a.ts": "" }, files: { "a.ts": null } },
    answer: failed("changed"),
  },
  {
    what: "one more commit that changes no file",
    left: { commits: [laws, build, { message: "more\n", changes: {} }] },
    answer: failed("changed"),
  },
  {
    what: "the message of a commit",
    left: { commits: [laws, { ...build, message: "other\n" }] },
    answer: failed("changed"),
  },
])("E6 a worktree that changed after its edit was taken is not verified: $what", (arm) =>
  Effect.gen(function* () {
    const { world, job, check } = yield* accepted();
    yield* world.rework(job, arm.left);
    expect(yield* check("c1")).toMatchObject(arm.answer);
  }).pipe(Effect.scoped),
);

// Plants: ask for the work `plan`; ask with the reservation's version plus one.
it.effect(
  "E7 a turn is asked to be paid for as the work, the reservation and the words it is for",
  () =>
    Effect.gen(function* () {
      const { world, job } = yield* accepted();
      yield* world.retake(job);
      const ask = yield* world.open();
      yield* yield* ask({ kind: "write", id: "w2", by: job.step, data: world.data });
      const { brief, plan } = world.data;
      const message = { _tag: "write", data: { brief, plan } };
      expect([...world.turns].map(([reference, { asked }]) => [reference, asked])).toEqual(
        world.paid.map((reference, at) => [
          reference,
          {
            request: ["/packs/fabrika/work/edit", "v", "w" + (at + 1)],
            message,
            input: {
              reference,
              agent,
              work: '{"ticket":1,"kind":"land"}',
              reservation: at === 0 ? 1 : 3,
              // A8: both name the brief their job took, by the version a person would work out from the file.
              about: JSON.stringify({
                ticket: 1,
                revision: 2,
                roleBrief: versionOf(texts.builder),
              }),
            },
          },
        ]),
      );
      expect(world.paid).toHaveLength(2);
    }).pipe(Effect.scoped),
);

// Plant: take the request for the saved one without a look.
it.effect(
  "E7 a request that is not the saved one pays for nothing, saves nothing and is not answered",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const job = yield* world.job(20);
      const ask = yield* world.open();
      const { brief, plan } = world.data;
      for (const [id, saved] of Object.entries({
        brief: { brief: { ...brief, body: "Something else" }, plan },
        plan: { brief, plan: { ...plan, version: "v2" } },
      }))
        void (yield* ask({ kind: "write", id, by: job.step, data: world.data, saved }));
      yield* settle;
      expect(world.issued).toEqual([]);
      expect(yield* world.rows).toEqual([]);
      const { edit } = (yield* yield* ask({
        kind: "write",
        id: "w1",
        by: job.step,
        data: world.data,
      })) as { edit: Edit };
      const saved = { edit: { ...edit, turn: "another" } };
      void (yield* ask({ kind: "check", id: "c1", by: job.step, data: { edit }, saved }));
      yield* settle;
      expect(world.answers.map(({ id }) => id)).toEqual(["w1"]);
      expect((yield* world.rows).map(({ _tag }) => _tag)).toEqual(["asked", "taken", "accepted"]);
    }).pipe(Effect.scoped),
);

// Plants: tell the builder the criteria that are met; tell it the ones that were dropped.
it.effect("E8 the builder is told the open criteria, and not one that is met or dropped", () =>
  Effect.gen(function* () {
    const world = yield* building;
    const { env, job } = world;
    const lines = connectCriteria(env, env.db);
    for (const [n, words] of ["Dark tea", "Cold milk"].entries())
      yield* world.add("add-" + n, words);
    yield* lines.drop("drop", { ...first, criterion: 2 });
    const evidence = proof({ ...first, criterion: 3 });
    yield* lines.meet(
      "meet",
      { ...first, criterion: 3 },
      evidence,
      verified(evidence, "Cold milk"),
    );
    const brief = yield* env.read();
    expect(brief.criteria.map(({ state }) => state)).toEqual(["open", "dropped", "met"]);
    const { step } = yield* job(20, brief);
    const ask = yield* world.open();
    const data = { brief, plan: brief.plan! };
    expect(yield* yield* ask({ kind: "write", id: "w1", by: step, data })).toMatchObject({
      _tag: "edited",
    });
    const [turn] = world.turns.values();
    expect(turn!.text).toContain("Keyboard access");
    for (const words of ["Dark tea", "Cold milk"]) expect(turn!.text).not.toContain(words);
  }).pipe(Effect.scoped),
);

/** The kinds of private calls and of rows, over all lives, and what a finished write leaves. */
const over = Effect.fnUntraced(function* (world: World) {
  const [asked, , ended] = (yield* world.rows) as readonly {
    readonly reference?: string;
    readonly edit?: Edit;
  }[];
  expect((yield* world.rows).map(({ _tag }) => _tag).slice(0, 3)).toEqual([
    "asked",
    "taken",
    "accepted",
  ]);
  expect(world.paid).toEqual([asked!.reference]);
  expect((yield* world.refs).map(({ commit }) => commit)).toEqual([
    ended!.edit!.commits.at(-1)!.commit,
  ]);
  expect(world.answers[0]).toEqual({ id: "w1", answer: { _tag: "edited", edit: ended!.edit } });
  // Its session's commit was saved first, for the outermost job.
  const { parent } = asked as { readonly parent?: string };
  for (const each of world.issued) expect(each).toMatchObject({ job: world.outer, commit: parent });
  // The first thing a job sends is its prompt. A setting before it could cost the job its session.
  expect(world.issued[0]).toMatchObject({ kind: "prompt" });
});
// Plants: issue the prompt without `ask`; take the starting commit for the job that holds the ticket and not for the outermost one; name the brief
// of today's build in the turn; take the briefs again at each life.
it.effect(
  "E7 each private prompt has its session's commit saved before it, the one its edit will stand on, also after a stop at any point up to the paid turn",
  () =>
    Effect.gen(function* () {
      /** One write that is stopped at its `at`th call, if one is given, and started again. */
      const wrote = Effect.fnUntraced(function* (at?: number, when: "before" | "after" = "after") {
        const world = yield* building;
        const { step, owner } = yield* world.job(20);
        const life = Effect.gen(function* () {
          const ask = yield* world.open();
          return yield* yield* ask({ kind: "write", id: "w1", by: step, data: world.data });
        }).pipe(Effect.scoped);
        world.goOn();
        /** The words of the build whose briefs the job took: the first one that saved them for it. */
        let took = texts;
        if (at !== undefined) {
          const hit = yield* world.stopAt(at + 1, when);
          yield* Effect.raceFirst(Effect.asVoid(life), hit);
          world.goOn();
          // Whoever stopped, the branch went on before the work did, and the next life is a build with other role briefs.
          yield* world.move(id(world.elsewhere));
          world.script.briefs = changed;
          if (!(yield* world.held).some(({ type }) => type === "role-briefs")) took = later;
        }
        expect(yield* inTime(life)).toMatchObject({ _tag: "edited" });
        const [asked] = (yield* world.rows) as readonly { readonly parent?: string }[];
        const wanted = { kind: "prompt", job: world.outer, commit: asked!.parent };
        expect(new Set(world.issued.map((each) => JSON.stringify(each)))).toEqual(
          new Set([JSON.stringify(wanted)]),
        );
        expect(yield* world.pins).toMatchObject([{ job: world.outer, commit: asked!.parent }]);
        const session = yield* world.sessionOf(world.originOf(owner.id));
        expect(Option.getOrThrow(session)).toMatchObject({
          job: world.outer,
          commit: asked!.parent,
          edits: true,
        });
        // A3 and A8: the session and its paid turn name the brief that the job took, and a job that had taken one keeps it.
        const roleBrief = versionOf(took.builder);
        expect(Option.getOrThrow(session)).toMatchObject({ roleBrief });
        const abouts = [...world.turns.values()].flatMap(({ asked }) =>
          asked ? [(asked as { input: { about: string } }).input.about] : [],
        );
        expect(abouts).toEqual([JSON.stringify({ ticket: 1, revision: 2, roleBrief })]);
        return [...world.calls];
      });
      const calls = yield* wrote();
      const paying = calls.indexOf("ask");
      expect(calls.slice(0, paying)).toEqual(expect.arrayContaining(["head", "issue"]));
      for (let at = 0; at <= paying; at++)
        for (const when of ["before", "after"] as const) yield* wrote(at, when);
    }).pipe(Effect.scoped),
);

// A5. Plants: take the briefs for the job that holds the ticket; for the step that asks.
it.effect(
  "A5 a second session of the same outermost job works by the brief that the first one took",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const jobs = [];
      for (const n of [20, 30]) {
        const job = yield* world.job(n);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const ask = yield* world.open();
            const asked = { kind: "write", id: "w" + n, by: job.step, data: world.data } as const;
            expect(yield* yield* ask(asked)).toMatchObject({ _tag: "edited" });
          }),
        );
        yield* world.end(job);
        jobs.push(job);
        world.script.briefs = changed;
      }
      const roleBrief = versionOf(texts.builder);
      for (const { owner } of jobs)
        expect(Option.getOrThrow(yield* world.sessionOf(world.originOf(owner.id)))).toMatchObject({
          job: world.outer,
          roleBrief,
        });
      const abouts = [...world.turns.values()].map(
        ({ asked }) => (asked as { input: { about: string } }).input.about,
      );
      expect(abouts).toEqual(
        [1, 2].map(() => JSON.stringify({ ticket: 1, revision: 2, roleBrief })),
      );
      // The outermost job is the one that the project's own start line gives, and never a step of it.
      const taken = (yield* world.held).filter(({ type }) => type === "role-briefs");
      expect(taken).toMatchObject([{ body: { job: world.outer } }]);
    }).pipe(Effect.scoped),
);

// A6 and A7. Plants: look at the caller's own role alone; take white space for words; take the starting commit first; ask for the turn first.
it.effect(
  "A6 a bad role brief ends a write before anything is saved or paid, whoever's it is, and the room is told which one",
  () =>
    Effect.gen(function* () {
      for (const role of roles)
        for (const how of ["missing", "blank", "encoding"] as const) {
          const name = role + ", " + how;
          const world = yield* building;
          world.script.briefs = broken(role, how);
          expect(yield* wrote(world), name).toEqual(stuck(`no_${role}_brief`));
          expect(world.issued, name).toEqual([]);
          expect(world.calls, name).not.toContain("ask");
          expect(yield* world.held, name).toEqual([]);
          expect(
            (yield* world.rows).map(({ _tag }) => _tag),
            name,
          ).toEqual(["stuck"]);
        }
      // The file is put right and `kalfa` is built again. Nothing of the refused job is in the way of the next one.
      const world = yield* building;
      world.script.briefs = broken("reviewer", "missing");
      const job = yield* world.job(20);
      const write = (id: string) =>
        Effect.gen(function* () {
          const ask = yield* world.open();
          return yield* yield* ask({ kind: "write", id, by: job.step, data: world.data });
        }).pipe(Effect.scoped);
      expect(yield* write("w1")).toEqual(stuck("no_reviewer_brief"));
      world.script.briefs = briefs;
      expect(yield* write("w2")).toMatchObject({ _tag: "edited" });
    }).pipe(Effect.scoped),
);

// Plants: ask again after every no; take a no for a fault of the paying computer; say the end of it and not its kind.
it.effect(
  "E3 a session on another commit, a commit that is not ours and a branch that is not there end a write before any turn, and a host that is away is asked again",
  () =>
    Effect.gen(function* () {
      for (const [what, prepare, says] of [
        [
          "another commit",
          (world: World, job: string) =>
            world.saveSession(world.originOf(job), id(world.elsewhere)),
          ["refused", "denied"],
        ],
        [
          "not ours",
          (world: World) => Effect.sync(() => void (world.script.head = nowhere)),
          ["refused", "invalid"],
        ],
        [
          "no branch",
          (world: World) => Effect.sync(() => void (world.script.head = "gone")),
          ["refused", "invalid"],
        ],
        ["away", (world: World) => Effect.sync(() => void (world.script.head = "down")), null],
      ] as const) {
        const world = yield* building;
        const { step, owner } = yield* world.job(20);
        yield* prepare(world, owner.id);
        const ask = yield* world.open();
        const { answer, lines } = yield* overheard(
          inTime(Effect.flatten(ask({ kind: "write", id: "w1", by: step, data: world.data }))),
        );
        // Nobody in the room is told the kind, so the one who runs the computer finds it here.
        const told = lines.map((line) => (line as readonly unknown[])[0]);
        expect(
          told.filter((line) => String(line).startsWith("an edit cannot start")),
          what,
        ).toEqual(says === null ? [] : [["an edit cannot start", says[1]]]);
        if (says === null) {
          expect(answer, what).toMatchObject({ _tag: "edited" });
          expect(
            world.calls.filter((call) => call === "head"),
            what,
          ).toHaveLength(2);
          expect(world.paid, what).toHaveLength(1);
          continue;
        }
        expect(answer, what).toEqual(stuck(says[0]));
        expect(world.issued, what).toEqual([]);
        expect(world.paid, what).toEqual([]);
        expect(
          (yield* world.rows).map(({ _tag }) => _tag),
          what,
        ).toEqual(["stuck"]);
      }
    }).pipe(Effect.scoped),
);
// Plant: look for the end only after the prompt is sent.
it.effect(
  "E3 a builder that is stopped before its prompt reaches it ends the write, though nothing can be sent to it any more",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      world.script.stops = true;
      expect(yield* inTime(wrote(world))).toEqual(stuck("refused"));
      expect(world.paid).toEqual([]);
      expect((yield* world.rows).map(({ _tag }) => _tag)).toEqual(["asked", "taken", "stuck"]);
    }).pipe(Effect.scoped),
);
// Plants: save `accepted` before the ref; send before `asked` is saved; send a setting before the prompt.
it.effect(
  "E7 stopped before or after any one call and started again, a write and its check give one paid turn, one edit, one kept ref and one answer each",
  () =>
    Effect.gen(function* () {
      const whole = yield* building;
      const work = Effect.fnUntraced(function* (
        world: World,
        by: Effect.Success<ReturnType<World["job"]>>["step"],
      ) {
        const ask = yield* world.open();
        const { edit } = (yield* yield* ask({ kind: "write", id: "w1", by, data: world.data })) as {
          edit: Edit;
        };
        return yield* yield* ask({ kind: "check", id: "c1", by, data: { edit } });
      }, Effect.scoped);
      const { step } = yield* whole.job(20);
      whole.goOn();
      yield* work(whole, step);
      yield* over(whole);
      const calls = [...whole.calls];
      // Each port is one of them, so no step is left out below.
      expect(new Set(calls)).toEqual(
        new Set([
          "ledger",
          "find",
          "head",
          "issue",
          "ask",
          "send",
          "outcome",
          "origin",
          "home",
          "read",
          "ref",
          "answer",
        ]),
      );
      for (const when of ["before", "after"] as const)
        for (const at of calls.keys()) {
          const world = yield* building;
          const job = yield* world.job(20);
          const hit = yield* world.stopAt(at + 1, when);
          yield* Effect.raceFirst(Effect.asVoid(work(world, job.step)), hit);
          const name = `${when} ${at + 1}, ${calls[at]}`;
          expect(world.calls, name).toHaveLength(at + 1);
          world.goOn();
          expect(yield* inTime(work(world, job.step)), name).toMatchObject({ _tag: "verified" });
          yield* over(world);
          expect(
            world.answers.map(({ id }) => id),
            name,
          ).toEqual(["w1", "c1"]);
        }
    }).pipe(Effect.scoped),
);

/** The same laws, and other words in the file they are for. */
const iced: Left = { commits: [laws, { ...build, changes: { "src/tea.ts": "iced" } }] };
const tagsOf = (rows: readonly { readonly _tag: string; readonly request?: string }[]) =>
  rows.map(({ _tag, request }) => `${_tag} ${request}`);
// Plants: look for an earlier write only when the row is saved, which makes a new private prompt at each look; look for it only before the
// prompt is made, which lets two that start together both begin.
it.effect(
  "E7 two writes of one job take turns in its worktree, and each edit holds its own turn's commits",
  () =>
    Effect.gen(function* () {
      for (const how of ["one after the other", "at once"] as const) {
        const world = yield* building;
        const { step: by } = yield* world.job(20);
        const ask = yield* world.open();
        const write = (id: string) =>
          Effect.flatMap(ask({ kind: "write", id, by, data: world.data }), Effect.forkChild);
        world.script.outcome = "running";
        // Together both find no earlier write, and each has its prompt under way before the other has its row.
        const gate = yield* Deferred.make<void>();
        if (how === "at once") world.script.issuing = gate;
        const one = yield* write("w1");
        if (how === "one after the other") yield* settle;
        const two = yield* write("w2");
        yield* settle;
        if (how === "at once")
          expect(world.calls.filter((name) => name === "issue")).toHaveLength(2);
        yield* Deferred.succeed(gate, undefined);
        yield* settle;
        yield* settle;
        // The one that waits looks again each second, and its prompt is saved no more for that.
        expect(world.issued, how).toHaveLength(how === "at once" ? 2 : 1);
        expect(world.paid, how).toHaveLength(1);
        const [first, ...none] = tagsOf(yield* world.rows);
        expect(none, how).toEqual([first === "asked w1" ? "taken w1" : "taken w2"]);
        world.script.left = iced;
        const [turn] = [...world.turns.values()].filter(({ sent }) => sent);
        turn!.outcome = { how: "ended", reason: "end_turn" };
        world.script.outcome = { how: "ended", reason: "end_turn" };
        const edits = yield* Effect.map(
          inTime(Effect.all([Fiber.join(one), Fiber.join(two)])),
          (all) => all as unknown as readonly { readonly edit: Edit }[],
        );
        const order = first === "asked w1" ? ["w1", "w2"] : ["w2", "w1"];
        expect(tagsOf(yield* world.rows).slice(2), how).toEqual([
          `accepted ${order[0]}`,
          `asked ${order[1]}`,
          `taken ${order[1]}`,
          `accepted ${order[1]}`,
        ]);
        expect(world.paid, how).toHaveLength(2);
        expect(world.together(), how).toBe(0);
        expect(new Set(edits.map(({ edit }) => edit.tree)).size, how).toBe(2);
        expect((yield* world.refs).map(({ commit }) => commit).toSorted(), how).toEqual(
          edits.map(({ edit }) => edit.commits.at(-1)!.commit).toSorted(),
        );
      }
    }).pipe(Effect.scoped),
);

/** Where an earlier write of the job stood when its process ended for good, how it ends then, and the turns that are paid for in all. */
const LEFT_AT = {
  "before the ask": ["stuck", 1],
  "before it is saved that the ask was taken": ["stuck", 1],
  "before the send": ["stuck", 1],
  "while its turn runs": ["accepted", 2],
  "after its turn ended": ["accepted", 2],
} as const;
// Plants: wait for a write whose process is gone; send its prompt though nothing says that its ask was taken; end it as refused without a look at
// its turn.
for (const [when, [end, turns]] of Object.entries(LEFT_AT))
  it.effect(
    "E7 a later write ends an earlier one whose process is gone, and then takes its own turn: " +
      when,
    () =>
      Effect.gen(function* () {
        const world = yield* building;
        const { step: by } = yield* world.job(20);
        const write = Effect.fnUntraced(function* (id: string) {
          const ask = yield* world.open();
          return yield* yield* ask({ kind: "write", id, by, data: world.data });
        }, Effect.scoped);
        world.script.outcome = "running";
        if (end === "stuck") {
          const whole = yield* building;
          const { step } = yield* whole.job(20);
          whole.goOn();
          const ask = yield* whole.open();
          yield* yield* ask({ kind: "write", id: "w1", by: step, data: whole.data });
          const at = whole.calls.indexOf(when === "before the send" ? "send" : "ask") + 1;
          const hit = yield* world.stopAt(at, when.startsWith("before it") ? "after" : "before");
          yield* Effect.raceFirst(Effect.asVoid(write("w1")), hit);
          world.goOn();
        } else {
          const first = yield* Effect.forkChild(write("w1"));
          yield* settle;
          yield* Fiber.interrupt(first);
          expect(world.paid).toHaveLength(1);
        }
        const over = () => {
          for (const turn of world.turns.values())
            if (turn.sent) turn.outcome ??= { how: "ended", reason: "end_turn" };
        };
        if (when === "after its turn ended") over();
        world.script.ended.add("w1");
        world.script.left = iced;
        const second = yield* Effect.forkChild(write("w2"));
        yield* settle;
        if (when === "while its turn runs") {
          expect(tagsOf(yield* world.rows)).toEqual(["asked w1", "taken w1"]);
          expect(world.paid).toHaveLength(1);
        }
        world.script.outcome = { how: "ended", reason: "end_turn" };
        over();
        expect(yield* inTime(Fiber.join(second))).toMatchObject({ _tag: "edited" });
        const noted = end === "accepted" || when === "before the send";
        expect(tagsOf(yield* world.rows)).toEqual([
          "asked w1",
          ...(noted ? ["taken w1"] : []),
          `${end} w1`,
          "asked w2",
          "taken w2",
          "accepted w2",
        ]);
        // A prompt whose ask may not have been taken is never sent: it would hold the builder's next ones for good.
        expect(world.sent()).toBe(noted ? 2 : 1);
        expect(world.paid).toHaveLength(turns);
        expect(world.together()).toBe(0);
        expect(world.answers.map(({ id }) => id)).toEqual(["w2"]);
        expect(yield* world.refs).toHaveLength(turns);
      }).pipe(Effect.scoped),
  );

// Plant: end an earlier write whose process is held.
it.effect(
  "E7 an earlier write whose process is held is left alone until that process is back",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const { step: by } = yield* world.job(20);
      const write = (id: string) => ({ kind: "write", id, by, data: world.data }) as const;
      world.script.outcome = "running";
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ask = yield* world.open();
          void (yield* ask(write("w1")));
          yield* settle;
        }),
      );
      const over = { how: "ended", reason: "end_turn" } as const;
      for (const turn of world.turns.values()) turn.outcome = over;
      world.script.outcome = over;
      world.script.held.add("w1");
      const ask = yield* world.open();
      const first = yield* Effect.forkChild(yield* ask(write("w1")));
      const second = yield* Effect.forkChild(yield* ask(write("w2")));
      yield* settle;
      expect(tagsOf(yield* world.rows)).toEqual(["asked w1", "taken w1"]);
      expect(world.calls).not.toContain("home");
      world.script.held.delete("w1");
      world.script.left = iced;
      yield* inTime(Effect.all([Fiber.join(first), Fiber.join(second)]));
      expect(tagsOf(yield* world.rows)).toEqual([
        "asked w1",
        "taken w1",
        "accepted w1",
        "asked w2",
        "taken w2",
        "accepted w2",
      ]);
    }).pipe(Effect.scoped),
);

// Plant: take an ask that got no answer for a no.
it.effect("E3 an ask to be paid for that the project cannot take now is asked again", () =>
  Effect.gen(function* () {
    const world = yield* building;
    const { step: by } = yield* world.job(20);
    world.script.refusal = "unavailable";
    const ask = yield* world.open();
    const answer = yield* Effect.forkChild(
      yield* ask({ kind: "write", id: "w1", by, data: world.data }),
    );
    yield* TestClock.adjust("70 seconds").pipe(
      Effect.repeat({ while: () => world.calls.filter((name) => name === "ask").length < 3 }),
    );
    expect(tagsOf(yield* world.rows)).toEqual(["asked w1"]);
    expect(world.sent()).toBe(0);
    world.script.refusal = undefined;
    expect(yield* inTime(Fiber.join(answer))).toMatchObject({ _tag: "edited" });
    expect(world.paid).toHaveLength(1);
    expect(world.issued).toHaveLength(1);
  }).pipe(Effect.scoped),
);

// Plant: end an earlier write while its process still works on it.
for (const fate of ["Live", "Gone"] as const)
  it.effect(
    `E7 a write whose ask to be paid for is slow is ended by itself, or by a later one when its process is gone: ${fate}`,
    () =>
      Effect.gen(function* () {
        const world = yield* building;
        const { step: by } = yield* world.job(20);
        const ask = yield* world.open();
        const gate = yield* Deferred.make<void>();
        world.script.late.set("w1", gate);
        const write = (id: string) =>
          Effect.flatMap(ask({ kind: "write", id, by, data: world.data }), Effect.forkChild);
        const first = yield* write("w1");
        yield* settle;
        if (fate === "Gone") world.script.ended.add("w1");
        const second = yield* write("w2");
        yield* settle;
        const rows = tagsOf(yield* world.rows);
        yield* Deferred.succeed(gate, undefined);
        world.script.left = iced;
        const one = yield* inTime(Fiber.join(first));
        yield* inTime(Fiber.join(second));
        const all = [
          "asked w1",
          ...(fate === "Live" ? ["taken w1", "accepted w1"] : ["stuck w1"]),
          "asked w2",
          "taken w2",
          "accepted w2",
        ];
        expect(rows).toEqual(fate === "Live" ? ["asked w1"] : all);
        expect(tagsOf(yield* world.rows)).toEqual(all);
        expect(one).toMatchObject(fate === "Live" ? { _tag: "edited" } : stuck("refused"));
        expect(world.paid).toHaveLength(fate === "Live" ? 2 : 1);
      }).pipe(Effect.scoped),
  );

// Plant: let a second end stand beside the first.
it.effect("E7 the first end of a write stays, though its own ask comes back refused after it", () =>
  Effect.gen(function* () {
    const world = yield* building;
    const { step: by } = yield* world.job(20);
    const write = (id: string) => ({ kind: "write", id, by, data: world.data }) as const;
    world.script.outcome = "running";
    yield* Effect.scoped(
      Effect.gen(function* () {
        const ask = yield* world.open();
        void (yield* ask(write("w1")));
        yield* settle;
      }),
    );
    expect(world.paid).toHaveLength(1);
    const over = { how: "ended", reason: "end_turn" } as const;
    for (const turn of world.turns.values()) turn.outcome = over;
    world.script.outcome = over;
    const gate = yield* Deferred.make<void>();
    world.script.late.set("w1", gate);
    const ask = yield* world.open();
    const first = yield* Effect.forkChild(yield* ask(write("w1")));
    yield* settle;
    world.script.ended.add("w1");
    world.script.left = iced;
    yield* inTime(yield* ask(write("w2")));
    yield* Deferred.succeed(gate, undefined);
    expect(yield* inTime(Fiber.join(first))).toMatchObject({ _tag: "edited" });
    expect(tagsOf(yield* world.rows)).toEqual([
      "asked w1",
      "taken w1",
      "accepted w1",
      "asked w2",
      "taken w2",
      "accepted w2",
    ]);
  }).pipe(Effect.scoped),
);

// Plant: let two of them end one write.
it.effect(
  "E7 a write whose process ends while its turn runs is ended once, though a later one asks for its end too",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const { step: by } = yield* world.job(20);
      const ask = yield* world.open();
      world.script.outcome = "running";
      void (yield* ask({ kind: "write", id: "w1", by, data: world.data }));
      yield* settle;
      world.script.ended.add("w1");
      const second = yield* Effect.forkChild(
        yield* ask({ kind: "write", id: "w2", by, data: world.data }),
      );
      yield* settle;
      expect(world.paid).toHaveLength(1);
      world.script.left = iced;
      world.script.outcome = { how: "ended", reason: "end_turn" };
      for (const turn of world.turns.values()) turn.outcome = { how: "ended", reason: "end_turn" };
      expect(yield* inTime(Fiber.join(second))).toMatchObject({ _tag: "edited" });
      expect(tagsOf(yield* world.rows)).toEqual([
        "asked w1",
        "taken w1",
        "accepted w1",
        "asked w2",
        "taken w2",
        "accepted w2",
      ]);
      expect(world.calls.filter((name) => name === "ref")).toHaveLength(2);
      expect(world.calls.filter((name) => name === "home")).toHaveLength(2);
    }).pipe(Effect.scoped),
);

// Plant: accept the second edit without a look at the whole line.
it.effect(
  "E7 a second write of a job stands on the same commit as its first and leaves the first one's commits kept",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const job = yield* world.job(20);
      const ask = yield* world.open();
      const write = Effect.fnUntraced(function* (id: string) {
        return (yield* yield* ask({ kind: "write", id, by: job.step, data: world.data })) as {
          edit: Edit;
        };
      });
      const first = yield* write("w1");
      // The branch is somewhere else by now.
      yield* world.move(id(first.edit.commits[0].commit));
      world.script.left = { commits: [laws, { ...build, changes: { "src/tea.ts": "hot" } }] };
      const second = yield* write("w2");
      expect(second.edit.parent).toBe(world.base);
      expect(second.edit.tree).not.toBe(first.edit.tree);
      expect((yield* world.refs).map(({ commit }) => commit).toSorted()).toEqual(
        [first, second].map(({ edit }) => edit.commits.at(-1)!.commit).toSorted(),
      );
      expect(world.paid).toHaveLength(2);
      // The first one is over: its worktree holds the second now.
      const check = Effect.fnUntraced(function* (id: string, { edit }: { edit: Edit }) {
        return yield* yield* ask({ kind: "check", id, by: job.step, data: { edit } });
      });
      expect(yield* check("c1", first)).toEqual(failed("changed"));
      expect(yield* check("c2", second)).toMatchObject({ _tag: "verified" });
    }).pipe(Effect.scoped),
);

// Plants: write the rules into the text by hand; judge with the default patterns.
it.effect("E10 the rules a builder is told are the ones its commits are held to", () =>
  Effect.gen(function* () {
    const three = { commits: [...good.commits, commit(3)] };
    const spec: Left = { commits: [{ message: "s\n", changes: { "spec/tea.md": "" } }, build] };
    for (const [asks, left, answer, says] of [
      [{ commits: 2, tests: TESTS }, good, { _tag: "edited" }, "Make exactly 2 commits"],
      [
        { commits: 2, tests: TESTS },
        three,
        stuck("commits"),
        "one that matches `**/*.test.*` or `**/*.test-support.*`",
      ],
      [{ commits: 3, tests: TESTS }, three, { _tag: "edited" }, "Make exactly 3 commits"],
      [{ commits: 3, tests: TESTS }, good, stuck("commits"), "Make exactly 3 commits"],
      [
        { commits: 1, tests: TESTS },
        { commits: [laws] },
        { _tag: "edited" },
        "Make exactly 1 commit,",
      ],
      [{ commits: 2, tests: ["spec/**"] }, spec, { _tag: "edited" }, "one that matches `spec/**`"],
      [{ commits: 2, tests: ["spec/**"] }, good, stuck("tests"), "one that matches `spec/**`"],
      [{ commits: 2, tests: [] }, spec, { _tag: "edited" }, null],
    ] as const) {
      const world = yield* building;
      world.script.left = left;
      const { step } = yield* world.job(20);
      const ask = yield* world.open(asks.tests, asks.commits);
      const what = JSON.stringify([asks, left]);
      expect(
        yield* yield* ask({ kind: "write", id: "w1", by: step, data: world.data }),
        what,
      ).toMatchObject(answer);
      const [turn] = world.turns.values();
      const { text } = rulesOf(asks);
      expect(turn!.text).toContain(text);
      if (says === null) expect(text).not.toContain("test");
      else expect(text).toContain(says);
      // The work itself is told too.
      for (const { words } of world.before.criteria) expect(turn!.text).toContain(words);
      for (const part of ["Help", "Link to support", "Warm the pot first.", "Use the small pot."])
        expect(turn!.text).toContain(part);
    }
  }).pipe(Effect.scoped),
);

// Plants: put the message of a commit in `accepted`; log the whole error of a pending edit; read the rules' files with spans on.
it.effect(
  "E8 no row, answer, span or log line holds a prompt, a plan, a folder, a caller, a path, a message or what git said",
  () =>
    Effect.gen(function* () {
      const world = yield* buildingOn(undefined, MARK);
      world.script.left = {
        commits: [
          { message: MARK, changes: { [`${MARK}/a.test.ts`]: MARK } },
          { message: MARK, changes: { [`src/${MARK}.ts`]: MARK } },
        ],
      };
      world.hitches.push("ours", "container", "worktree");
      world.broken.add("diff").add("moveRef");
      const { step } = yield* world.job(20);
      const { heard, spans, lines } = yield* overheard(
        Effect.gen(function* () {
          const ask = yield* world.open();
          const { edit } = (yield* yield* ask({
            kind: "write",
            id: "w1",
            by: step,
            data: world.data,
          })) as { edit: Edit };
          world.hitches.push("ours", "late", "container");
          yield* yield* ask({ kind: "check", id: "c1", by: step, data: { edit } });
          // What was never an edit is told in the same few words.
          world.script.left = { commits: [], files: { [MARK]: MARK } };
          yield* yield* ask({ kind: "write", id: "w2", by: step, data: world.data });
        }).pipe(Effect.scoped, inTime),
      );
      // It does watch: both kinds are there, and the mark did reach the builder.
      expect(spans).toContain("git.checkWorktree");
      expect(lines).not.toEqual([]);
      expect(world.broken.size).toBe(0);
      expect([...world.turns.values()][0]!.text).toContain(MARK);
      expect(heard.filter((each) => each.includes(MARK))).toEqual([]);
      expect(JSON.stringify([yield* world.rows, world.answers, yield* world.refs])).not.toContain(
        MARK,
      );
    }).pipe(Effect.scoped),
);
