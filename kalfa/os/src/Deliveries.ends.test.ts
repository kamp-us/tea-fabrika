// How a delivery ends without its own merge: another commit took its place, somebody took it out, or it can no longer merge.
import { expect, it } from "@effect/vitest";
import { ChangeRequest, Check, Read } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import { EntryId } from "@kalfa/ledger";
import { Arbitrary, Effect, Option, Result, Schema, Scope } from "effect";

import {
  account,
  ci,
  depth,
  draws,
  landed,
  pending,
  proof,
  queued,
  rule,
  stranger,
  turnPlaces,
  waiting,
  world,
} from "./Deliveries.test-support.ts";
import { Deliveries } from "./Deliveries.ts";

type World = Effect.Success<ReturnType<typeof world>>;
type Site = Effect.Success<ReturnType<World["site"]>>;
type Binding = ReturnType<World["bindingOf"]>;
type Plan = Parameters<World["meet"]>[0];
type Account = Parameters<World["takeOut"]>[3];
/** The change's first commit is patch set 1. Each push after it is the next one. */
const replaced = (commit: CommitId, patchSet = 2) => ({
  _tag: "replaced",
  commit,
  change: expect.any(Number),
  patchSet,
});
const withdrawn = (name: string | null) => ({ _tag: "withdrawn", account: name });
const checks = (...names: readonly string[]) => waiting({ _tag: "checks", names });
const leaving = (commit: CommitId) => ({ ...queued(commit), missing: [proof] });

let files = 0;
/** An approved change, with a file that a push to `main` can be in conflict with. */
const allowed = Effect.fnUntraced(function* (w: World) {
  const file = "clash-" + ++files;
  const at = yield* w.site({ [file]: "mine\n" });
  yield* w.approve(at.change, at.c1);
  return { ...at, file };
});
const headOf = (w: World) => Effect.map(w.headOf(w.main), (head) => head!);
const isMerged = (w: World, commit: CommitId) =>
  Effect.flatMap(headOf(w), (head) => Effect.orDie(w.git.isAncestor(commit, head)));
/** Somebody moves `main` on. */
const move = Effect.fnUntraced(function* (w: World, files: Parameters<World["commit"]>[1]) {
  yield* w.push(w.main, yield* w.commit([yield* headOf(w)], files));
});
/** A push to the change's branch, as a person does it. */
const pushOn = Effect.fnUntraced(function* (w: World, at: Site, on = at.c1) {
  const next = yield* w.commit([on], { [`next-${at.n}`]: "next\n" });
  yield* w.push(at.source, next);
  return next;
});
/** The rows of one delivery, by their kind. */
const rowsOf = (w: World, { request }: Binding) =>
  Effect.map(w.rows, (all) =>
    all
      .filter(({ body }) => Schema.is(Schema.Struct({ request: Schema.Literal(request) }))(body))
      .map(({ type }) => type),
  );

/** What later readers of the rows are told: how this one delivery has ended, or nothing. */
const endOf = (w: World, { project, name, id, request }: Binding) =>
  w.ledger
    .transaction((tx) => Deliveries.end(tx, { project, name, id, request }))
    .pipe(Effect.flatMap(Effect.fromResult), Effect.orDie);

const ends = ["replaced", "own", "conflict", "checks", "closed"] as const;
type End = (typeof ends)[number];
/** Makes what ends the delivery happen, and says how it must end, what the host shows from then on, and how a person undoes it. */
const strike = Effect.fnUntraced(function* (
  w: World,
  end: End,
  at: Effect.Success<ReturnType<typeof allowed>>,
) {
  const back = w.push(at.source, at.c1);
  if (end === "replaced" || end === "own") {
    const next = yield* pushOn(w, at);
    if (end === "own") yield* w.publish(at, next, { patchSet: 2 });
    const look = end === "own" ? { _tag: end, commit: next } : replaced(next);
    return { look, over: {}, undo: back };
  }
  if (end === "conflict") {
    yield* move(w, { [at.file]: "theirs\n" });
    const undo = move(w, { [at.file]: undefined });
    return { look: { _tag: "failed", why: end }, over: {}, undo };
  }
  if (end === "checks") {
    yield* w.check(at.c1, "Failed");
    return { look: { _tag: "failed", why: end }, over: {}, undo: w.check(at.c1) };
  }
  // The local host cannot close a change yet, so its answer is changed.
  const over: NonNullable<Plan["over"]> = (hosts) => ({
    place: (id) =>
      Effect.map(
        hosts.place(id),
        Option.map((place) => {
          if (!Schema.is(ChangeRequest.Open)(place.change)) return place;
          const { _tag, ...fields } = place.change;
          return { ...place, change: new ChangeRequest.Closed(fields) };
        }),
      ),
  });
  return { look: withdrawn(null), over: { over }, undo: Effect.void };
});

const merges = ["none", "whole", "before its move", "after its move", "late"] as const;
const upTo = (maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));

// Plants: tell the end before the entry is out; save no `leaving`; take the reply of a withdrawal for the end; look at the place no more once
// `leaving` is saved; end a saved `landed` a second time; say the end of a delivery by its `leaving`, without its `landed`, or by the
// rows of another.
it.effect.prop(
  "RP2 over its own entry, replaced, a conflict, a red check, a closed change and our own push each end once, whatever is killed or lost, and `landed` is said exactly when c1 merged",
  { ...draws, cut: upTo(30), step: upTo(30), lost: upTo(2) },
  ({ cut, step, lost, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const seen = new Map<string, { killed: number; won: number; ended: number }>();
      let turn = 0;
      for (const end of ends)
        for (const merge of merges) {
          turn++;
          const at = yield* allowed(w);
          const b = w.bindingOf(at);
          const name = `${end}, merge ${merge}, turn ${turn}`;
          const count = seen.get(end) ?? { killed: 0, won: 0, ended: 0 };
          seen.set(end, count);
          w.meet({});
          expect(yield* w.look(b), name).toEqual(queued(at.c1));
          if (merge === "whole") expect(yield* w.merge, name).toBeDefined();
          const half =
            merge === "none" || merge === "whole"
              ? undefined
              : yield* w.mergeHalf(merge === "after its move");
          const { look, over, undo } = yield* strike(w, end, at);
          const lose = ([undefined, "landed", "never"] as const)[(lost + turn) % 3];
          // The host's own process merges beside the look, at one of its calls.
          let calls = 0;
          const beside = (step + turn * 5) % 16;
          const plan = (kill: number): Plan => ({
            ...over,
            kill,
            ...(lose ? { loseOut: lose } : {}),
            before: () =>
              merge !== "none" && calls++ === beside ? Effect.asVoid(w.merge) : Effect.void,
          });
          // The first kill always lands: no first look ends in fewer calls.
          for (const kill of [(cut + turn * 3) % 6, (cut + turn * 7) % 23]) {
            w.meet(plan(kill));
            if (pending(yield* Effect.exit(w.look(b)))) count.killed++;
          }
          if (merge === "late") yield* half!.late;
          // A merge that is half done is settled once the target has moved on.
          else if (half) yield* move(w, { ["on-" + at.n]: "on\n" });
          const looks = [];
          for (let n = 0; n < 5; n++) {
            w.meet(over);
            const shown = yield* w.look(b);
            looks.push(shown._tag);
            const isEnd = shown._tag !== "queued" && shown._tag !== "waiting";
            expect(yield* endOf(w, b), name).toEqual(isEnd ? Option.some(shown) : Option.none());
            if (isEnd) break;
            // The place in the queue is still open: no end is said before it is known.
            expect([queued(at.c1), leaving(at.c1)], name).toContainEqual(shown);
            yield* w.merge;
          }
          const won = yield* isMerged(w, at.c1);
          if (won) count.won++;
          else count.ended++;
          const last = yield* w.look(b);
          expect(looks.at(-1), `${name}: ${looks.join()}`).toBe(last._tag);
          if (won) expect(last._tag, name).toBe("landed");
          else expect(last, name).toEqual(look);
          const rows = yield* rowsOf(w, b);
          const tally = (type: string) => rows.filter((each) => each === type).length;
          expect([tally("landed"), tally("left")], name).toEqual(won ? [1, 0] : [0, 1]);
          const other = { ...b, request: EntryId.make("another") };
          expect(yield* endOf(w, other), name).toEqual(Option.none());
          expect(tally("leaving"), name).toBeLessThanOrEqual(1);
          expect(tally("asked"), name).toBe(1);
          // What ended it is undone, and still nothing merges.
          yield* undo;
          w.meet({});
          for (const _again of [1, 2]) {
            expect(yield* w.look(b), name).toEqual(last);
            yield* w.merge;
          }
          expect(yield* isMerged(w, at.c1), name).toBe(won);
          expect([w.sends(), w.outs()], name).toEqual([0, 0]);
        }
      for (const [end, { killed, won, ended }] of seen)
        for (const [what, times] of Object.entries({ killed, won, ended }))
          expect(times, `${end} ${what}`).toBeGreaterThan(0);
    }),
  { ...depth, timeout: 60_000 },
);

// Plants: let `admit` pass over a saved `leaving`; save `leaving` though a new try came; save it on what `madeBy` said before; save `left` beside a
// `landed`.
it.effect.prop(
  "RP2 of two looks at once, no request follows an end, no end forgets a request, and none is told on rows that changed",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      /** Runs this once, just before the `nth` of these calls of the outer look. */
      const once = (at: string, inner: Effect.Effect<void>, nth = 1) => {
        let began = false;
        w.meet({
          before: (call, times) => {
            if (began || call !== at || times !== nth) return Effect.void;
            began = true;
            return inner;
          },
        });
      };
      // The outer look is about to ask as the inner one ends the delivery.
      const one = yield* allowed(w);
      const b1 = w.bindingOf(one);
      let next = one.c1;
      const inner = Effect.gen(function* () {
        next = yield* pushOn(w, one);
        expect(yield* Effect.orDie(w.look(b1))).toEqual(replaced(next));
      });
      once("writer", inner);
      expect(pending(yield* Effect.exit(w.look(b1)))).toBe(true);
      expect(w.sends()).toBe(0);
      expect(yield* rowsOf(w, b1)).toEqual(["found", "leaving", "left"]);
      expect(yield* w.look(b1)).toEqual(replaced(next));

      // The outer look is about to end it as the push is undone and the inner one asks.
      const file = ".github/two.yaml";
      const two = { ...(yield* w.site({ [file]: "on: push\n" })), file };
      const b2 = w.bindingOf(two);
      w.meet({});
      yield* w.look(b2);
      yield* pushOn(w, two);
      yield* w.approve(two.change, two.c1);
      const asks = Effect.gen(function* () {
        yield* w.push(two.source, two.c1);
        expect(yield* Effect.orDie(w.look(b2))).toEqual(queued(two.c1));
      });
      once("ledger", asks, 3);
      expect(pending(yield* Effect.exit(w.look(b2)))).toBe(true);
      expect(yield* rowsOf(w, b2)).toEqual(["found", "asked", "answered"]);
      expect(yield* w.look(b2)).toEqual(queued(two.c1));
      const m2 = yield* w.merge;
      expect(m2).toBeDefined();
      expect(yield* w.look(b2)).toEqual(landed(m2));

      // Our own job sends one more push just then: what it pushes is on its way.
      const three = yield* allowed(w);
      const b3 = w.bindingOf(three);
      w.meet({});
      yield* w.look(b3);
      const theirs = yield* pushOn(w, three);
      let own: Effect.Success<ReturnType<World["publish"]>> | undefined;
      const opens = Effect.gen(function* () {
        own = yield* w.publish(three, yield* w.commit([theirs], { own: "own\n" }));
      });
      once("ledger", opens, 3);
      expect(pending(yield* Effect.exit(w.look(b3)))).toBe(true);
      expect(yield* rowsOf(w, b3)).not.toContain("leaving");
      expect(yield* w.look(b3)).toEqual(waiting({ _tag: "commit" }));
      yield* own!.answer("moved");
      expect(yield* w.look(b3)).toEqual(replaced(theirs));

      // The outer look has seen that nothing merged, and then the push is undone and somebody else's entry merges c1.
      const four = yield* allowed(w);
      const b4 = w.bindingOf(four, "observe");
      w.meet({});
      yield* w.look(b4);
      yield* pushOn(w, four);
      let m4: Effect.Success<World["merge"]>;
      const lands = Effect.gen(function* () {
        yield* w.push(four.source, four.c1);
        yield* w.enqueue(four.change, four.c1);
        m4 = yield* w.merge;
        expect(yield* Effect.orDie(w.look(b4))).toEqual(landed(m4));
      });
      once("ledger", lands, 5);
      const slower = yield* w.look(b4);
      expect(m4).toBeDefined();
      expect(slower).toEqual(landed(m4));
      expect(yield* rowsOf(w, b4)).toEqual(["found", "leaving", "landed"]);
    }),
  depth,
);

// Plants: leave the entry in the queue; tell a `ready` that was replaced that c1 is back; number a commit that is put back as it was at first.
it.effect.prop(
  "RP3 replaced and then pushed back to c1, nothing merges until a new `ready` asks, and that one lands once",
  { ...draws, early: Arbitrary.schema(Schema.Boolean) },
  ({ early, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      const b = w.bindingOf(at);
      w.meet({});
      expect(yield* w.look(b)).toEqual(queued(at.c1));
      const next = yield* pushOn(w, at);
      // The push may be undone before the entry is out, but after the end is saved.
      w.meet(early ? { loseOut: "never" } : {});
      expect(yield* w.look(b)).toEqual(early ? leaving(at.c1) : replaced(next));
      yield* w.push(at.source, at.c1);
      w.meet({});
      expect(yield* w.look(b)).toEqual(replaced(next));
      expect(yield* w.merge).toBeUndefined();
      expect(yield* w.look(b)).toEqual(replaced(next));
      // The commit that is put back is a new patch set, so whoever follows the other one hears of it.
      const other = w.bindingOf({ ...at, c1: next }, "observe", {
        request: EntryId.make("other" + at.n),
      });
      expect(yield* w.look(other)).toEqual({ ...replaced(at.c1, 3), change: at.change.number });
      expect(w.sends()).toBe(0);
      const again = w.bindingOf(at, "ready", { request: EntryId.make("again" + at.n) });
      expect(yield* w.look(again)).toEqual(queued(at.c1));
      expect(w.sends()).toBe(1);
      const m1 = yield* w.merge;
      expect(m1).toBeDefined();
      expect(yield* w.look(again)).toEqual(landed(m1));
      expect(yield* w.look(b)).toEqual(replaced(next));
    }),
  depth,
);

// Plant: leave a request with no answer out of `out`.
it.effect.prop(
  "RP4 a `ready` whose request has no answer is replaced, and the request that arrives after that makes no entry",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      const b = w.bindingOf(at);
      w.meet({ lose: "never" });
      for (const _again of [1, 2]) expect(yield* w.look(b)).toEqual(waiting(proof));
      const next = yield* pushOn(w, at);
      w.meet({});
      expect(yield* w.look(b)).toEqual(replaced(next));
      yield* w.push(at.source, at.c1);
      const answers = yield* w.arrive;
      expect(answers).toHaveLength(2);
      for (const answer of answers) expect(String(answer)).toContain("EntryWithdrawn");
      expect(yield* w.requestOf(at.change)).toBeUndefined();
      expect(yield* w.merge).toBeUndefined();
      expect(yield* w.look(b)).toEqual(replaced(next));
    }),
  depth,
);

const bot = account(7, "bot", "bot");
/** Who takes an entry out, and the name the event gives. */
const takers: readonly (readonly [string, Account, string | null])[] = [
  ["a named account", stranger, "stranger"],
  ["nobody known", stranger, null],
  ["our own bot, for another job", bot, "bot"],
  ["an account without a name", account(9, ""), null],
];

// Plants: tell a withdrawal of our bot's as our own; look at every withdrawal of the change; take the last of them; save no `saw`; read none
// from `AlreadyQueued`; pass an empty name on.
it.effect.prop(
  "RP5 an entry that somebody took out ends each delivery that followed it with who did it or null, and one from before ends nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const [who, by, name] of takers)
        for (const kind of ["ready", "observe", "ready behind another", "ready beaten"] as const) {
          const at = yield* allowed(w);
          const label = `${kind}, ${who}`;
          // One that was taken out before this delivery began, by someone else.
          yield* w.enqueue(at.change, at.c1, "old" + at.n);
          yield* w.takeOut(at.change, at.c1, "old" + at.n, account(5, "old"));
          const b = w.bindingOf(at, kind === "observe" ? kind : "ready");
          const out = Effect.gen(function* () {
            const entry = (yield* w.requestOf(at.change))!;
            yield* w.takeOut(at.change, at.c1, entry, by);
            if (who === "nobody known") w.forget(entry);
          });
          w.meet({});
          if (kind === "observe") expect(yield* w.look(b), label).toEqual(waiting());
          if (kind === "ready beaten") {
            // Another entry gets there between the look and the request, and is gone before the next look.
            w.meet({
              before: (call, nth) =>
                call === "send"
                  ? Effect.asVoid(w.enqueue(at.change, at.c1))
                  : call === "entry" && nth === 2
                    ? Effect.scoped(out)
                    : Effect.void,
            });
          } else {
            if (kind !== "ready") yield* w.enqueue(at.change, at.c1);
            expect(yield* w.look(b), label).toEqual(queued(at.c1));
            yield* out;
          }
          // Another one that this delivery never saw came and went.
          if (kind !== "ready beaten") {
            yield* w.enqueue(at.change, at.c1, "unseen" + at.n);
            yield* w.takeOut(at.change, at.c1, "unseen" + at.n, account(6, "unseen"));
          }
          for (const _again of [1, 2]) expect(yield* w.look(b), label).toEqual(withdrawn(name));
          expect(yield* w.merge, label).toBeUndefined();
          const asks = { ready: 1, observe: 0, "ready behind another": 0, "ready beaten": 1 };
          expect(
            (yield* rowsOf(w, b)).filter((type) => type === "asked"),
            label,
          ).toHaveLength(asks[kind]);
        }
    }),
  { ...depth, timeout: 60_000 },
);

// Plants: name the followed entry that is out while another one waits; read the followed entries oldest first.
it.effect.prop(
  "RP5 an `observe` whose entry was taken out follows the next one while that waits, and names who took that one out",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      const b = w.bindingOf(at, "observe");
      const [first, second] = ["x" + at.n, "y" + at.n];
      w.meet({});
      yield* w.enqueue(at.change, at.c1, first);
      expect(yield* w.look(b)).toEqual(queued(at.c1));
      yield* w.takeOut(at.change, at.c1, first, account(5, "first"));
      yield* w.enqueue(at.change, at.c1, second);
      for (const _again of [1, 2]) expect(yield* w.look(b)).toEqual(queued(at.c1));
      yield* w.takeOut(at.change, at.c1, second, account(6, "second"));
      expect(yield* w.look(b)).toEqual(withdrawn("second"));
      expect(w.sends()).toBe(0);
    }),
  depth,
);

// `finish_change` follows a commit before its review, and asks for it to land after that. By hand: the end of the `ready`, and what the
// `observe` shows then. Plants: tell the `observe` of each entry that is gone; of none that this process asked for or not.
const both = ["conflict", "checks", "taken out", "replaced", "landed"] as const;
it.effect.prop(
  "RP5 of an `observe` and a later `ready` of one process, the `ready` alone tells what became of its own entry, and both tell a merge or a push",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const what of both) {
        const at = yield* allowed(w);
        const watch = w.bindingOf(at, "observe", { request: EntryId.make("watch" + at.n) });
        const b = w.bindingOf(at, "ready", { request: EntryId.make("ready" + at.n) });
        w.meet({});
        expect(yield* w.look(watch), what).toEqual(waiting());
        for (const each of [b, watch]) expect(yield* w.look(each), what).toEqual(queued(at.c1));
        let ends: unknown;
        let shows: unknown;
        if (what === "conflict") {
          yield* move(w, { [at.file]: "theirs\n" });
          ends = { _tag: "failed", why: what };
          shows = waiting({ _tag: "merge" });
        } else if (what === "checks") {
          yield* w.check(at.c1, "Failed");
          ends = { _tag: "failed", why: what };
          shows = checks("ci");
        } else if (what === "taken out") {
          yield* w.takeOut(at.change, at.c1, (yield* w.requestOf(at.change))!, stranger);
          ends = withdrawn(stranger.name);
          shows = waiting();
        } else if (what === "replaced") ends = shows = replaced(yield* pushOn(w, at));
        else ends = shows = landed(yield* w.merge);
        for (const _again of [1, 2]) {
          expect(yield* w.look(b), what).toEqual(ends);
          expect(yield* w.look(watch), what).toEqual(shows);
        }
      }
    }),
  depth,
);

// Plants: skip a request that any process sent; skip each one once this process has sent its own.
it.effect.prop(
  "RP5 an `observe` tells who took out the entry that another process asked for, also after its own process had one taken out",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const hadOwn of [false, true]) {
        const at = yield* allowed(w);
        const watch = w.bindingOf(at, "observe", { request: EntryId.make("watch" + at.n) });
        const asks = Effect.fnUntraced(function* (over: Parameters<World["bindingOf"]>[2]) {
          const b = w.bindingOf(at, "ready", over);
          for (const each of [b, watch]) expect(yield* w.look(each)).toEqual(queued(at.c1));
          yield* w.takeOut(at.change, at.c1, (yield* w.requestOf(at.change))!, stranger);
          expect(yield* w.look(b)).toEqual(withdrawn(stranger.name));
        });
        w.meet({});
        if (hadOwn) {
          yield* asks({ request: EntryId.make("own" + at.n) });
          expect(yield* w.look(watch)).toEqual(waiting());
        }
        const { name, id } = (yield* w.site()).job;
        yield* asks({ request: EntryId.make("theirs" + at.n), name, id });
        expect(yield* w.look(watch)).toEqual(withdrawn(stranger.name));
      }
    }),
  depth,
);

// Plant: ask again when the host says that the entry was taken out.
it.effect.prop(
  "RP5 a `ready` whose entry was taken out saves no new try at any later look",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      const b = w.bindingOf(at);
      w.meet({});
      expect(yield* w.look(b)).toEqual(queued(at.c1));
      yield* w.takeOut(at.change, at.c1, (yield* w.requestOf(at.change))!, stranger);
      const tries = yield* w.tries;
      for (const _again of [1, 2, 3, 4]) yield* Effect.exit(w.look(b));
      expect(yield* w.tries).toBe(tries);
      expect(w.sends()).toBe(1);
    }),
  depth,
);

// Plants: take every check that has not passed for a red one; judge a red check before the queue, or on an entry that is not ours.
it.effect.prop(
  "RP7 a check that runs or was never seen is a wait, and a red one ends only a delivery that is queued by its own request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const extra = Check.CheckName.make("extra");
      for (const [name, state, red] of [
        ["running", "Pending", false],
        ["none", "None", false],
        ["passed", "Passed", false],
        ["red", "Failed", true],
        ["never seen", undefined, false],
      ] as const) {
        const become = (at: Site) =>
          state ? w.check(at.c1, state) : w.setRule({ ...rule, checks: [ci, extra] });
        // Before the queue.
        const early = yield* allowed(w);
        yield* become(early);
        w.meet({});
        const wait = state === "Passed" ? queued(early.c1) : checks(state ? ci : extra);
        for (const _again of [1, 2]) expect(yield* w.look(w.bindingOf(early)), name).toEqual(wait);
        yield* w.setRule(rule);
        // In the queue, by our own request, by a person's, and as `observe` sees it.
        const own = yield* allowed(w);
        const hand = yield* allowed(w);
        yield* w.enqueue(hand.change, hand.c1);
        const all = [
          [own, w.bindingOf(own), red],
          [hand, w.bindingOf(hand), false],
          [own, w.bindingOf(own, "observe"), false],
        ] as const;
        for (const [at, b] of all) expect(yield* w.look(b), name).toEqual(queued(at.c1));
        for (const at of [own, hand]) yield* become(at);
        // The one that only follows looks first, while the entry is still there.
        for (const [at, b, ends] of all.toReversed())
          expect(yield* w.look(b), name).toEqual(
            ends ? { _tag: "failed", why: "checks" } : queued(at.c1),
          );
        yield* w.setRule(rule);
      }
    }),
  depth,
);

// Plant: end an `observe` on a conflict.
it.effect.prop(
  "RP7 an `observe` of a change that conflicts outside the queue waits, however often it looks, and follows it once the conflict is gone",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      const b = w.bindingOf(at, "observe");
      yield* move(w, { [at.file]: "theirs\n" });
      w.meet({});
      for (const _again of [1, 2]) expect(yield* w.look(b)).toEqual(waiting({ _tag: "merge" }));
      yield* move(w, { [at.file]: undefined });
      expect(yield* w.look(b)).toEqual(waiting());
      yield* w.enqueue(at.change, at.c1);
      expect(yield* w.look(b)).toEqual(queued(at.c1));
      expect(w.sends()).toBe(0);
    }),
  depth,
);

// Plants: judge the first of several; wait for a change whose newest commit is c1; end a delivery that never followed the change.
it.effect.prop(
  "RP5 a `ready` or an `observe` that comes after the push is replaced when one open change held its commit, or ends as our own, and waits when two did",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const kind of ["ready", "observe"] as const) {
        const at = yield* allowed(w);
        w.meet({});
        const next = yield* pushOn(w, at);
        const second = yield* w.site(undefined, at.c1);
        const other = yield* pushOn(w, second);
        // The host records each push at its next read.
        for (const { change } of [at, second])
          yield* Effect.orDie(w.host.get(Read.Read.changeRequest(change)));
        expect(yield* w.look(w.bindingOf(at, kind))).toEqual(waiting({ _tag: "commit" }));
        // One of the two lands with its later commit.
        yield* w.check(other);
        yield* w.approve(second.change, other);
        yield* w.enqueue(second.change, other);
        expect(yield* w.merge).toBeDefined();
        expect(yield* w.look(w.bindingOf(at, kind))).toEqual(replaced(next));
        expect([w.sends(), w.outs()]).toEqual([0, 0]);
        // The same when our own job pushed. While that push has no answer, nobody can say whose it is.
        const mine = yield* allowed(w);
        const later = yield* w.commit([mine.c1], { own: "own\n" });
        const push = yield* w.publish(mine, later);
        yield* w.push(mine.source, later);
        // The host records it at its next read, and c1 is an older patch set by the first look.
        yield* Effect.orDie(w.host.get(Read.Read.changeRequest(mine.change)));
        w.meet({});
        const b = w.bindingOf(mine, kind);
        for (const _again of [1, 2]) expect(yield* w.look(b)).toEqual(waiting({ _tag: "commit" }));
        yield* push.answer({ patchSet: 2 });
        expect(yield* w.look(b)).toEqual({ _tag: "own", commit: later });
        expect([w.sends(), w.outs()]).toEqual([0, 0]);
      }
    }),
  depth,
);

// Plants: judge while our own request is open; take a push at its word, for its sender or for this very process.
it.effect.prop(
  "RP1 a push of our own job ends the delivery without a word once it is answered, and the entry of c1 comes out",
  { ...draws, moved: Arbitrary.schema(Schema.Boolean) },
  ({ moved, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      const b = w.bindingOf(at);
      w.meet({});
      expect(yield* w.look(b)).toEqual(queued(at.c1));
      const next = yield* w.commit([at.c1], { own: "own\n" });
      const push = yield* w.publish(at, next);
      yield* w.push(at.source, next);
      for (const _again of [1, 2]) {
        expect(yield* w.look(b)).toEqual(waiting({ _tag: "commit" }));
        expect(w.outs()).toBe(0);
      }
      yield* push.answer(moved ? "moved" : { patchSet: 2 });
      expect(yield* w.look(b)).toEqual({ _tag: "own", commit: next });
      expect(yield* w.requestOf(at.change)).toBeUndefined();
      expect(w.outs()).toBe(1);

      // A push that names a job is that job's only when its sender sits inside, and ours only when this process does too.
      for (const isUs of [true, false]) {
        const other = yield* allowed(w);
        const c = w.bindingOf(other, "ready", {
          within: (_view, _job, process) => Result.succeed((process === other.job.id) === isUs),
        });
        w.meet({});
        expect(yield* w.look(c)).toEqual(queued(other.c1));
        const taken = yield* pushOn(w, other);
        yield* w.publish(other, taken, { patchSet: 2 });
        expect(yield* w.look(c)).toEqual(replaced(taken));
      }
    }),
  depth,
);

const follows = ["observe", "ready behind another", "ready beaten"] as const;
/** Every way a look of c1 can come out while a merge turn of somebody else's entry runs beside it, by what the host shows. */
const classes = [
  "told at once, landed",
  "told at once, the entry waits",
  "told at once, the second look stopped the turn",
  "waited, then landed: merged before the look",
  "waited, then landed: moved after the look",
  "waited, then landed: the late move of a dead turn",
  "waited, then replaced: the turn died and main moved on",
  "waited, then replaced: the second look put the entry back",
] as const;

// Plants: drop the `begun` read; read it before the newest commit; ask it for `saw` entries only; wait while an entry is `Queued`; drop the
// turn's second look; save `left` first and ask after.
it.effect.prop(
  "RP9 no delivery tells an end other than `landed` while a merge of c1 that has begun can still land, whoever queued it, and none waits for an entry that merely waits",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const who of follows) {
        const seen = new Set<(typeof classes)[number]>();
        for (const place of turnPlaces) {
          // Its own world, since a look costs more with every change there is.
          const w = yield* world(draw);
          for (const how of ["ends", "dies", "dies late"] as const) {
            // Where in the look the turn goes on.
            for (const when of [0, 1, 2, 3]) {
              const name = `${who}, the turn stands after ${place}, goes on at ${when} and ${how}`;
              const at = yield* allowed(w);
              const b = w.bindingOf(at, who === "observe" ? "observe" : "ready");
              const theirs = "theirs" + at.n;
              const enqueue = Effect.asVoid(w.enqueue(at.change, at.c1, theirs));
              w.meet(
                who === "ready beaten"
                  ? { before: (call) => (call === "send" ? enqueue : Effect.void) }
                  : {},
              );
              if (who !== "ready beaten") yield* enqueue;
              expect(yield* w.look(b), name).toEqual(queued(at.c1));

              const merging = yield* w.turn(at, theirs, place, how);
              const next = yield* pushOn(w, at);
              const wasThere = yield* isMerged(w, at.c1);
              let isGone = false;
              const go = Effect.suspend(() => {
                if (isGone) return Effect.void;
                isGone = true;
                return merging.go;
              });
              // Before the newest commit is read; between that and `leaving`; between `leaving` and `begun`; after `begun`.
              const moment = ["before change", "before sets", "before begun", "after begun"][when];
              const plan =
                (side: string): Plan["before"] =>
                (call) =>
                  moment === `${side} ${call}` ? go : Effect.void;
              w.meet({ before: plan("before")!, after: plan("after")! });
              const first = yield* w.look(b);
              const sends = [w.sends()];
              yield* go;
              const isOver = (look: typeof first) =>
                look._tag !== "queued" && look._tag !== "waiting";
              const told = isOver(first) ? [first] : [];
              const lookAgain = Effect.gen(function* () {
                w.meet({});
                const shown = yield* w.look(b);
                sends.push(w.sends());
                if (isOver(shown)) told.push(shown);
                else expect(shown, name).toEqual(leaving(at.c1));
              });
              if (!isOver(first)) expect(first, name).toEqual(leaving(at.c1));

              // A late move lands, or finds that `main` has moved on.
              if (how === "dies late") yield* merging.late;
              const landedLate = merging.isDead() && !wasThere && (yield* isMerged(w, at.c1));
              const state = w.stateOf(theirs);
              // Nobody waits for an entry that merely waits, and `main` need not move for that.
              yield* lookAgain;
              if (state === "Queued") expect(told.length, `${name}: it waits`).toBeGreaterThan(0);
              yield* move(w, { ["on-" + at.n]: "on\n" });
              yield* merging.late;
              yield* w.merge;
              for (const _again of [1, 2]) yield* lookAgain;

              const won = yield* isMerged(w, at.c1);
              expect(told.length, `${name}: it ends`).toBeGreaterThan(1);
              for (const each of told) expect(each, name).toEqual(told[0]);
              expect(told[0]?._tag, name).toBe(won ? "landed" : "replaced");
              if (!won) expect(told[0], name).toEqual(replaced(next));
              const rows = yield* rowsOf(w, b);
              expect(rows.filter((type) => type === "landed" || type === "left")).toHaveLength(1);
              expect(
                sends.every((sent) => sent === 0),
                name,
              ).toBe(true);
              seen.add(
                isOver(first)
                  ? won
                    ? classes[0]
                    : merging.began()
                      ? classes[2]
                      : classes[1]
                  : won
                    ? wasThere
                      ? classes[3]
                      : landedLate
                        ? classes[5]
                        : classes[4]
                    : state === "Queued"
                      ? classes[7]
                      : classes[6],
              );
              if (w.stateOf(theirs) !== "Merged")
                yield* w.takeOut(at.change, at.c1, theirs, stranger);
            }
          }
        }
        expect([...seen].toSorted(), who).toEqual([...classes].toSorted());
      }
    }),
  // One run is all 180 cases: the draw only names things.
  { arbitrary: { ...depth.arbitrary, runs: 1 } },
);

// Plant: read `begun` before the newest commit.
it.effect.prop(
  "RP9 scenario: a push that comes just after a merge turn looked again, between any two reads of a delivery's look, is never told as `replaced` while that turn's move is still to land",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      for (const who of ["observe", "ready"] as const) {
        let reachedCuts = 0;
        let saw = 0;
        for (let cut = 0; reachedCuts === cut; cut += 1) {
          const w = yield* world(draw);
          const name = `${who}, before read ${cut}`;
          const at = yield* allowed(w);
          const b = w.bindingOf(at, who);
          const theirs = "theirs" + at.n;
          yield* w.enqueue(at.change, at.c1, theirs);
          w.meet({});
          expect(yield* w.look(b), name).toEqual(queued(at.c1));
          let go: Effect.Effect<unknown> = Effect.void;
          let reads = 0;
          w.meet({
            before: () =>
              reads++ !== cut
                ? Effect.void
                : Effect.gen(function* () {
                    reachedCuts += 1;
                    const merging = yield* w.turn(at, theirs, "second look", "ends");
                    go = merging.go;
                    yield* pushOn(w, at);
                  }).pipe(Effect.provideService(Scope.Scope, scope), Effect.orDie),
          });
          const first = yield* w.look(b);
          if (reachedCuts === cut) break;
          // One that read the change before the push does not know of it yet.
          expect([queued(at.c1), leaving(at.c1)], name).toContainEqual(first);
          if (first._tag === "queued") saw += first.missing.length;
          yield* go;
          w.meet({});
          expect(yield* w.look(b), name).toEqual(landed(yield* headOf(w)));
        }
        expect(reachedCuts, `${who}: the reads of a look`).toBeGreaterThan(2);
        expect(saw, `${who}: looks that saw the push`).toBeGreaterThan(0);
      }
    }),
  { arbitrary: { ...depth.arbitrary, runs: 1 } },
);
