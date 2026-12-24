// V6 on the rows that `edit` and `verify` themselves save: however one of them ends, a review beside it still finds who built what. Rows that a law
// writes by hand can only have the shapes its writer thought of, so here the two programs write them.
import { NodeCrypto } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as edit from "@kalfa/fabrika/work/edit";
import * as verify from "@kalfa/fabrika/work/verify";
import { CommitId } from "@kalfa/git/CommitId";
import type { TurnRefused } from "@kalfa/os";
import { Effect, Fiber, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { recorded } from "./Authors.ts";
import { repository } from "./Changes.test-support.ts";
import { args, building, good, type Hitch, type Left } from "./Edits.test-support.ts";
import { buildersOf } from "./Edits.ts";
import { asked, world } from "./Reviews.test-support.ts";
import { broken } from "./RoleBriefs.test-support.ts";
import { agent, project, request } from "./Tracker.test-support.ts";

type World = Effect.Success<typeof building>;
type Job = Effect.Success<ReturnType<World["job"]>>;
/** One way to an end: what is wrong before the write, or where its process goes away for good, so that a later write of the job ends it. */
interface Way {
  readonly set?: (on: World, job: Job) => Effect.Effect<unknown, unknown> | void;
  /** Its job does not hold the ticket. */
  readonly holds?: false;
  /** It carries words that are not the ticket's. */
  readonly words?: string;
  readonly leaves?: "ask" | "send";
}
type Ways = Readonly<Record<string, Way>>;
/** What is saved of a write before its end. */
const before = { alone: [], asked: ["asked"], taken: ["asked", "taken"] } as const;
type Place = keyof typeof before;

/** The worktree of the next turn is this. */
const leaves = (left: Left): Way => ({ set: ({ script }) => void (script.left = left) });
/** Every look at the worktree meets this. */
const meets = (hitch: Hitch): Way => ({
  set: ({ hitches }) => void hitches.push(...Array.from({ length: 9 }, () => hitch)),
});
const ends = (outcome: World["script"]["outcome"]): Way => ({
  set: ({ script }) => void (script.outcome = outcome),
});
const refuses = (reason: TurnRefused["reason"]): Way => ({
  set: ({ script }) => void (script.refusal = reason),
});
const unread = (role: Parameters<typeof broken>[0]): Ways => ({
  "no role brief": { set: ({ script }) => void (script.briefs = broken(role, "missing")) },
});
const [laws, build] = good.commits;
/** Each no of the project to a turn that is final. The others are asked again. */
const refusals: Record<Exclude<TurnRefused["reason"], "unavailable">, Way> = {
  invalid: refuses("invalid"),
  denied: refuses("denied"),
  changed: refuses("changed"),
  ended: refuses("ended"),
};
/** Only after its turn was taken: what git, the turn or the rules say. */
const late = (taken: Ways) => ({ alone: "never", asked: "never", taken }) as const;
/** Only the program says it, and it asks the project for nothing then. */
const unsaved = { alone: "never", asked: "never", taken: "never" } as const;
/** Before its turn, and never after. */
const early = (alone: Ways) => ({ alone, asked: "never", taken: "never" }) as const;

/**
 * Each word of a stuck edit, at each place where one is saved. The compiler asks for every word and place, and a law below holds each way to its
 * own. That a word never comes at a place is said by hand, from the code.
 */
const STUCK: Record<typeof edit.Why.Type, Record<Place, Ways | "never">> = {
  refused: {
    alone: {
      "no ticket": { holds: false },
      "other words": { words: "Something else" },
      "no builder": { set: ({ script }) => void (script.builder = "gone") },
      "no branch": { set: ({ script }) => void (script.head = "gone") },
      "a session on another commit": {
        set: (on, { owner }) => on.saveSession(on.originOf(owner.id), on.elsewhere),
      },
    },
    asked: { ...refusals, "gone before the ask": { leaves: "ask" } },
    taken: {
      "a refused turn": ends({ how: "refused" }),
      "a stopped builder": { set: ({ script }) => void (script.stops = true) },
      "gone before the send": { leaves: "send" },
    },
  },
  no_planner_brief: early(unread("planner")),
  no_builder_brief: early(unread("builder")),
  no_reviewer_brief: early(unread("reviewer")),
  nothing: unsaved,
  cut: late({ "a stuck turn": ends({ how: "stuck" }) }),
  stopped: late({
    "a turn out of words": ends({ how: "ended", reason: "max_tokens" }),
    "a malformed turn": ends({ how: "malformed" }),
  }),
  commits: late({ "no commit": leaves({ commits: [] }) }),
  message: late({ "no message": leaves({ commits: [{ ...laws!, message: "" }, build!] }) }),
  tests: late({ "the build first": leaves({ commits: [build!, laws!] }) }),
  left: late({ "a file over": leaves({ ...good, files: { "src/new.ts": "" } }) }),
  line: late({ "a merge": leaves({ commits: [laws!, { ...build!, on: "both" }] }) }),
  mode: late({ "a mode": meets("mode") }),
  path: late({ "a folder in the way": meets("path") }),
  text: late({ "no text": meets("text") }),
  size: late({ "too large": meets("size"), "too slow": meets("late") }),
  worktree: late({
    "no worktree": meets("worktree"),
    "no container": meets("container"),
    "no session": meets("gone"),
  }),
};
/** Each no of a check, which saves nothing. */
const FAILED: Record<
  typeof verify.Why.Type,
  (on: World, job: Job) => Effect.Effect<unknown, unknown> | void
> = {
  // Its request names another turn.
  other: () => {},
  changed: (on, job) => on.rework(job, { ...good, files: { "a.ts": "" } }),
  moved: (on) => on.reword,
  worktree: (on) => void on.hitches.push(...Array.from({ length: 9 }, () => "worktree" as const)),
};

/** Moves the clock on until this has ended. */
const inTime = <A, E, R>(run: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(run);
    yield* TestClock.adjust("70 seconds").pipe(
      Effect.andThen(Effect.yieldNow),
      Effect.repeat({ while: () => fiber.pollUnsafe() === undefined }),
    );
    return yield* Fiber.join(fiber);
  });
const readEdited = Schema.decodeUnknownSync(
  Schema.Struct({ _tag: Schema.Literal("edited"), edit: edit.Edit }),
);
const treesOf = (answer: unknown) => readEdited(answer).edit.commits.map(({ tree }) => tree);
const doing = (run: Effect.Effect<unknown, unknown> | void) => Effect.orDie(run ?? Effect.void);

/** A world of `edit` with a second ticket, and one good edit of another job made in it at the end. */
const starting = Effect.gen(function* () {
  const on = yield* building;
  const { project: _p, ticket: _t, accepted: _a, request: _r, ...words } = on.data.plan;
  yield* on.env.api.fileTicket(request("another"));
  yield* on.env.api.record(request("plan-2"), 2, 1, words);
  const second = yield* on.env.read(2);
  const plain = { ...on.script };
  /** One request of a job in a life of its own. */
  const ask = Effect.fnUntraced(function* (
    kind: "write" | "fix" | "check",
    id: string,
    { step }: Job,
    ticket: number,
    data: Record<string, unknown>,
  ) {
    const open = yield* on.open();
    return yield* yield* open({ kind, id, by: step, data, args: { ...args, ticket } });
  }, Effect.scoped);
  const dataOf = (ticket: number) =>
    ticket === 1 ? on.data : { brief: second, plan: second.plan! };
  return {
    on,
    ask,
    dataOf,
    job: (n: number, ticket: number, holds = true) =>
      on.job(n, ticket === 1 ? on.before : second, holds),
    /** What builders the rows have, once another job made a good edit for the first ticket. */
    beside: Effect.fnUntraced(function* (
      other: Job,
      ticket: number,
      found: readonly (readonly string[])[],
    ) {
      Object.assign(on.script, plain);
      on.hitches.length = 0;
      if (ticket === 1) yield* on.end(other);
      const brief = yield* on.env.read(1);
      const job = yield* on.job(40, brief);
      const trees = treesOf(
        yield* inTime(ask("write", "good", job, 1, { brief, plan: brief.plan! })),
      );
      const { builders } = yield* on.ledger.transaction((tx) => ({
        builders: buildersOf(tx, project),
      }));
      const by = (ticket: number, trees: readonly string[]) => ({
        agent: agent.id,
        ticket,
        trees,
      });
      expect(yield* Effect.result(Effect.fromResult(builders))).toMatchObject({
        _tag: "Success",
        success: [...found.map((each) => by(ticket, each)), by(1, trees)],
      });

      // The very same rows, in a project with a change of somebody else to review.
      const w = yield* world;
      const commit = yield* w.build();
      for (const [n, row] of (yield* on.rows).entries())
        yield* w.append("edits/" + project, "real" + n, row._tag, row as never);
      expect(yield* inTime(asked(w, "r1", commit))).toEqual({ _tag: "approved", commit });
    }),
    tagsOf: (id: string) =>
      Effect.map(on.rows, (rows) =>
        rows
          .filter((row) => (row as { readonly request?: unknown }).request === id)
          .map(({ _tag }) => _tag),
      ),
  };
});

const TICKETS = [
  ["the same ticket", 1],
  ["another ticket", 2],
] as const;
const stuck = Object.entries(STUCK).flatMap(([why, places]) =>
  Object.entries(places).flatMap(([place, ways]) =>
    ways === "never"
      ? []
      : Object.entries(ways).flatMap(([what, way]) =>
          TICKETS.map(([of, ticket]) => ({ why, place: place as Place, what, way, of, ticket })),
        ),
  ),
);
// Plants: fail on any end without its request; fail on one that is not `refused`; leave out a builder whose edit is stuck.
it.effect.each(stuck)(
  "V6 an edit that ends as $why ($what, $place) hides no other builder and stops no review, beside a good edit of $of",
  ({ why, place, way, ticket }) =>
    Effect.gen(function* () {
      const { on, ask, job: jobOf, dataOf, beside, tagsOf } = yield* starting;
      const job = yield* jobOf(20, ticket, way.holds);
      yield* doing(way.set?.(on, job));
      const data = dataOf(ticket);
      const write = (id: string) =>
        ask(
          "write",
          id,
          job,
          ticket,
          way.words ? { ...data, brief: { ...data.brief, body: way.words } } : data,
        );
      const found: (readonly string[])[] = place === "alone" ? [] : [[]];
      if (way.leaves) {
        const whole = yield* starting;
        const { calls } = whole.on;
        const twin = yield* whole.job(20, ticket);
        whole.on.goOn();
        yield* inTime(whole.ask("write", "w1", twin, ticket, whole.dataOf(ticket)));
        const hit = yield* on.stopAt(calls.indexOf(way.leaves) + 1, "before");
        yield* Effect.raceFirst(Effect.asVoid(write("w1")), hit);
        on.goOn();
        on.script.ended.add("w1");
        found.push(treesOf(yield* inTime(write("w2"))));
      } else expect(yield* inTime(write("w1"))).toEqual({ _tag: "stuck", why });
      expect(yield* tagsOf("w1")).toEqual([...before[place], "stuck"]);
      expect(yield* on.rows).toContainEqual({ _tag: "stuck", request: "w1", why });
      yield* beside(job, ticket, found);
    }).pipe(Effect.scoped, Effect.provide(NodeCrypto.layer)),
);

// Plant: take a check's row for an accepted edit.
// Only the first ticket can be reworded here, so `moved` is there alone.
it.effect.each(
  [undefined, ...(Object.keys(FAILED) as (keyof typeof FAILED)[])].flatMap((why) =>
    TICKETS.filter(([, ticket]) => why !== "moved" || ticket === 1).map(([of, ticket]) => ({
      why,
      says: why ?? "verified",
      of,
      ticket,
    })),
  ),
)(
  "V6 an accepted edit whose check says $says is a builder's, hides no other and stops no review, beside a good edit of $of",
  ({ why, ticket }) =>
    Effect.gen(function* () {
      const { on, ask, job: jobOf, dataOf, beside, tagsOf } = yield* starting;
      const job = yield* jobOf(20, ticket);
      const answer = yield* inTime(ask("write", "w1", job, ticket, dataOf(ticket)));
      const { edit: made } = readEdited(answer);
      if (why) yield* doing(FAILED[why](on, job));
      const claimed = why === "other" ? { ...made, turn: "another" } : made;
      expect(yield* inTime(ask("check", "c1", job, ticket, { edit: claimed }))).toMatchObject(
        why ? { _tag: "failed", why } : { _tag: "verified" },
      );
      expect(yield* tagsOf("w1")).toEqual(["asked", "taken", "accepted"]);
      expect(yield* tagsOf("c1")).toEqual(why ? [] : ["verified"]);
      yield* beside(job, ticket, [treesOf(answer)]);
    }).pipe(Effect.scoped, Effect.provide(NodeCrypto.layer)),
);

/** One turn of a job: whose it is, and whether it leaves a file over, so that its commits stay behind without an edit. */
const TURNS = [
  { by: "here", ends: "accepted" },
  { by: "here", ends: "stuck" },
  { by: "another", ends: "accepted" },
  { by: "another", ends: "stuck" },
] as const;
const lines = TURNS.flatMap((one) =>
  TURNS.flatMap((two) => TURNS.map((three) => [one, two, three] as const)),
).map((turns) => ({
  turns,
  what: turns.map(({ by, ends }) => `${by === "here" ? "one" : "the other"} ${ends}`).join(", "),
}));
/** A new commit, which may be the first of a job. */
const numbered = (n: number) => ({ message: `${n}\n`, changes: { [`src/${n}.test.ts`]: "red" } });
// The commits of an earlier, stuck turn are in the home of its own builder. Another builder gets a home of its own, so it never takes them over.
it.effect.each(lines)(
  "V6 each commit of a job's line is made by whoever's turn left it, also in a change of another ticket: $what",
  ({ turns }) =>
    Effect.gen(function* () {
      const { on, ask, job: jobOf, dataOf } = yield* starting;
      const job = yield* jobOf(20, 1);
      let n = 0;
      /** The maker of each commit of the last accepted edit, and of those left behind in the home of the last turn. */
      let line: readonly string[] = [];
      let behind = { of: "", count: 0 };
      let trees: readonly string[] = [];
      const builders: { agent: string; ticket: number; trees: readonly string[] }[] = [];
      for (const [at, { by, ends: how }] of turns.entries()) {
        const id = by === "here" ? agent.id : "another";
        const left = behind.of === id ? behind.count : 0;
        // A first edit has two commits in all. A fix that is accepted leaves two of its own.
        const adds = how === "stuck" ? 1 : line.length ? 2 : 2 - left;
        Object.assign(on.script, {
          builder: by,
          left: {
            from: "here",
            commits: Array.from({ length: adds }, () => numbered(++n)),
            files: how === "stuck" ? { "src/over.ts": "" } : {},
          } satisfies Left,
        });
        const answer = yield* inTime(
          at === 0
            ? ask("write", "t0", job, 1, dataOf(1))
            : ask("fix", "t" + at, job, 1, { notes: "Fix it." }),
        );
        if (how === "stuck") {
          expect(answer).toMatchObject({ _tag: "stuck" });
          behind = { of: id, count: left + 1 };
          builders.push({ agent: id, ticket: 1, trees: [] });
          continue;
        }
        trees = treesOf(answer);
        const own = left + adds;
        line = [...line, ...Array.from({ length: own }, () => id)];
        expect(trees).toHaveLength(line.length);
        behind = { of: id, count: 0 };
        builders.push({ agent: id, ticket: 1, trees: trees.slice(-own) });
      }
      const read = <A, E>(rows: (tx: Parameters<typeof buildersOf>[0]) => Result.Result<A, E>) =>
        Effect.flatMap(
          on.ledger.transaction((tx) => ({ found: rows(tx) })),
          ({ found }) => Effect.fromResult(found),
        );
      expect(yield* read((tx) => buildersOf(tx, project))).toEqual(builders);

      const target = CommitId.make(on.base);
      const about = { project, repository, branch: "work/2", ticket: 2, commit: target, target };
      const madeBy = (held: readonly string[]) =>
        read((tx) =>
          recorded(
            tx,
            about,
            held.map((tree) => ({ id: target, tree })),
          ),
        );
      for (const [at, maker] of line.entries())
        expect(yield* madeBy([trees[at]!])).toEqual({
          _tag: "known",
          agents: new Set([maker]),
          outside: 0,
        });
      expect(yield* madeBy(trees)).toEqual({ _tag: "known", agents: new Set(line), outside: 0 });
    }).pipe(Effect.scoped, Effect.provide(NodeCrypto.layer)),
);
