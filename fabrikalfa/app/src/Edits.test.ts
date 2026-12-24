// The laws of the service behind `edit` and `verify` that need no real git: what an edit is, how each turn and each fault is told, and what a
// stop at any call leaves. What real git makes of a builder's worktree is in Edits.integration.test.ts.
import { expect, it } from "@effect/vitest";
import * as edit from "@kalfa/fabrika/work/edit";
import { CommitId } from "@kalfa/git/CommitId";
import { Ledger } from "@kalfa/ledger";
import { Program, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  Result,
  Schema,
  Scope,
  Stream,
} from "effect";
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
  breakText,
  briefs,
  changed,
  later,
  roles,
  texts,
  versionOf,
} from "./RoleBriefs.test-support.ts";
import { nowhere } from "./SessionFiles.test-support.ts";
import { agent, request, journalOf } from "./Tracker.test-support.ts";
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
  expect(world.answers[0]).toEqual({
    id: "w1",
    answer: { _tag: "edited", edit: ended!.edit, made: 2 },
  });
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
      // B9: a session is told what it is, so each prompt is the task alone.
      for (const { text } of world.turns.values())
        for (const { builder } of [texts, later]) expect(text).not.toContain(builder.trim());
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

// Plants: treat a broken text as an outage, so the write waits for ever.
it.effect(
  "B10 a builder's brief whose saved text does not fit ends a write before its turn, and the room is told which one",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      yield* breakText(world.files, texts.builder).pipe(
        Effect.provideService(Ledger, world.ledger),
      );
      expect(yield* wrote(world)).toEqual(stuck("no_builder_brief"));
      expect(world.issued).toEqual([]);
      expect(world.calls).not.toContain("ask");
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
      const { least, most } = { least: asks.commits, most: asks.commits };
      const text = rulesOf({ commits: { least, most }, tests: asks.tests }).text(world.base);
      expect(turn!.text).toContain(text);
      expect(text).toContain("commit `" + world.base + "`");
      if (says === null) expect(text).not.toContain("test");
      else expect(text).toContain(says);
      // The work itself is told too.
      for (const { words } of world.before.criteria) expect(turn!.text).toContain(words);
      for (const part of ["Help", "Link to support", "Warm the pot first.", "Use the small pot."])
        expect(turn!.text).toContain(part);
    }
  }).pipe(Effect.scoped),
);

// Plants: put the message of a commit in `accepted`; save the edit of a check with its no; log the whole error of a pending edit; read the rules' files with spans on.
it.effect(
  "E8 no row, answer, span or log line holds a prompt, a plan, the notes of a fix, a folder, a caller, a path, a message or what git said",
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
          const strange = { edit: { ...edit, job: MARK } };
          expect(yield* yield* ask({ kind: "check", id: "c2", by: step, data: strange })).toEqual(
            failed("other"),
          );
          // The notes of a fix are as private, also when its session is asked for again and when it is not done.
          world.script.resume.push("away");
          const fix = { kind: "fix", by: step, data: { notes: MARK + " again" } } as const;
          world.script.left = {
            commits: [{ message: MARK, changes: { [`src/${MARK}.ts`]: "x" } }],
            from: "here",
          };
          expect(yield* yield* ask({ ...fix, id: "f1" })).toMatchObject({ _tag: "edited" });
          world.script.outcome = { how: "stuck" };
          expect(yield* yield* ask({ ...fix, id: "f2" })).toEqual(stuck("cut"));
          world.script.outcome = { how: "ended", reason: "end_turn" };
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
      for (const { text } of [...world.turns.values()].slice(1, 3))
        expect(text).toContain(MARK + " again");
      expect(heard.filter((each) => each.includes(MARK))).toEqual([]);
      const failures = yield* world.failures;
      expect(failures).toHaveLength(1);
      const kept = [yield* world.rows, failures, world.answers, yield* world.refs];
      expect(JSON.stringify(kept)).not.toContain(MARK);
    }).pipe(Effect.scoped),
);

/** The rows, with what a law reads of them. */
const rowsOf = (world: World) =>
  Effect.map(
    world.rows,
    (all) =>
      all as unknown as readonly {
        readonly _tag: string;
        readonly request: string;
        readonly reference: string;
        readonly parent: string;
        readonly edit: Edit;
      }[],
  );
const NOTES = "Use less milk.";
const DONE = { how: "ended", reason: "end_turn" } as const;
interface Edited {
  readonly _tag: string;
  readonly edit: Edit;
  readonly made: number;
}
/** One job, each thing its step can ask, and the service, which can start again. */
const desk = Effect.fnUntraced(function* (world: World, tests?: readonly string[], most?: number) {
  const made = yield* world.job(20);
  const { step: by, owner } = made;
  let scope = yield* Scope.make();
  const opened = Effect.suspend(() =>
    world.open(tests, undefined, most).pipe(Scope.provide(scope)),
  );
  let ask = yield* opened;
  type Data = Parameters<typeof ask>[0]["data"];
  /** Hands over one request, and gives its answer as a fiber. */
  const start = (kind: "write" | "fix" | "check", id: string, data: Data, saved = data) =>
    Effect.flatMap(
      Effect.suspend(() => ask({ kind, id, by, data, saved })),
      (answer) => Effect.forkChild(answer as Effect.Effect<unknown>),
    );
  const end = (fiber: Fiber.Fiber<unknown>) =>
    Effect.map(inTime(Fiber.join(fiber)), (answer) => answer as Edited);
  const startFix = (id: string, notes = NOTES) => start("fix", id, { notes });
  const startWrite = (id: string) => start("write", id, world.data);
  return {
    made,
    job: owner.id as string,
    startFix,
    startWrite,
    end,
    fix: (id: string, notes?: string) => Effect.flatMap(startFix(id, notes), end),
    write: (id: string) => Effect.flatMap(startWrite(id), end),
    /** `saved` is the edit that the saved message names, when that is another one. */
    startCheck: (id: string, edit: Edit, saved = edit) =>
      start("check", id, { edit }, { edit: saved }),
    /** The step of another job asks. */
    strange: (id: string, job: typeof made, edit: Edit) =>
      Effect.flatMap(
        Effect.suspend(() => ask({ kind: "check", id, by: job.step, data: { edit } })),
        (answer) => Effect.forkChild(answer as Effect.Effect<unknown>),
      ),
    check: (id: string, edit: Edit) => Effect.flatMap(start("check", id, { edit }), end),
    /** The service stops, and the agents process with it: no session has its connection any more. */
    restart: Effect.gen(function* () {
      yield* Scope.close(scope, Exit.void);
      world.disconnect();
      scope = yield* Scope.make();
      ask = yield* opened;
    }),
    /** The session a request's turn ran in, by the name of its job, with the commit it was filled with and the one its work is judged from. */
    turnOf: Effect.fnUntraced(function* (request: string) {
      const row = (yield* rowsOf(world)).find(
        (each) => each._tag === "asked" && each.request === request,
      )!;
      const { origin, text } = world.turns.get(row.reference)!;
      const { commit } = Option.getOrThrow(yield* world.sessionOf(origin));
      return {
        reference: row.reference,
        name: origin.work.job,
        filled: commit as string,
        parent: row.parent,
        text,
      };
    }),
  };
});
const lastOf = ({ edit: { commits } }: Edited) => commits.at(-1)!.commit;
/** New commits on top of what is there, or on a commit the worktree knows. */
const more = (from: string, ...ns: readonly number[]): Left => ({ commits: ns.map(commit), from });

/** A commit with a test, whatever an edit before it holds. */
const another = { message: "more laws\n", changes: { "src/more.test.ts": "red" } };
/** How the turn before a fix can end, but for one that was cut off, and what the room hears of it. */
const ENDS: readonly {
  readonly what: string;
  readonly why?: string;
  readonly left?: Left;
  readonly outcome?: World["script"]["outcome"];
  readonly hitches?: readonly Hitch[];
  readonly refused?: "project" | "gone";
  /** Only a first edit can end so. */
  readonly first?: true;
}[] = [
  { what: "accepted" },
  { what: "no commit", why: "commits", left: { commits: [] } },
  { what: "no test", why: "tests", left: { commits: [commit(1), commit(2)] }, first: true },
  { what: "a merge", why: "line", left: { commits: [laws, { ...build, on: "both" }] } },
  {
    what: "a file left over",
    why: "left",
    left: { commits: [another, commit(1)], files: { "src/new.ts": "" } },
  },
  {
    what: "no message",
    why: "message",
    left: { commits: [{ ...another, message: "" }, commit(1)] },
  },
  { what: "too large", why: "size", hitches: ["size"] },
  { what: "not read", why: "worktree", hitches: often("worktree", 4) },
  { what: "a limit", why: "stopped", outcome: { how: "ended", reason: "max_tokens" } },
  { what: "canceled", why: "stopped", outcome: { how: "ended", reason: "cancelled" } },
  { what: "an answer nobody can read", why: "stopped", outcome: { how: "malformed" } },
  { what: "refused by the project", why: "refused", refused: "project" },
  { what: "refused by the computer", why: "refused", outcome: { how: "refused" } },
  { what: "gone before its ask was taken", why: "refused", refused: "gone" },
];
const RESUMES = {
  yes: ["yes"],
  no: ["no"],
  "no session": ["gone"],
  "away, then yes": ["away", "yes"],
} as const satisfies Record<string, World["script"]["resume"]>;
// Plants: a fresh session for each request; ask with the parent in place of the commit the home was filled with; save the prompt before the
// question whether the session goes on; take a refused turn for the last one.
it.effect.each(ENDS)(
  "F1 a fix goes on in the session of the last turn that ran, or in a fresh one when that cannot go on: after $what",
  (before) =>
    Effect.gen(function* () {
      const sentences: Record<string, string> = {
        commits: "the builder left the wrong number of commits",
        tests: "the first commit changes no test",
        line: "the commits are not in one line on the accepted commit",
        left: "there are changes that are in no commit",
        message: "a commit has no message",
        size: "the change is too large to read",
        worktree: "the worktree could not be read",
        stopped: "the builder stopped before it was done",
      };
      for (const edited of before.first ? [false] : [false, true])
        for (const [says, resume] of Object.entries(RESUMES))
          for (const restarts of [false, true]) {
            const name = JSON.stringify({ edited, says, restarts });
            const world = yield* building;
            const at = yield* desk(world);
            let accepted = edited ? yield* at.write("w1") : undefined;

            // The turn before the fix, as this law wants it to end.
            const { left = good, outcome = DONE, hitches = [], refused, why } = before;
            Object.assign(world.script, {
              left: { ...left, ...(edited ? { from: "here" } : {}) },
              outcome,
              refusal: refused === "project" ? "denied" : undefined,
            });
            if (edited && left === good) world.script.left = { ...left, ...more("here", 5) };
            world.hitches.push(...hitches);
            if (refused === "gone") {
              world.script.late.set("b", yield* Deferred.make<void>());
              yield* edited ? at.startFix("b") : at.startWrite("b");
              yield* settle;
              world.script.ended.add("b");
            } else {
              const end = yield* edited ? at.fix("b") : at.write("b");
              if (why === undefined) accepted = end;
              else expect(end, name).toEqual(stuck(why));
            }
            if (restarts) yield* at.restart;
            const prompts = world.turns.size;
            world.resumed.length = 0;

            // What the job stands on, and the turn that ran last, both written from what happened above.
            const stand = accepted ? lastOf(accepted) : world.base;
            const last = why !== "refused" ? "b" : edited ? "w1" : undefined;
            const goesOn = last !== undefined && says !== "no" && says !== "no session";
            // Its place among the turns that the project took. Any other one never touched its session.
            const place = 1 + (edited ? 1 : 0) + (refused === undefined ? 1 : 0);
            world.script.resume.push(...resume);
            Object.assign(world.script, {
              left: accepted ? more(stand, 9) : { ...good, from: stand },
              outcome: DONE,
              refusal: undefined,
            });
            const fixed = yield* at.fix("f");
            expect(fixed, name).toMatchObject({ _tag: "edited", made: accepted ? 1 : 2 });
            const turn = yield* at.turnOf("f");
            expect(turn, name).toMatchObject({
              name: goesOn || place === 1 ? at.job : `${at.job}/${place}/${stand}`,
              filled: goesOn ? world.base : stand,
              parent: stand,
            });
            expect(world.looked.at(-1), name).toBe(turn.name);
            // One prompt was saved for it, also when its session could not be asked for at first.
            expect(world.turns.size, name).toBe(prompts + 1);
            const asked = last === undefined ? [] : [(yield* at.turnOf(last)).reference];
            expect(world.resumed, name).toEqual(
              says === "away, then yes" ? [...asked, ...asked] : asked,
            );

            // It is told the work again, what to fix, and why the last turn that ran was not taken.
            for (const part of ["Help", "Keyboard access", "Warm the pot first.", NOTES])
              expect(turn.text, name).toContain(part);
            for (const [each, words] of Object.entries(sentences))
              expect(turn.text.includes(words), `${name} ${each}`).toBe(
                why === each && last === "b",
              );
          }
    }).pipe(Effect.scoped),
);

// Plants: take a session that is not there for a fault; take a refused turn for the last one.
it.effect(
  "F1 a session that is not there now is asked for again by the next fix, when the fresh one in its place was refused",
  () =>
    Effect.gen(function* () {
      for (const refusal of ["project", "computer"] as const) {
        const world = yield* building;
        const at = yield* desk(world);
        const first = yield* at.write("w1");
        yield* at.restart;
        world.script.resume.push("gone");
        if (refusal === "project") world.script.refusal = "denied";
        else world.script.outcome = { how: "refused" };
        expect(yield* at.fix("f1"), refusal).toEqual(stuck("refused"));
        expect((yield* at.turnOf("f1")).name).toBe(`${at.job}/2/${lastOf(first)}`);
        Object.assign(world.script, { refusal: undefined, outcome: DONE, left: more("here", 3) });
        expect(yield* at.fix("f2"), refusal).toMatchObject({ _tag: "edited", made: 1 });
        expect(yield* at.turnOf("f2")).toMatchObject({ name: at.job, parent: lastOf(first) });
        const { reference } = yield* at.turnOf("w1");
        expect(world.resumed).toEqual([reference, reference]);
      }
    }).pipe(Effect.scoped),
);

// Plants: count every `asked` row in the name of a fresh session; count only the turns that ran.
it.effect(
  "F1 a turn refused before the project took it leaves its session to the next request, and one refused later leaves that session behind",
  () =>
    Effect.gen(function* () {
      for (const cut of ["no turn", "a cut turn", "an edit and a cut turn"] as const)
        for (const how of ["project", "gone", "computer", "lost"] as const)
          for (const restarts of [false, true]) {
            const name = JSON.stringify({ cut, how, restarts });
            const world = yield* building;
            const at = yield* desk(world);
            const first = cut === "an edit and a cut turn" ? yield* at.write("w1") : undefined;
            const stand = first ? lastOf(first) : world.base;
            if (cut !== "no turn") {
              world.script.outcome = { how: "stuck" };
              expect(yield* first ? at.fix("c1") : at.write("c1"), name).toEqual(stuck("cut"));
              world.script.outcome = DONE;
            }

            // This one is asked for, and its prompt is never sent.
            const start = (id: string) => (cut === "no turn" ? at.startWrite(id) : at.startFix(id));
            if (how === "project") {
              world.script.refusal = "denied";
              expect(yield* at.end(yield* start("b")), name).toEqual(stuck("refused"));
              world.script.refusal = undefined;
            } else if (how === "computer" || how === "lost") {
              world.script.outcome = { how: "refused" };
              expect(yield* at.end(yield* start("b")), name).toEqual(stuck("refused"));
              if (how === "lost") world.hangUp();
            } else {
              world.script.late.set("b", yield* Deferred.make<void>());
              yield* start("b");
              yield* settle;
              world.script.ended.add("b");
            }
            if (restarts) yield* at.restart;

            const fresh = (place: number) => (place === 1 ? at.job : `${at.job}/${place}/${stand}`);
            const place = { "no turn": 1, "a cut turn": 2, "an edit and a cut turn": 3 }[cut];
            const next = how === "project" || how === "gone" ? place : place + 1;
            // The next one is cut off, so the one after it needs a session of its own again.
            Object.assign(world.script, {
              left: first ? more(stand, 9) : good,
              outcome: { how: "stuck" },
            });
            expect(yield* at.fix("f1"), name).toEqual(stuck("cut"));
            expect((yield* at.turnOf("b")).name, name).toBe(fresh(place));
            expect(yield* at.turnOf("f1"), name).toMatchObject({
              name: fresh(next),
              filled: stand,
            });
            world.script.outcome = DONE;
            expect(yield* at.fix("f2"), name).toMatchObject({ _tag: "edited" });
            expect((yield* at.turnOf("f2")).name, name).toBe(fresh(next + 1));
          }
    }).pipe(Effect.scoped),
);

// Plant: count only the commits of the last turn.
it.effect(
  "F1 what a turn that was not taken left counts with the next turn's, since the last accepted commit",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const at = yield* desk(world);
      world.script.left = { commits: [laws] };
      expect(yield* at.write("w1")).toEqual(stuck("commits"));
      world.script.left = { commits: [build], from: "here" };
      const first = yield* at.fix("f1");
      expect(first).toMatchObject({ _tag: "edited", made: 2, edit: { parent: world.base } });
      world.script.left = { ...more("here", 3), files: { "src/new.ts": "" } };
      expect(yield* at.fix("f2")).toEqual(stuck("left"));
      world.script.left = more("here", 4);
      const next = yield* at.fix("f3");
      expect(next).toMatchObject({ _tag: "edited", made: 2 });
      expect(next.edit.commits.slice(0, 2)).toEqual(first.edit.commits);
      expect(next.edit.commits).toHaveLength(4);
      for (const id of ["f1", "f2", "f3"]) expect((yield* at.turnOf(id)).name).toBe(at.job);
    }).pipe(Effect.scoped),
);

// Plant: leave out the look whether the home has the commit.
it.effect(
  "F1b a session goes on only when its home has the commit to stand on and its agent was not summoned again, whatever it says itself",
  () =>
    Effect.gen(function* () {
      // An accepted write, a fix that was cut off, and a write in a fresh home that was not taken. That home never held the accepted commit.
      const world = yield* building;
      const at = yield* desk(world);
      const first = yield* at.write("w1");
      world.script.outcome = { how: "stuck" };
      expect(yield* at.fix("f1")).toEqual(stuck("cut"));
      world.script.outcome = DONE;
      world.script.left = { commits: [laws] };
      expect(yield* at.write("w2")).toEqual(stuck("commits"));
      expect(yield* at.turnOf("w2")).toMatchObject({
        name: `${at.job}/3/${world.base}`,
        parent: world.base,
      });
      world.script.left = more(lastOf(first), 3);
      expect(yield* at.fix("f2")).toMatchObject({ _tag: "edited", made: 1 });
      expect(yield* at.turnOf("f2")).toMatchObject({
        name: `${at.job}/4/${lastOf(first)}`,
        filled: lastOf(first),
        parent: lastOf(first),
      });
      // And the other way: the home of that fix never held the commit a write stands on.
      world.script.left = iced;
      expect(yield* at.write("w3")).toMatchObject({ _tag: "edited", made: 2 });
      expect(yield* at.turnOf("w3")).toMatchObject({
        name: `${at.job}/5/${world.base}`,
        parent: world.base,
      });
      // The last accepted edit is this one now, and it was made here.
      world.script.left = more("here", 7);
      const last = yield* at.fix("f3");
      expect(last).toMatchObject({ _tag: "edited", made: 1 });
      expect(yield* at.turnOf("f3")).toMatchObject({ name: `${at.job}/5/${world.base}` });
      expect(world.resumed).toHaveLength(1 + 1);

      // The same name finds an agent that was summoned again.
      world.script.start = "00000000-0000-4000-8000-0000000000ab";
      world.script.left = more(lastOf(last), 8);
      expect(yield* at.fix("f4")).toMatchObject({ _tag: "edited", made: 1 });
      expect(yield* at.turnOf("f4")).toMatchObject({
        name: `${at.job}/7/${lastOf(last)}`,
        filled: lastOf(last),
      });
      expect(world.resumed).toHaveLength(2);
    }).pipe(Effect.scoped),
);

// Plants: compare the job alone, for the session of the last accepted edit; and for the session of the last turn.
it.effect("F1b a builder never goes on in the session of another builder of the same job", () =>
  Effect.gen(function* () {
    for (const accepted of [true, false]) {
      const world = yield* building;
      const at = yield* desk(world);
      // This one is never taken, so both builders have a session with the job's bare name.
      Object.assign(world.script, { builder: "another", refusal: "denied" });
      expect(yield* at.write("a1")).toEqual(stuck("refused"));
      Object.assign(world.script, { builder: "here", refusal: undefined });
      if (!accepted) world.script.left = { commits: [laws] };
      const made = yield* at.write("w1");
      if (!accepted) expect(made).toEqual(stuck("commits"));
      const stand = accepted ? lastOf(made) : world.base;
      expect((yield* at.turnOf("a1")).name).toBe(at.job);
      expect((yield* at.turnOf("w1")).name).toBe(at.job);

      world.script.builder = "another";
      world.script.left = accepted ? more(stand, 3) : { ...good, from: stand };
      expect(yield* at.fix("a2")).toMatchObject({ _tag: "edited", made: accepted ? 1 : 2 });
      expect(yield* at.turnOf("a2")).toMatchObject({
        name: `${at.job}/2/${stand}`,
        filled: stand,
        parent: stand,
      });
      expect(world.resumed).toEqual([]);
    }
  }).pipe(Effect.scoped),
);

// Plants: go on when the session says yes; fill with the starting commit though an edit was accepted; look at the first session's worktree.
it.effect(
  "F2 after a turn that was cut off a fix runs in a fresh session and worktree on the last accepted commit, and the old one is never read",
  () =>
    Effect.gen(function* () {
      for (const edited of [false, true])
        for (const commits of [[], [laws], [laws, build]])
          for (const cuts of [1, 2]) {
            const name = JSON.stringify({ edited, commits: commits.length, cuts });
            const world = yield* building;
            const at = yield* desk(world);
            const accepted = edited ? yield* at.write("w1") : undefined;
            const stand = accepted ? lastOf(accepted) : world.base;
            const old = new Set<string>();
            for (let n = 1; n <= cuts; n++) {
              world.script.outcome = { how: "stuck" };
              world.script.left = { commits, ...(edited && n === 1 ? { from: "here" } : {}) };
              const id = "cut" + n;
              expect(yield* edited || n > 1 ? at.fix(id) : at.write(id), name).toEqual(
                stuck("cut"),
              );
              old.add((yield* at.turnOf(id)).name);
            }
            expect(old.size, name).toBe(cuts);
            world.looked.length = 0;
            world.resumed.length = 0;
            world.script.outcome = DONE;
            world.script.left = accepted ? { commits: [commit(3)] } : good;
            const fixed = yield* at.fix("f");
            expect(fixed, name).toMatchObject({ _tag: "edited", made: accepted ? 1 : 2 });
            const turn = yield* at.turnOf("f");
            expect(turn, name).toMatchObject({
              name: `${at.job}/${(edited ? 1 : 0) + cuts + 1}/${stand}`,
              filled: stand,
              parent: stand,
            });
            expect(turn.text, name).toContain("the builder's turn was cut off");
            expect(world.looked, name).toEqual([turn.name]);
            expect(world.resumed, name).toEqual([]);
          }
    }).pipe(Effect.scoped),
);

// Plants: begin a fix beside a turn that has no end; save the prompt before the look for an open turn.
it.effect(
  "F2 a turn whose end nobody knows makes a fix wait, with no prompt, no row and no pay, until its end is there",
  () =>
    Effect.gen(function* () {
      for (const end of [DONE, { how: "stuck" }] as const) {
        const world = yield* building;
        const at = yield* desk(world);
        const first = yield* at.write("w1");
        Object.assign(world.script, { outcome: "running", left: more("here", 3) });
        const unknown = yield* at.startFix("f1");
        yield* settle;
        const fix = yield* at.startFix("f2");
        yield* settle;
        yield* settle;
        expect(tagsOf(yield* world.rows).slice(3)).toEqual(["asked f1", "taken f1"]);
        expect([world.turns.size, world.paid.length, world.answers.length]).toEqual([2, 2, 1]);
        expect(world.resumed).toHaveLength(1);
        const { reference } = yield* at.turnOf("f1");
        world.script.outcome = DONE;
        world.turns.get(reference)!.outcome = end;
        const cut = end !== DONE;
        world.script.left = cut ? { commits: [commit(4)] } : more("here", 4);
        const one = yield* at.end(unknown);
        const two = yield* at.end(fix);
        if (cut) expect(one).toEqual(stuck("cut"));
        else expect(one).toMatchObject({ _tag: "edited", made: 1 });
        expect(two).toMatchObject({ _tag: "edited", made: 1 });
        expect(two.edit.commits).toHaveLength(cut ? 3 : 4);
        expect(yield* at.turnOf("f2")).toMatchObject(
          cut
            ? { name: `${at.job}/3/${lastOf(first)}`, parent: lastOf(first) }
            : { name: at.job, parent: lastOf(one) },
        );
        expect(world.turns.size).toBe(3);
        expect(world.paid).toHaveLength(3);
        expect(world.together()).toBe(0);
      }
    }).pipe(Effect.scoped),
);

/** What a fix on an accepted edit may leave, `on` that edit's last commit and the one before it. The word is written by hand. */
const FIXED: readonly (readonly [
  what: string,
  left: (last: string, before: string) => Left,
  answer: number | string,
])[] = [
  ["no commit", (last) => more(last), "commits"],
  ["one commit and no test", (last) => more(last, 1), 1],
  ["two commits", (last) => more(last, 1, 2), 2],
  ["three commits", (last) => more(last, 1, 2, 3), 3],
  ["four commits", (last) => more(last, 1, 2, 3, 4), 4],
  ["five commits", (last) => more(last, 1, 2, 3, 4, 5), "commits"],
  [
    "a commit that changes nothing",
    (from) => ({ from, commits: [commit(1), { message: "none\n", changes: {} }] }),
    "commits",
  ],
  ["a blank message", (from) => ({ from, commits: [{ ...commit(1), message: " \n" }] }), "message"],
  ["a file left over", (last) => ({ ...more(last, 1), files: { "src/n.ts": "" } }), "left"],
  ["a merge", (from) => ({ from, commits: [commit(1), { ...commit(2), on: "both" }] }), "line"],
  [
    "the accepted commit rewritten",
    (_, from) => ({ from, commits: [{ ...build, message: "again\n" }, commit(1)] }),
    "line",
  ],
  ["the accepted commit dropped", (_, before) => more(before), "line"],
];
// Plants: use the rules of a first edit for a fix; let a fix have no commit; let it have five.
it.effect.each(FIXED.map(([what, left, answer]) => ({ what, left, answer })))(
  "F3 a fix on an accepted edit leaves one to four commits: $what",
  ({ left, answer }) =>
    Effect.gen(function* () {
      const world = yield* building;
      const at = yield* desk(world);
      const first = yield* at.write("w1");
      const [before, last] = first.edit.commits.map((each) => each.commit) as [string, string];
      world.script.left = left(last, before);
      const fixed = yield* at.fix("f1");
      if (typeof answer === "string") {
        expect(fixed).toEqual(stuck(answer));
        expect(yield* world.refs).toHaveLength(1);
        return;
      }
      expect(fixed).toMatchObject({ _tag: "edited", made: answer });
      expect(fixed.edit.commits).toHaveLength(2 + answer);
    }).pipe(Effect.scoped),
);

// Plants: save only the turn's commits; name the turn's own parent as the edit's.
it.effect(
  "F3 the edit of each fix in a row is the job's whole line from its starting commit, and is kept by one ref of its own",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const at = yield* desk(world);
      const first = yield* at.write("w1");
      let line = first.edit.commits;
      expect(first.made).toBe(2);
      // The branch went on, and the edits stay on the commit the job took.
      yield* world.move(id(world.elsewhere));
      for (const [n, ns] of [[1], [2, 3, 4], [5, 6]].entries()) {
        if (n > 0) {
          const { edit } = yield* Effect.map(rowsOf(world), (all) =>
            all.findLast(({ _tag }) => _tag === "accepted"),
          ).pipe(Effect.map((row) => row!));
          // Between two of them the check passes, or it fails and the builder puts it right.
          if (n === 1) expect(yield* at.check("c1", edit)).toMatchObject({ _tag: "verified" });
          else {
            yield* world.rework(at.made, { ...more("here"), files: { "a.ts": "" } });
            expect(yield* at.check("c2", edit)).toEqual(failed("changed"));
          }
        }
        world.script.left = more("here", ...ns);
        const fixed = yield* at.fix("f" + n);
        const {
          edit: { commits, ...rest },
          made,
        } = fixed;
        expect(made).toBe(ns.length);
        expect(commits.slice(0, line.length)).toEqual(line);
        expect(commits).toHaveLength(line.length + ns.length);
        const read = yield* world.git.walk({
          include: [id(lastOf(fixed))],
          exclude: [world.base],
        });
        expect(commits).toEqual(read.map((each) => ({ commit: each.id, tree: each.tree })));
        const { reference } = yield* at.turnOf("f" + n);
        expect(rest).toEqual({
          job: at.job,
          turn: reference,
          request: "f" + n,
          parent: world.base,
          tree: commits.at(-1)!.tree,
        });
        line = commits;
        expect((yield* world.refs).map((ref) => ref.commit)).toContain(lastOf(fixed));
        expect(yield* world.refs).toHaveLength(n + 2);
      }
    }).pipe(Effect.scoped),
);

// Plant: hold a fix to its own rules though no edit was accepted.
it.effect(
  "F3 a fix with no accepted edit leaves exactly the two commits of a first edit, on the starting commit, also when it wrote them again",
  () =>
    Effect.gen(function* () {
      for (const [what, left, answer] of [
        ["one", { commits: [laws] }, stuck("commits")],
        ["three", { commits: [laws, build, commit(3)] }, stuck("commits")],
        ["no test", { commits: [commit(1), commit(2)] }, stuck("tests")],
        ["two, written again", iced, { _tag: "edited", made: 2 }],
      ] as const) {
        const world = yield* building;
        const at = yield* desk(world);
        world.script.left = { commits: [laws, build, commit(1)] };
        expect(yield* at.write("w1")).toEqual(stuck("commits"));
        world.script.left = left;
        expect(yield* at.fix("f1"), what).toMatchObject(answer);
        expect((yield* at.turnOf("f1")).parent, what).toBe(world.base);
      }
    }).pipe(Effect.scoped),
);

// Plant: look from the edit's own parent, which a fresh home does not have.
it.effect(
  "F3b the edit of a fix is verified in the home it was made in, and an older edit while its commits still start its own home's line",
  () =>
    Effect.gen(function* () {
      for (const fresh of [false, true]) {
        const world = yield* building;
        const at = yield* desk(world);
        const first = yield* at.write("w1");
        if (fresh) world.script.resume.push("no");
        world.script.left = more(lastOf(first), 1, 2);
        const { edit } = yield* at.fix("f1");
        const { name } = yield* at.turnOf("f1");
        expect(name === at.job).toBe(!fresh);
        expect(yield* at.check("last", edit)).toEqual({ _tag: "verified", edit, check: "last" });
        expect(yield* at.check("older", first.edit)).toMatchObject({ _tag: "verified" });
        // A yes that is there stays.
        if (fresh) yield* world.rework(at.made, more("here", 8));
        expect(yield* at.check("last", edit)).toMatchObject({ _tag: "verified" });
        for (const [n, [what, left]] of (
          [
            ["a file alone", { ...more("here"), files: { "a.ts": "" } }],
            [
              "the index alone",
              { ...more("here"), index: { "a.ts": "" }, files: { "a.ts": null } },
            ],
            ["one more commit", more("here", 9)],
            [
              "one more commit that changes no file",
              { from: "here", commits: [{ message: "m\n", changes: {} }] },
            ],
            ["a commit fewer", more(edit.commits.at(-2)!.commit)],
            ["every commit of the fix dropped", more(lastOf(first))],
            [
              "the message of a commit",
              { from: edit.commits.at(-2)!.commit, commits: [{ ...commit(2), message: "o\n" }] },
            ],
          ] as const
        ).entries()) {
          yield* world.rework(at.made, more(lastOf({ edit } as Edited)), name);
          expect(yield* at.check("again" + n, edit), what).toMatchObject({ _tag: "verified" });
          yield* world.rework(at.made, left, name);
          expect(yield* at.check("changed" + n, edit), what).toEqual(failed("changed"));
        }
      }
    }).pipe(Effect.scoped),
);

/** How far the turn after an edit came, and whether it can have changed the worktree of that edit. */
const NEWER: readonly {
  readonly what: string;
  readonly hides: boolean;
  readonly begins: (
    world: World,
    at: Effect.Success<ReturnType<typeof desk>>,
  ) => Effect.Effect<unknown, never, Scope.Scope>;
}[] = [
  { what: "no newer turn", hides: false, begins: () => Effect.void },
  {
    what: "a newer turn that the project was asked to pay, and did not take yet",
    hides: false,
    begins: (world, at) =>
      Effect.gen(function* () {
        world.script.late.set("f2", yield* Deferred.make<void>());
        yield* at.startFix("f2");
        yield* settle;
      }),
  },
  {
    what: "a newer turn that was refused",
    hides: false,
    begins: (world, at) => {
      world.script.outcome = { how: "refused" };
      return at.fix("f2");
    },
  },
  {
    what: "a newer turn in a fresh home",
    hides: false,
    begins: (world, at) => {
      world.script.resume.push("no");
      return at.fix("f2");
    },
  },
  {
    what: "a newer turn that runs",
    hides: true,
    begins: (world, at) => {
      world.script.outcome = "running";
      return Effect.andThen(at.startFix("f2"), settle);
    },
  },
  { what: "a newer turn that was accepted", hides: true, begins: (_, at) => at.fix("f2") },
  {
    what: "a newer turn that left a file over",
    hides: true,
    begins: (world, at) => {
      world.script.left = { ...world.script.left, files: { "a.ts": "" } };
      return at.fix("f2");
    },
  },
  {
    what: "a newer turn that was cut off",
    hides: true,
    begins: (world, at) => {
      world.script.outcome = { how: "stuck" };
      return at.fix("f2");
    },
  },
];
// Law V1 of ticket 4730. Every way the worktree can be, after every way the next turn can stand. Plants: let any newer turn hide a change,
// taken or not, refused or not, wherever it ran; let none hide one; take the claimed commits for good without a look at the line.
it.effect.each(NEWER)(
  "V1 an edit whose commits still start its worktree is verified, and what else is there counts against it unless a newer turn began in that worktree, also after a restart: $what",
  ({ hides, begins }) =>
    Effect.gen(function* () {
      const world = yield* building;
      const at = yield* desk(world);
      const first = yield* at.write("w1");
      world.script.left = more(lastOf(first), 1, 2);
      const fixed = yield* at.fix("f1");
      const { name } = yield* at.turnOf("f1");
      const [before, last] = fixed.edit.commits.slice(-2).map((each) => each.commit) as [
        string,
        string,
      ];
      world.script.left = more(last, 3);
      yield* begins(world, at);
      yield* at.restart;
      yield* settle;
      const beside = hides ? "verified" : "changed";
      const lefts: readonly (readonly [string, Left, string, Hitch?])[] = [
        ["nothing else", more(last), "verified"],
        ["a file alone", { ...more(last), files: { "a.ts": "" } }, beside],
        [
          "the index alone",
          { ...more(last), index: { "a.ts": "" }, files: { "a.ts": null } },
          beside,
        ],
        ["one more commit", more(last, 9), beside],
        [
          "a merge on top",
          { from: last, commits: [commit(8), { ...commit(9), on: "both" }] },
          beside,
        ],
        ["a commit on top that no edit can carry", more(last, 7), beside, "mode"],
        ["a commit fewer", more(before), "changed"],
        ["every commit of the edit dropped", more(lastOf(first)), "changed"],
        ["the edit it stands on rewritten", more(world.base, 1, 2), "changed"],
        [
          "the message of its last commit",
          { from: before, commits: [{ ...commit(2), message: "o\n" }] },
          "changed",
        ],
        [
          "the message of its last commit, and one more",
          { from: before, commits: [{ ...commit(2), message: "o\n" }, commit(9)] },
          "changed",
        ],
      ];
      for (const [n, [what, left, answer, hitch]] of lefts.entries()) {
        yield* world.rework(at.made, left, name);
        if (hitch) world.hitches.push(hitch);
        expect(yield* at.check("c" + n, fixed.edit), what).toMatchObject(
          answer === "verified" ? { _tag: answer } : failed(answer),
        );
        expect(world.hitches, what).toEqual([]);
      }
    }).pipe(Effect.scoped),
);

// Law V9. Plants: say `changed` of a second look that shows nothing; take a line that ends in a commit we never had as one that holds the edit.
it.effect(
  "V9 while a newer turn runs, an edit is `changed` only when its line was seen without it, and a worktree that is too large to take was not seen",
  () =>
    Effect.gen(function* () {
      const { world, at, edits } = yield* fixes(2);
      Object.assign(world.script, { outcome: "running", left: more("here", 5) });
      yield* at.startFix("newer");
      yield* settle;
      const seen: readonly (readonly [readonly Hitch[], object])[] = [
        [["size", "size"], failed("worktree")],
        [["unknown", "unknown"], failed("changed")],
        [["size"], { _tag: "verified" }],
      ];
      for (const [n, [hitches, answer]] of seen.entries()) {
        world.hitches.push(...hitches);
        expect(yield* at.check("c" + n, edits[1]!), hitches.join()).toMatchObject(answer);
        expect(world.hitches).toEqual([]);
      }
    }).pipe(Effect.scoped),
);

// Law V2: what V1 hides is caught here. Plant: hide a change from the newest turn's own check too.
it.effect(
  "V2 a change that a newer turn hides from the edit before it is caught at that newer turn",
  () =>
    Effect.gen(function* () {
      for (const when of ["before its end", "after its edit"] as const) {
        const world = yield* building;
        const at = yield* desk(world);
        const first = yield* at.write("w1");
        const changed = { ...more("here", 3), files: { "a.ts": "" } };
        world.script.left = when === "before its end" ? changed : more("here", 3);
        const newer = yield* at.fix("f1");
        if (when === "after its edit") yield* world.rework(at.made, { ...changed, commits: [] });
        expect(yield* at.check("c1", first.edit), when).toMatchObject({ _tag: "verified" });
        if (when === "before its end") expect(newer).toEqual(stuck("left"));
        else expect(yield* at.check("c2", newer.edit), when).toEqual(failed("changed"));
      }
    }).pipe(Effect.scoped),
);

/** The edits whose checks were saved, in that order. */
const checked = (world: World) =>
  Effect.map(rowsOf(world), (all) =>
    all.flatMap((row) => (row._tag === "verified" ? [row.edit as unknown as string] : [])),
  );
/** One job with a first edit and so many fixes on it, all in one worktree. */
const fixes = Effect.fnUntraced(function* (count: number) {
  const world = yield* building;
  const at = yield* desk(world);
  const edits = [yield* at.write("w1")];
  for (let n = 1; n < count; n++) {
    world.script.left = more("here", n);
    edits.push(yield* at.fix("f" + n));
  }
  return { world, at, edits: edits.map(({ edit }) => edit) };
});
// Law V3. Plants: let each check go on by itself; wait only for the checks that this life was handed earlier.
it.effect.prop(
  "V3 the checks of one step are saved in the order they were asked, however often the first look at the worktree fails and in whatever order a new life hands them over",
  {
    count: Schema.Literals([2, 3, 4]),
    fails: Schema.Literals([0, 1, 2, 3]),
    /** The project stops before any answer. */
    stops: Schema.Boolean,
    /** Time passes after each one that is handed over. */
    slow: Schema.Boolean,
    /** The order in which a new life hands them over: each check goes in front of so many of the ones before it. */
    places: Schema.Tuple([
      Schema.Literals([0, 1, 2, 3]),
      Schema.Literals([0, 1, 2, 3]),
      Schema.Literals([0, 1, 2, 3]),
      Schema.Literals([0, 1, 2, 3]),
    ]),
  },
  ({ count, fails, stops, slow, places }) =>
    Effect.gen(function* () {
      const { world, at, edits } = yield* fixes(count);
      const asked = edits.map((edit, n) => ["c" + n, edit] as const);
      const handed = [...asked];
      if (stops) {
        // No look comes to an end in this life, since the clock stands still after a failed one.
        world.hitches.push(...often("container", count));
        for (const [id, edit] of asked) yield* at.startCheck(id, edit);
        for (let n = 0; n < 50; n++) yield* Effect.yieldNow;
        yield* at.restart;
        expect(yield* checked(world)).toEqual([]);
        world.hitches.length = 0;
        handed.length = 0;
        for (const [n, each] of asked.entries())
          handed.splice(Math.max(0, handed.length - places[n]!), 0, each);
      }
      world.hitches.push(...often("container", fails));
      const answers = yield* Effect.forEach(handed, ([id, edit]) =>
        Effect.tap(at.startCheck(id, edit), () => (slow ? settle : Effect.void)),
      );
      for (const each of answers) expect(yield* at.end(each)).toMatchObject({ _tag: "verified" });
      expect(yield* checked(world)).toEqual(edits.map(({ request }) => request));
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 25, full: 250 }) } },
);

/** What can end a check with no yes, or leave it with nobody to tell, and what the next check is told then. */
const DEAD: readonly {
  readonly what: string;
  readonly dies?: (world: World) => Effect.Effect<unknown, unknown>;
  /** The saved message names another edit than the one it was handed over with. */
  readonly forged?: true;
  readonly next?: object;
}[] = [
  {
    what: "its worktree can never be read",
    dies: (world) => Effect.sync(() => world.hitches.push(...often("container", 4))),
    next: { _tag: "verified" },
  },
  {
    what: "its process turned it away",
    dies: (world) => Effect.sync(() => world.script.ended.add("c1")),
    next: { _tag: "verified" },
  },
  { what: "it is not the saved request", forged: true, next: { _tag: "verified" } },
  {
    what: "the words of its ticket changed",
    dies: (world) => world.reword,
    next: failed("moved"),
  },
  // Then the next one has nobody to tell either.
  {
    what: "its sender may not use the room now",
    dies: (world) => Effect.sync(() => (world.script.asker = "Lost")),
  },
];
// Law V4. Plants: wait until the earlier check is answered, and not only worked out; let the checks of every step wait in one line.
it.effect.each(DEAD)(
  "V4 a check does not wait for good behind one that cannot say yes, and never behind one of another step: $what",
  ({ dies, forged, next }) =>
    Effect.gen(function* () {
      const { world, at, edits } = yield* fixes(2);
      const stranger = yield* world.job(40, world.before, false);
      if (dies) yield* dies(world);
      yield* at.startCheck("c1", edits[0]!, forged && edits[1]!);
      const later = yield* at.startCheck("c2", edits[1]!);
      if (next) {
        // The other step is told while no time has passed for a worktree that is looked at again.
        const other = yield* at.strange("other", stranger, edits[1]!);
        yield* settle;
        expect(other.pollUnsafe()).toEqual(Exit.succeed(failed("other")));
        expect(yield* at.end(later)).toMatchObject(next);
        return;
      }
      yield* settle;
      yield* settle;
      expect(yield* checked(world)).toEqual(["w1", "f1"]);
      expect(world.answers.map(({ id }) => id)).toEqual(["w1", "f1"]);
    }).pipe(Effect.scoped),
);

/** What an edit is told that no job made. */
const foreign = (edit: Edit): Edit => ({ ...edit, job: "another" });
// Law V6. Plants: wait for each earlier check that this life was not handed; wait for none of them.
it.effect.each([
  { what: "yes", no: false },
  { what: "no", no: true },
])(
  "V6 a check that was answered $what in an earlier life holds nobody back, and one that is still open does",
  ({ no }) =>
    Effect.gen(function* () {
      const { world, at, edits } = yield* fixes(4);
      const [one, two, three, four] = edits;
      const said = no ? failed("other") : { _tag: "verified" };
      expect(yield* at.check("c1", no ? foreign(one!) : one!)).toMatchObject(said);
      yield* at.restart;
      expect(yield* at.check("c2", two!)).toMatchObject({ _tag: "verified" });
      yield* at.restart;
      // This life gets no look, and leaves one check open.
      world.hitches.push(...often("container", 1));
      yield* at.startCheck("c3", three!);
      for (let n = 0; n < 50; n++) yield* Effect.yieldNow;
      yield* at.restart;
      world.hitches.length = 0;
      const before = yield* checked(world);
      const last = yield* at.startCheck("c4", four!);
      yield* settle;
      expect(yield* checked(world)).toEqual(before);
      const open = yield* at.startCheck("c3", three!);
      expect(yield* at.end(open)).toMatchObject({ _tag: "verified" });
      expect(yield* at.end(last)).toMatchObject({ _tag: "verified" });
      expect(yield* checked(world)).toEqual([...before, three!.request, four!.request]);
    }).pipe(Effect.scoped),
);

// Law V11. Plant: read the list of earlier checks only once.
it.effect(
  "V11 a check that waits goes on once the earlier one, which has no row, leaves the project's list",
  () =>
    Effect.gen(function* () {
      const { world, at, edits } = yield* fixes(2);
      // The first life gets no look, and the next one is not handed the check that this one leaves open.
      world.hitches.push(...often("container", 1));
      yield* at.startCheck("c1", edits[0]!);
      for (let n = 0; n < 50; n++) yield* Effect.yieldNow;
      yield* at.restart;
      world.hitches.length = 0;
      const later = yield* at.startCheck("c2", edits[1]!);
      yield* settle;
      expect(later.pollUnsafe()).toBeUndefined();
      expect(world.verdicts).toEqual([]);
      yield* world.refuse("c1");
      for (let n = 0; n < 10; n++) yield* settle;
      expect(later.pollUnsafe()).toMatchObject({ _tag: "Success", value: { _tag: "verified" } });
      expect(world.verdicts).toEqual(["c2"]);
    }).pipe(Effect.scoped),
);

const KINDS = ["yes", "no", "gone", "forged"] as const;
type Kind = (typeof KINDS)[number];
const Stop = Schema.Struct({
  name: Schema.Literals(["ledger", "read", "answer"]),
  nth: Schema.Literals([1, 2, 3, 4, 6, 9]),
  when: Schema.Literals(["before", "after"]),
});
/** What each history begins with, so that none of these is left to the draw. `has` is what must be there of the first check where the first life stops. */
const HISTORIES: readonly {
  readonly what: string;
  readonly first: readonly Kind[];
  readonly stop?: typeof Stop.Type;
  readonly has?: { readonly row: boolean; readonly answer: boolean };
  readonly fails?: true;
}[] = [
  { what: "no restart", first: ["no", "yes"] },
  { what: "a row that could not be saved at once", first: ["no"], fails: true },
  { what: "behind one whose process turned it away", first: ["gone", "yes"] },
  { what: "behind one that is not the saved request", first: ["forged", "no"] },
  {
    what: "a stop before the first row",
    first: ["yes", "no"],
    stop: { name: "read", nth: 1, when: "after" },
    has: { row: false, answer: false },
  },
  ...(["yes", "no"] as const).flatMap((kind) => [
    {
      what: `a stop between a ${kind} and its answer`,
      first: [kind],
      stop: { name: "answer", nth: 1, when: "before" } as const,
      has: { row: true, answer: false },
    },
    {
      what: `a stop right after the answer of a ${kind}`,
      first: [kind],
      stop: { name: "answer", nth: 1, when: "after" } as const,
      has: { row: true, answer: true },
    },
  ]),
];
// Law V10. Plants: save no row for a no; save it after the answer; let any row of a check count for each earlier one; decide a saved no again; look a saved no up by its edit.
for (const { what, first, stop, has, fails } of HISTORIES)
  it.effect.prop(
    `V10 checks end in the order they were asked, each one once and for good, and none waits for ever, whatever restarts are between: ${what}`,
    {
      others: Arbitrary.array(Arbitrary.schema(Schema.Literals(KINDS)), {
        maxLength: 4 - first.length,
      }),
      stops: Arbitrary.array(Arbitrary.schema(Stop), { maxLength: stop ? 2 : 0 }),
      /** The order in which a new life hands them over: each check goes in front of so many of the ones before it. */
      places: Arbitrary.array(Arbitrary.schema(Schema.Literals([0, 1, 2, 3])), {
        minLength: 4,
        maxLength: 4,
      }),
      /** A new life is also handed the checks that were answered. */
      again: Schema.Boolean,
    },
    ({ others, stops, places, again }) =>
      Effect.gen(function* () {
        const kinds = [...first, ...others];
        const { world, at, edits } = yield* fixes(kinds.length);
        const checks = kinds.map((kind, n) => ({ kind, id: "c" + n, edit: edits[n]! }));
        const live = checks.filter(({ kind }) => kind === "yes" || kind === "no");
        const answered = () =>
          world.answers.filter(({ id }) => checks.some((each) => each.id === id));
        for (const { id, kind } of checks) if (kind === "gone") world.script.ended.add(id);
        if (fails) world.broken.add("check");
        const lives = [...(stop ? [stop, ...stops] : []), undefined];
        for (const [life, end] of lives.entries()) {
          if (life > 0) yield* at.restart;
          world.goOn();
          // Each check with no row looks at the worktree: once for a yes, and at every try for a no, that would be a yes in another life.
          const over = new Set(world.verdicts);
          world.hitches.splice(
            0,
            Infinity,
            ...live.flatMap(({ id, kind }): readonly (Hitch | undefined)[] =>
              over.has(id)
                ? []
                : kind === "yes"
                  ? [undefined]
                  : often("container", fails && id === "c0" ? 8 : 4),
            ),
          );
          const told = new Set(answered().map(({ id }) => id));
          const handed: typeof checks = [];
          for (const [n, each] of checks.entries())
            if (life === 0) handed.push(each);
            else if (each.kind !== "gone" && (again || !told.has(each.id)))
              handed.splice(Math.max(0, handed.length - places[n]!), 0, each);
          const hit = end && (yield* Effect.forkChild(yield* world.stopAt(end, end.when)));
          for (const { id, edit, kind } of handed)
            yield* at.startCheck(id, edit, kind === "forged" ? foreign(edit) : edit);
          for (let n = 0; n < 20; n++) {
            if (hit?.pollUnsafe()) break;
            if (!hit && answered().length === live.length) break;
            yield* TestClock.adjust("70 seconds");
          }
          if (life === 0 && has) {
            expect(world.verdicts.includes("c0")).toBe(has.row);
            expect(answered().some(({ id }) => id === "c0")).toBe(has.answer);
          }
        }
        yield* settle;
        expect(world.verdicts).toEqual(live.map(({ id }) => id));
        // Each check has its row in one of the two streams, and never in both.
        const said = (all: readonly { readonly request: string }[]) =>
          all.map(({ request }) => request);
        const yeses = () =>
          Effect.map(rowsOf(world), (all) => said(all.filter(({ _tag }) => _tag === "verified")));
        const of = (kind: Kind) => live.filter((each) => each.kind === kind).map(({ id }) => id);
        expect(yield* yeses()).toEqual(of("yes"));
        expect(yield* world.failures).toEqual(
          of("no").map((request) => ({ _tag: "failed", request, why: "worktree" })),
        );
        expect(world.unsaved).toEqual([]);
        expect(
          answered()
            .map(({ id }) => id)
            .toSorted(),
        ).toEqual(live.map(({ id }) => id));
        for (const { id, kind } of live)
          expect(world.answers.find((each) => each.id === id)?.answer, id).toMatchObject(
            kind === "yes" ? { _tag: "verified" } : failed("worktree"),
          );
        // A no is the no of its own check. A new check of the same edit looks again.
        world.hitches.length = 0;
        if (again) {
          yield* at.restart;
          // One that was never answered is handed over in every life.
          for (const { id, kind, edit } of checks)
            if (kind === "forged") yield* at.startCheck(id, edit, foreign(edit));
        }
        for (const { id, kind, edit } of live)
          if (kind === "no")
            expect(yield* at.check("new-" + id, edit), id).toMatchObject({ _tag: "verified" });
      }).pipe(Effect.scoped),
    { arbitrary: { runs: runsFor({ fast: 5, full: 40 }) } },
  );

// Plants: leave out the look at the number of rows; leave the commit out of a fresh session's name; save the prompt of a fix that waits.
it.effect(
  "F5 two fixes that start together, also with the same notes, are two turns and two edits, and the later one stands on the earlier one's commit",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const at = yield* desk(world);
      const first = yield* at.write("w1");
      // The first one is held before its row is saved, until the other one is accepted.
      const gate = yield* Deferred.make<void>();
      world.script.issuing = gate;
      const held = yield* at.startFix("f1");
      yield* settle;
      world.script.issuing = undefined;
      world.script.left = more("here", 3);
      const other = yield* at.fix("f2");
      expect(other).toMatchObject({ _tag: "edited", made: 1 });
      world.script.left = more("here", 4);
      yield* Deferred.succeed(gate, undefined);
      const later = yield* at.end(held);
      expect(later).toMatchObject({ _tag: "edited", made: 1 });
      expect((yield* at.turnOf("f2")).parent).toBe(lastOf(first));
      expect((yield* at.turnOf("f1")).parent).toBe(lastOf(other));
      expect(later.edit.commits).toHaveLength(4);
      expect(later.edit.commits.slice(0, 3)).toEqual(other.edit.commits);
      expect(world.paid).toHaveLength(3);
      // The prompt that was held has no row, so it was never sent.
      expect(world.turns.size).toBe(4);
      expect(world.sent()).toBe(3);

      // A fix that waits its turn saves its one prompt when it begins, and not at each look.
      Object.assign(world.script, { outcome: "running", left: more("here", 5) });
      const running = yield* at.startFix("f3");
      yield* settle;
      const waits = yield* at.startFix("f4");
      yield* settle;
      yield* settle;
      expect(world.turns.size).toBe(5);
      world.script.outcome = DONE;
      world.turns.get((yield* at.turnOf("f3")).reference)!.outcome = DONE;
      world.script.left = more("here", 6);
      yield* at.end(running);
      expect(yield* at.end(waits)).toMatchObject({ _tag: "edited", made: 1 });
      expect(world.turns.size).toBe(6);
      expect(world.together()).toBe(0);
    }).pipe(Effect.scoped),
);

// Plant: leave the commit out of a fresh session's name.
it.effect(
  "F5 a write and a fix that ask for a fresh session at the same place are never in each other's way, also when the write stopped before its row",
  () =>
    Effect.gen(function* () {
      for (const how of ["at once", "the write stopped"] as const) {
        const world = yield* building;
        const at = yield* desk(world);
        const first = yield* at.write("w1");
        world.script.outcome = { how: "stuck" };
        world.script.left = more("here", 3);
        expect(yield* at.fix("f1")).toEqual(stuck("cut"));
        world.script.outcome = DONE;
        const gate = yield* Deferred.make<void>();
        world.script.issuing = gate;
        const write = yield* at.startWrite("w2");
        yield* settle;
        if (how === "the write stopped") {
          // Its session's files are saved by then, and nothing says that it was ever there.
          yield* at.restart;
          world.script.ended.add("w2");
          world.script.issuing = undefined;
          world.script.left = { commits: [commit(4)] };
          expect(yield* at.fix("f2"), how).toMatchObject({ _tag: "edited", made: 1 });
          expect(yield* at.turnOf("f2"), how).toMatchObject({
            name: `${at.job}/3/${lastOf(first)}`,
            parent: lastOf(first),
          });
          continue;
        }
        const fix = yield* at.startFix("f2");
        yield* settle;
        expect(world.calls.filter((call) => call === "issue")).toHaveLength(4);
        // Whoever comes first, each turn leaves what fits the one it is.
        world.script.outcome = "running";
        yield* Deferred.succeed(gate, undefined);
        for (const n of [4, 5]) {
          yield* settle;
          const row = (yield* rowsOf(world)).at(-1)!;
          expect(row, how).toMatchObject({ _tag: "taken" });
          const { name, reference, parent } = yield* at.turnOf(row.request);
          if (n === 4) expect(name).toBe(`${at.job}/3/${parent}`);
          yield* world.rework(
            at.made,
            row.request === "w2" ? { ...iced, from: world.base } : more(parent, n),
            name,
          );
          world.turns.get(reference)!.outcome = DONE;
          yield* settle;
        }
        expect(yield* at.end(write), how).toMatchObject({ _tag: "edited", made: 2 });
        expect(yield* at.end(fix), how).toMatchObject({ _tag: "edited", made: 1 });
        expect(world.together()).toBe(0);
        expect(world.paid).toHaveLength(4);
      }
    }).pipe(Effect.scoped),
);

// Plants: start a fix on the starting commit when the job has no row; look the words up at the fix's own time.
it.effect(
  "F4 a fix of a job that never asked for a turn pays for nothing, and each other fix is asked to be paid for as the words of the job's last turn",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const at = yield* desk(world);
      world.script.builder = "gone";
      expect(yield* at.write("w1")).toEqual(stuck("refused"));
      world.script.builder = "here";
      expect(yield* at.fix("f1")).toEqual(stuck("refused"));
      expect(world.turns.size).toBe(0);
      expect(tagsOf(yield* world.rows)).toEqual(["stuck w1", "stuck f1"]);
      expect(yield* at.write("w2")).toMatchObject({ _tag: "edited" });
      // The project is asked to pay for the words of the last turn, whatever the ticket says by now.
      yield* world.reword;
      world.script.left = more("here", 3);
      expect(yield* at.fix("f2")).toMatchObject({ _tag: "edited" });
      const { reference, text } = yield* at.turnOf("f2");
      expect(world.turns.get(reference)!.asked).toMatchObject({
        message: { _tag: "fix", data: { notes: NOTES } },
        input: {
          reference,
          agent,
          reservation: 1,
          about: JSON.stringify({ ticket: 1, revision: 2, roleBrief: versionOf(texts.builder) }),
        },
      });
      expect(text).toContain("Keyboard access");
      expect(text).not.toContain("Mouse access");
    }).pipe(Effect.scoped),
);

// Plants: pay for a fix under a brief its job did not take; take the briefs again for a fix.
it.effect(
  "A3 each fix is asked for and paid under the role brief that its job took at its first write, in the session that goes on and in a fresh one, also when today's build has another brief or none",
  () =>
    Effect.gen(function* () {
      const roleBrief = versionOf(texts.builder);
      for (const [today, build] of [
        ["another", changed],
        ["none", broken("builder", "missing")],
      ] as const)
        for (const fresh of [false, true]) {
          const name = `${today}, ${fresh ? "a fresh session" : "the same session"}`;
          const world = yield* building;
          const at = yield* desk(world);
          expect(yield* at.write("w1"), name).toMatchObject({ _tag: "edited" });
          world.script.briefs = build;
          yield* at.restart;
          if (fresh) world.script.resume.push("no");
          world.script.left = more("here", 3);
          expect(yield* at.fix("f1"), name).toMatchObject({ _tag: "edited", made: 1 });
          const [first, fix] = [yield* at.turnOf("w1"), yield* at.turnOf("f1")];
          expect(fix.name === first.name, name).toBe(!fresh);
          for (const { reference } of [first, fix]) {
            const turn = world.turns.get(reference)!;
            expect(Option.getOrThrow(yield* world.sessionOf(turn.origin)), name).toMatchObject({
              roleBrief,
            });
            expect(turn.asked, name).toMatchObject({
              input: { about: JSON.stringify({ ticket: 1, revision: 2, roleBrief }) },
            });
          }
          const asked = (yield* rowsOf(world)).filter(({ _tag }) => _tag === "asked");
          expect(asked, name).toMatchObject([{ roleBrief }, { roleBrief }]);
        }
    }).pipe(Effect.scoped),
);

// Plant: take the notes for the saved ones without a look.
it.effect(
  "E7 a fix whose notes are not the saved ones pays for nothing, saves nothing and is not answered",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const { step: by } = yield* world.job(20);
      const ask = yield* world.open();
      yield* yield* ask({ kind: "write", id: "w1", by, data: world.data });
      const data = { notes: NOTES };
      void (yield* ask({ kind: "fix", id: "f1", by, data, saved: { notes: "Use more." } }));
      yield* settle;
      expect(world.answers.map(({ id }) => id)).toEqual(["w1"]);
      expect(tagsOf(yield* world.rows)).toEqual(["asked w1", "taken w1", "accepted w1"]);
    }).pipe(Effect.scoped),
);

// Plants: print the starting commit for a fix; write the numbers of a fix by hand.
it.effect("E10 the rules a fix is told are the ones its commits are held to", () =>
  Effect.gen(function* () {
    for (const [most, says, count, answer] of [
      [4, "Make 1 to 4 commits", 4, { _tag: "edited", made: 4 }],
      [2, "Make 1 to 2 commits", 2, { _tag: "edited", made: 2 }],
      [2, "Make 1 to 2 commits", 3, stuck("commits")],
      [1, "Make exactly 1 commit,", 2, stuck("commits")],
    ] as const) {
      const world = yield* building;
      const at = yield* desk(world, TESTS, most);
      const first = yield* at.write("w1");
      world.script.left = more("here", ...Array.from({ length: count }, (_, n) => n + 1));
      expect(yield* at.fix("f1")).toMatchObject(answer);
      const { text } = yield* at.turnOf("f1");
      expect(text).toContain(says);
      expect(text).toContain("commit `" + lastOf(first) + "`");
      for (const not of [world.base, "matches", "Make exactly 2"]) expect(text).not.toContain(not);
    }
  }).pipe(Effect.scoped),
);

// Plants: save `accepted` before the ref; send before `asked` is saved; ask whether the session goes on after the prompt is saved.
for (const when of ["before", "after"] as const)
  it.effect(
    `E7 stopped ${when} any one call and started again, a write, its fix and the check of that give two paid turns, two edits, two kept refs and one answer each`,
    () =>
      Effect.gen(function* () {
        const work = Effect.fnUntraced(function* (
          world: World,
          by: Effect.Success<ReturnType<World["job"]>>["step"],
        ) {
          const ask = yield* world.open();
          const { edit: first } = (yield* yield* ask({
            kind: "write",
            id: "w1",
            by,
            data: world.data,
          })) as unknown as Edited;
          world.script.left = more("here", 3);
          const fixed = (yield* yield* ask({
            kind: "fix",
            id: "f1",
            by,
            data: { notes: NOTES },
          })) as unknown as Edited;
          expect(fixed.made).toBe(1);
          expect(fixed.edit.commits.slice(0, 2)).toEqual(first.commits);
          return yield* yield* ask({ kind: "check", id: "c1", by, data: { edit: fixed.edit } });
        }, Effect.scoped);
        const whole = yield* building;
        const { step } = yield* whole.job(20);
        whole.goOn();
        expect(yield* work(whole, step)).toMatchObject({ _tag: "verified" });
        const calls = [...whole.calls];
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
            "resume",
          ]),
        );
        // The law above stops at each call of the write, so this one goes on from its answer.
        for (let at = calls.indexOf("answer"); at < calls.length; at++) {
          const world = yield* building;
          const job = yield* world.job(20);
          const hit = yield* world.stopAt(at + 1, when);
          yield* Effect.raceFirst(Effect.asVoid(work(world, job.step)), hit);
          const name = `${at + 1}, ${calls[at]}`;
          world.goOn();
          expect(yield* inTime(work(world, job.step)), name).toMatchObject({ _tag: "verified" });
          expect(tagsOf(yield* world.rows), name).toEqual([
            "asked w1",
            "taken w1",
            "accepted w1",
            "asked f1",
            "taken f1",
            "accepted f1",
            "verified c1",
          ]);
          expect(world.paid, name).toHaveLength(2);
          expect(world.sent(), name).toBe(2);
          expect(yield* world.refs, name).toHaveLength(2);
          expect(
            world.answers.map(({ id }) => id),
            name,
          ).toEqual(["w1", "f1", "c1"]);
        }
      }).pipe(Effect.scoped),
  );

const program = Result.getOrThrow(
  Program.bind({ declaration: edit.declaration, implementation: edit.implementation }),
);
type Call = typeof edit.write.input.Type;
type Input = Stream.Success<Parameters<ReturnType<typeof program>>[0]>;
/**
 * Lives of the real program on one journal, each with its messages, against a host that notes what it is asked. A new life hands an ask that has
 * no answer over again, under the same id, which is one ask here. An answer is made when its turn comes.
 */
const lives = (...all: readonly (readonly ((calls: readonly Call[]) => Input)[])[]) =>
  Effect.gen(function* () {
    const calls: Call[] = [];
    const { events, refused } = yield* journalOf(
      "edit",
      Effect.forEach(all, (messages) =>
        Stream.fromIterable(messages).pipe(
          Stream.rechunk(1),
          Stream.map((message) => message(calls)),
          program(args),
          Stream.runDrain,
          Effect.provideService(edit.Write, {
            contract: edit.write,
            call: (input) =>
              Effect.sync(() => {
                if (!calls.some(({ id }) => id === input.id)) calls.push(input);
              }),
          }),
          Effect.scoped,
        ),
      ),
    );
    return { asked: calls.map(({ ask }) => ask), events, calls, refused };
  });
const Answer = edit.edited.success.cases;
const answerTo =
  (at: number, value: typeof edit.edited.success.Type) =>
  (calls: readonly Call[]): Input => ({
    _tag: "@edited",
    data: Tool.succeed(calls[at]!.token, value),
  });
const deliver =
  <A extends Input>(message: A, name: string) =>
  () =>
    Program.deliver(message, { id: Program.DeliveryId.make(name) }) as Input;
// Plants: answer an early fix with `stuck`; set the flag when the write is sent; say that there is nothing to fix while the first write runs;
// stay silent with no write at all; keep the flag in memory alone.
it.effect(
  "F4 a fix before any write says that there is nothing to fix, one while the first write runs is refused without a word, and both ask the host for nothing, also after a restart",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const write = { _tag: "write", data: world.data } as const;
      const fix = { _tag: "fix", data: { notes: NOTES } } as const;
      const nothing = { _tag: "event", name: "stuck", data: { why: "nothing" } };
      const cut = Answer.stuck.make({ why: "cut" });
      const stuckCut = { _tag: "event", name: "stuck", data: { why: "cut" } };
      const asks = {
        write: { _tag: "write", ...world.data },
        fix: { _tag: "fix", notes: NOTES },
      };

      const never = yield* lives([deliver(fix, "f1"), deliver(fix, "f2")], [deliver(fix, "f3")]);
      expect(never.asked).toEqual([]);
      expect(never.events).toEqual([nothing, nothing, nothing]);

      const early = [deliver(fix, "f1"), deliver(write, "w1"), deliver(fix, "f2")];
      const running = yield* lives(early, [deliver(fix, "f3")]);
      expect(running.asked).toEqual([asks.write]);
      expect(running.events).toEqual([nothing]);

      const answered = yield* lives(
        early,
        [deliver(fix, "f3")],
        // The same notes under a new id start one turn each. The early ones start none.
        [answerTo(0, cut), deliver(fix, "f4")],
        [deliver(fix, "f5")],
      );
      expect(answered.events).toEqual([nothing, stuckCut]);
      expect(answered.asked).toEqual([asks.write, asks.fix, asks.fix]);
      expect(answered.calls.map(({ id }) => id)).toEqual(["w1", "f4", "f5"]);

      // An answer to a fix does not close the step to the next one, and neither does a second write that runs.
      const later = yield* lives([
        deliver(write, "w1"),
        answerTo(0, cut),
        deliver(fix, "f1"),
        answerTo(1, cut),
        deliver(write, "w2"),
        deliver(fix, "f2"),
      ]);
      expect(later.calls.map(({ id }) => id)).toEqual(["w1", "f1", "w2", "f2"]);
      expect(later.events).toEqual([stuckCut, stuckCut]);
    }).pipe(Effect.scoped),
);
// A script may hand on any text as the notes, so the step itself looks for words in them. Plant: leave out that look.
it.effect(
  "F4 a fix whose notes are blank is refused without a word and asks the host for nothing, whatever the step did before, and the next good fix starts one turn",
  () =>
    Effect.gen(function* () {
      const world = yield* building;
      const write = { _tag: "write", data: world.data } as const;
      const fix = (notes: string) => ({ _tag: "fix", data: { notes } }) as const;
      const cut = Answer.stuck.make({ why: "cut" });
      const stuckCut = { _tag: "event", name: "stuck", data: { why: "cut" } };
      const blank = (name: string) => [
        deliver(fix(""), name + "-empty"),
        deliver(fix("   "), name + "-spaces"),
        deliver(fix("\n\t "), name + "-lines"),
      ];
      const { events, calls, refused } = yield* lives(
        [...blank("never"), deliver(write, "w1"), ...blank("running")],
        [answerTo(0, cut), ...blank("answered"), deliver(fix(NOTES), "f1"), ...blank("fixing")],
        [answerTo(1, cut), ...blank("restarted")],
      );
      expect(calls.map(({ id }) => id)).toEqual(["w1", "f1"]);
      expect(calls[1]!.ask).toEqual({ _tag: "fix", notes: NOTES });
      expect(events).toEqual([stuckCut, stuckCut]);
      expect(refused).toBe(15);
    }).pipe(Effect.scoped),
);
