// What a person is told of a change once the job that waited for it is over, held against what the code host itself has in its queue.
import { expect, it } from "@effect/vitest";
import { Errors } from "@kalfa/codehost";
import { EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Logger, Option, Schema } from "effect";

import { actions } from "./Confirmation.test-support.ts";
import { depth, draws, queued, robot, stranger, world } from "./Deliveries.test-support.ts";
import { Deliveries, known } from "./Deliveries.ts";
import {
  allowed,
  asked,
  type Binding,
  isMerged,
  isOut,
  its,
  mayMerge,
  mergedAs,
  over,
  pushOn,
  questionOf,
  round,
  rowsOf,
  type Site,
  type World,
} from "./DeliveryEnds.test-support.ts";
import { type Action, delivery, desk } from "./DeliveryRows.test-support.ts";
import { id, read } from "./Send.test-support.ts";

/** The change's first commit is patch set 1. Each push after it is the next one. */
const replaced = (commit: string) => ({
  _tag: "replaced",
  commit,
  change: expect.any(Number),
  patchSet: 2,
});
/** Another delivery of the same job for the same commit. */
const again = (w: World, at: Site, kind: "ready" | "observe" = "ready") =>
  w.bindingOf(at, kind, { request: EntryId.make("again" + at.n) });
/** Another job, for the same change. */
const another = (w: World, at: Site) =>
  Effect.map(w.start(Process.Name.make(`other${at.n}-${id()}`), w.entry), (job) => ({
    ...at,
    job,
  }));
const look = (w: World, b: Binding) =>
  Effect.suspend(() => {
    w.meet({});
    return w.look(b);
  });
const settled = (w: World) =>
  Effect.suspend(() => {
    w.meet({});
    return round(w);
  });

/** What can happen to a change while its job goes on, and after it. `ready`, `lost` and `late` are looks of the first delivery. */
const live = [
  "ready",
  "lost",
  "late",
  "observe",
  "again",
  "other",
  "other ends",
  "push",
  "return",
  "hand",
  "out",
  "arrive",
  "merge",
] as const;
const beside = ["push", "hand", "out", "arrive", "merge"] as const;
const after = ["round", "push", "return", "hand", "out", "arrive", "merge"] as const;
/** What happens beside a round. Somebody who queues the change just as the round saves its end is too late to be told of. */
const besideRound = ["push", "out", "arrive", "merge", "nothing"] as const;
const one = <const T extends readonly string[]>(all: T) => Arbitrary.schema(Schema.Literals(all));
/** What may come between the end and the host's answer to a request that was on its way. */
const nextOf = {
  "": [],
  hand: ["hand"],
  "hand, merge": ["hand", "merge"],
  "arrive, merge": ["arrive", "merge"],
  "arrive, out, hand": ["arrive", "out", "hand"],
} as const;
const isRefusal = Schema.is(
  Schema.Struct({ said: Schema.Literals(["ChangeRequestEnded", "EntryWithdrawn"]) }),
);
const nth = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 16 })));
/** One thing, and up to two more that happen beside it, each before a call that it makes. */
const step = Arbitrary.all([one(live), one([...beside, "nothing"]), nth]);
type Step = readonly [(typeof live)[number], (typeof beside)[number] | "nothing", number];
/**
 * What the end of the job falls into: a look of it that goes on over the end, or nothing. Then what happens just before that, and what happens
 * right after it, before the call that it fell into goes on. The call is one by its place, or the one that sends the request to the host.
 */
type During = readonly [
  "ready" | "observe" | "again" | "nothing",
  number | "send",
  ("hand" | "nothing")?,
  (readonly (typeof beside)[number][])?,
];
type History = readonly [
  readonly Step[],
  Action,
  During,
  readonly (readonly [(typeof after)[number], (typeof besideRound)[number], number])[],
];
const history = Arbitrary.all([
  Arbitrary.array(step, { minLength: 1, maxLength: 7 }),
  one(actions),
  Arbitrary.map(
    Arbitrary.all([
      one(["ready", "observe", "again", "nothing", "nothing"]),
      Arbitrary.all([one(["", "send"]), nth]),
      one(["nothing", "hand"]),
      one(["", "hand", "hand, merge", "arrive, merge", "arrive, out, hand"]),
    ]),
    ([which, [send, at], first, next]): During => [which, send || at, first, nextOf[next]],
  ),
  Arbitrary.array(Arbitrary.all([one(after), one(besideRound), nth]), {
    minLength: 0,
    maxLength: 6,
  }),
]);
const plain = <T extends string>(...all: readonly T[]) =>
  all.map((what) => [what, "nothing", 0] as const);
/** The ways through that a draw may miss. */
const paths: readonly History[] = actions.flatMap((action): readonly History[] => [
  // It followed an entry, lost its change to a push, and asked again once the push was undone.
  ...(["hand", "other"] as const).flatMap((maker) =>
    (["ready", "observe"] as const).map((kind): History => [
      plain(maker, kind, "other ends", "push", kind, "return", "again"),
      action,
      ["nothing", 0],
      plain("round", "merge"),
    ]),
  ),
  // Somebody's entry gets in before its request, and its job ends before it reads the reply.
  ...Array.from({ length: 8 }, (_, n): History => [
    [],
    action,
    ["ready", 9 + n, "hand"],
    plain("round", "merge"),
  ]),
  // One process follows the commit and then asks for it, as `finish_change` does: its entry is there, or somebody took it out, before either
  // of them looked again or after both did. Then somebody queues it by hand.
  ...[
    plain("observe", "ready", "observe"),
    plain("observe", "ready", "observe", "out"),
    plain("observe", "ready", "observe", "out", "ready", "observe"),
    plain("observe", "ready", "observe", "out", "ready", "observe", "hand", "observe"),
  ].flatMap((first): readonly History[] =>
    [["nothing", 0] as const, ...[1, 3, 5].map((at) => ["observe", at] as const)].map(
      (during): History => [first, action, during, plain("round", "merge")],
    ),
  ),
  // Its end is on record and its request never came, and a look of it is slower than the job.
  ...[1, 2, 3, 4, 5, 6, 7].map((at): History => [
    plain("late", "push", "lost", "return", "hand"),
    action,
    ["ready", at],
    plain("round", "round", "merge"),
  ]),
  // Its request is on its way as the job ends, and the host refuses it: somebody's entry merged first, or waits.
  [[], action, ["ready", "send", "nothing", nextOf["hand, merge"]], plain("round")],
  [
    plain("late"),
    action,
    ["ready", "send", "nothing", nextOf["arrive, out, hand"]],
    plain("round"),
  ],
]);

/**
 * Plays one history on the real local host, and holds the line against the host after every round, and after each row that is saved once the job
 * is over. Answers what it saw.
 */
const play = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  [before, action, [during, point, hand, next = []], then]: History,
) {
  const w = yield* world(draw);
  const at = yield* allowed(w);
  const other = yield* another(w, at);
  const bindings = {
    ready: w.bindingOf(at),
    observe: w.bindingOf(at, "observe"),
    again: again(w, at),
    other: w.bindingOf(other, "ready", { request: EntryId.make("other" + at.n) }),
  };
  const owns: string[] = [];
  for (const b of [bindings.ready, bindings.again]) owns.push((yield* known(b, at.c1)).own);
  const name = JSON.stringify([before, action, [during, point, hand, next], then]);
  let isOtherOver = false;
  /** Its request that was sent and never answered. The host keeps nothing of one that it refused, so nobody can tell that one from one still on its way. */
  let onWay: string | undefined;
  /** What a person or the host does. One that cannot be done now changes nothing. */
  const happen = (what: (typeof after)[number] | (typeof live)[number] | "nothing") =>
    Effect.gen(function* () {
      if (what === "push") {
        if ((yield* w.headOf(at.source)) === at.c1) yield* pushOn(w, at);
      } else if (what === "return") yield* w.push(at.source, at.c1);
      else if (what === "hand") yield* Effect.exit(w.enqueue(at.change, at.c1));
      else if (what === "out") {
        const entry = yield* w.requestOf(at.change);
        if (entry) yield* w.takeOut(at.change, at.c1, entry, stranger);
      } else if (what === "merge") yield* w.merge;
      else if (what === "arrive") yield* w.arrive;
      else if (what === "other ends" && !isOtherOver) {
        isOtherOver = true;
        yield* other.job.stop;
      }
    }).pipe(Effect.scoped, Effect.orDie);
  /** Holds the words against the host as soon as a row is saved. There is nothing to hold until the job is over. */
  let afterRow: Effect.Effect<void> = Effect.void;
  /** Its last look says that the commit is in the queue. */
  const waits = new Map<string, boolean>();
  const looks = Effect.fnUntraced(function* (
    what: "ready" | "lost" | "late" | "observe" | "again" | "other",
    step: Effect.Effect<unknown>,
    nth: number | "send",
    first: Effect.Effect<unknown> = Effect.void,
  ) {
    const which = what === "lost" || what === "late" ? "ready" : what;
    if (which === "other" && isOtherOver) return;
    let calls = 0;
    w.meet({
      ...(what === "lost" ? { lose: "landed", loseOut: "never" } : {}),
      ...(what === "late" && !onWay ? { lose: "never" } : {}),
      before: (call) => {
        const at = calls++;
        if (nth === "send")
          return call === nth ? Effect.asVoid(Effect.andThen(first, step)) : Effect.void;
        return Effect.asVoid(at === nth ? step : at === nth - 1 ? first : Effect.void);
      },
      after: () => afterRow,
    });
    const exit = yield* Effect.result(w.look(bindings[which]));
    if (what === "late" && !onWay && w.sends() > 0) onWay = owns[0];
    if (which !== "other")
      waits.set(
        which,
        exit._tag === "Success" && exit.success._tag === "queued" && !exit.success.missing.length,
      );
  });

  for (const [what, extra, nth] of before)
    if (what === "ready" || what === "lost" || what === "late" || what === "observe")
      yield* looks(what, happen(extra), nth);
    else if (what === "again" || what === "other") yield* looks(what, happen(extra), nth);
    else yield* happen(what);

  const canMerge = () =>
    w.waits(at.change, at.c1) || (onWay !== undefined && w.stateOf(onWay) === undefined);
  let last = "";
  const seen = new Set<string>();
  /** A computer can die after any row, so what is told then is told until the next round: no end while the change can merge, or merged unsaid. */
  const rowSaved = (line: Effect.Effect<string>) => {
    let count = 0;
    let isOver = false;
    return Effect.gen(function* () {
      const rows = yield* w.rows;
      if (rows.length === count) return;
      count = rows.length;
      if (isRefusal(rows.at(-1)?.body)) seen.add("refused after the end");
      const text = yield* line;
      // As in `hold`: once it is over, it stays so.
      isOver ||= last !== "" && !last.includes(mayMerge);
      if (text === "" || text.includes(mayMerge) || isOver) return;
      const label = `${name} after ${rows.at(-1)?.type}: ${text}`;
      const isTold = text.includes("merged");
      if (!isTold) expect(canMerge(), label).toBe(false);
      expect(yield* isMerged(w, at.c1), label).toBe(isTold);
      isOver = true;
    });
  };
  let says: Effect.Effect<string> | undefined;
  const end = Effect.gen(function* () {
    if (says) return;
    if (during === "nothing") {
      // What a live job was just shown, a person is asked about.
      const question = yield* questionOf(w, at, action);
      if ([...waits.values()].includes(true) && w.waits(at.change, at.c1))
        expect(question, name).toContain(mayMerge);
    }
    says = yield* over(w, at, action);
    afterRow = rowSaved(says);
    for (const what of next) yield* happen(what);
  }).pipe(Effect.orDie);
  if (during !== "nothing") yield* looks(during, end, point, happen(hand ?? "nothing"));
  yield* end;
  const line = says!;

  const wasSaid = (yield* line) !== "";
  /** Holds the words against the host. */
  const hold = Effect.fnUntraced(function* (where: string, isRound: boolean) {
    const label = `${name} at ${where}`;
    const wasOver = last !== "" && !last.includes(mayMerge);
    last = yield* line;
    const isTold = last.includes(mayMerge);
    expect(last !== "", label).toBe(wasSaid);
    if (!wasSaid) return void seen.add("nothing to tell");
    // Once it is over, it stays so: whoever queues the change after that made an entry that the job never knew of.
    if (wasOver) return expect(isTold, label).toBe(false);
    const says = `${label}: ${last}`;
    if (last.includes("merged")) expect(yield* isMerged(w, at.c1), says).toBe(true);
    else if (!isTold) {
      expect(canMerge(), says).toBe(false);
      expect(yield* isMerged(w, at.c1), says).toBe(false);
    } else if (isRound) expect(canMerge(), says).toBe(true);
    seen.add(isTold ? "may merge" : last.includes("merged") ? "merged" : "over");
  });
  yield* hold("the end", false);
  for (const [n, [what, extra, nth]] of then.entries()) {
    if (what !== "round") {
      yield* happen(what);
      continue;
    }
    let calls = 0;
    w.meet({
      before: () => (calls++ === nth ? happen(extra) : Effect.void),
      after: () => afterRow,
    });
    yield* round(w);
    yield* hold(`${n}, beside ${extra}`, false);
  }
  for (const where of ["quiet", "arrived", "merged"]) {
    if (where === "arrived") yield* happen("arrive");
    if (where === "merged") yield* happen("merge");
    // Of two requests of one job the first is only told as over once the second is out, and that takes one more round.
    for (const _again of [1, 2]) yield* settled(w);
    yield* hold(where, true);
  }
  return { seen };
}, Effect.scoped);

// Plants: say `over` of an entry that a delivery only followed; keep telling of the entry that was asked about when it turned out to be another;
// let a look that is slower than its job save the last row.
it.effect(
  "HL1 scenario: after every round of each written history the line says that a change may still merge exactly while the host holds an entry of it or a request may still make one, and after no saved row does it tell an end that the host does not hold",
  () =>
    Effect.gen(function* () {
      const all = new Set<string>();
      for (const each of paths) for (const what of (yield* play(plainly, each)).seen) all.add(what);
      expect([...all].sort()).toEqual([
        "may merge",
        "merged",
        "nothing to tell",
        "over",
        "refused after the end",
      ]);
    }),
  60_000,
);
/** Names and bytes for the written histories. They play once each: the drawn law varies the rest. */
const plainly = {
  id: 0,
  word: 0,
  order: false,
  left: "a",
  right: "b",
  parts: ["a", "b"],
  bytes: [0],
};
it.effect.prop(
  "HL1 the same over drawn histories: pushes and returns, entries of the job, of another job and of a person, lost and late replies, and a merge or the end at any call",
  { ...draws, drawn: history },
  ({ drawn, ...draw }) => Effect.asVoid(play(draw, drawn)),
  { arbitrary: { seed: 3846, runs: runsFor({ fast: 40, full: 160 }) }, timeout: 60_000 },
);

// Plant: take an end that says nothing of the entry for that entry's end.
it.effect.prop(
  "HL2 a job that followed an entry, lost its change to a push, and asked again once the push was undone still answers for that entry",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const kind of ["observe", "ready"] as const)
        for (const maker of ["by hand", "left by a killed job"] as const) {
          const name = `${kind}, ${maker}`;
          const at = yield* allowed(w);
          const other = yield* another(w, at);
          if (maker === "by hand") yield* w.enqueue(at.change, at.c1);
          else yield* look(w, w.bindingOf(other, "ready", { request: EntryId.make(id()) }));
          expect(yield* look(w, w.bindingOf(at, kind)), name).toEqual(queued(at.c1));
          const c2 = yield* pushOn(w, at);
          expect(yield* look(w, w.bindingOf(at, kind)), name).toEqual(replaced(c2));
          yield* w.push(at.source, at.c1);
          expect(yield* look(w, again(w, at)), name).toEqual(queued(at.c1));
          if (maker !== "by hand") yield* Effect.asVoid(over(w, other, "kill"));
          const isLeft = maker === "by hand";
          const says = yield* over(w, at, "stop");
          const waits = isLeft
            ? `Change ${its(at)} is queued. Stop leaves it there. ${mayMerge}`
            : `Taking change ${its(at)} out of the queue. ${mayMerge}`;
          expect(yield* says, name).toBe(waits);
          yield* settled(w);
          expect((yield* w.requestOf(at.change)) !== undefined, name).toBe(isLeft);
          expect(yield* says, name).toBe(isLeft ? waits : isOut(at));
          const merged = yield* w.merge;
          expect(merged !== undefined, name).toBe(isLeft);
          yield* settled(w);
          expect(yield* says, name).toBe(isLeft ? mergedAs(at, merged) : isOut(at));
        }
    }),
  { ...depth, timeout: 60_000 },
);

// Plants: tell only of the request that the question named; say of a late entry that the stop takes it out.
it.effect.prop(
  "HL3 when somebody's entry beat the request that a person was asked about, the line goes on with that entry until it is over",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions)
        for (const merges of [true, false]) {
          const name = `${action}, ${merges ? "merged" : "taken out"}`;
          const at = yield* allowed(w);
          const entry = "hand " + at.n;
          let says: Effect.Effect<string> | undefined;
          const end = Effect.map(over(w, at, action), (made) => {
            says = made;
          });
          w.meet({
            before: (call) =>
              call === "send"
                ? Effect.asVoid(w.enqueue(at.change, at.c1, entry))
                : call === "ledger" && w.sends() > 0 && !says
                  ? Effect.orDie(end)
                  : Effect.void,
          });
          yield* Effect.exit(w.look(w.bindingOf(at)));
          expect(w.sends(), name).toBe(1);
          const effect = action === "stop" ? "Stop" : "Kill";
          const waits = `Change ${its(at)} is queued. ${effect} leaves it there. ${mayMerge}`;
          for (const _again of [1, 2]) {
            expect(yield* says!, name).toBe(waits);
            yield* settled(w);
          }
          expect(yield* says!, name).toBe(waits);
          // Nobody asked for that one to go.
          expect(yield* w.requestOf(at.change), name).toBe(entry);
          const merged = merges ? yield* w.merge : undefined;
          if (!merges) yield* w.takeOut(at.change, at.c1, entry, stranger);
          yield* settled(w);
          // The stop had asked for the request it named to go, so this merge came first.
          const first = action === "stop" ? " first," : "";
          if (merges) expect(yield* says!, name).toBe(mergedAs(at, merged, first));
          else expect(yield* says!, name).not.toContain(mayMerge);
        }
    }),
  { ...depth, timeout: 60_000 },
);

// Plant: tell of an entry by the room of its first follower alone.
it.effect.prop(
  "HL4 an entry that two steps follow shows to a person who may read the room of one of them, whichever came first, and once to one who reads both",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      const second = yield* f.by(f.host);
      for (const rooms of [
        [f.room, "public"],
        ["public", f.room],
      ]) {
        const { to } = yield* f.job();
        for (const [n, room] of rooms.entries()) {
          const made = yield* f.fake(f.nameOf(`step-${n}-${id()}`), room, to);
          const [starting] = yield* read(f.ledger, "processes/" + made.to.name);
          yield* f.runner.append("os/children", EntryId.make(made.to.id), {
            type: "child",
            body: {
              name: made.to.name,
              id: made.to.id,
              parent: to.id,
              position: starting!.position,
            },
          });
          const d = delivery(f, made.to);
          yield* d.found;
          yield* d.saw(1, "hand");
        }
        const says = "Change 14 (c6c6c6c) is queued.";
        const { details } = yield* f.ask(to);
        expect(details.filter((text) => text === says)).toHaveLength(1);
        const { reply } = yield* f.yes(to);
        const line = `${says} Stop leaves it there. ${mayMerge}`;
        expect(reply).toMatchObject({ _tag: "ending", risks: [line] });
        const all = yield* f.ledger.transaction((tx) =>
          second.driver.consequences(tx).risks(to.id),
        );
        expect(all).toEqual([line]);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: let the look of the job itself save the last row after its job is gone.
it.effect.prop(
  "HL5 a look that is slower than the stop never ends the delivery, so the line waits for an entry that somebody else made of the same commit",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const point of ["change", "entry", "withdrawn", "begun"] as const)
        for (const merges of [true, false]) {
          const name = `${point}, ${merges ? "merged" : "taken out"}`;
          const { at, b } = yield* asked(w, "it arrives late");
          yield* pushOn(w, at);
          w.meet({ loseOut: "never" });
          yield* w.look(b);
          expect((yield* rowsOf(w, b)).at(-1), name).toBe("leaving");
          yield* w.push(at.source, at.c1);
          const entry = "hand " + at.n;
          yield* w.enqueue(at.change, at.c1, entry);
          let says: Effect.Effect<string> | undefined;
          w.meet({
            before: (call) =>
              call === point && !says
                ? Effect.orDie(
                    Effect.map(over(w, at, "stop"), (made) => {
                      says = made;
                    }),
                  )
                : Effect.void,
          });
          yield* Effect.exit(w.look(b));
          expect(says, name).toBeDefined();
          const waits = `Taking change ${its(at)} out of the queue. ${mayMerge}`;
          for (const _again of [1, 2]) {
            expect(yield* says!, name).toBe(waits);
            yield* settled(w);
          }
          expect(yield* w.requestOf(at.change), name).toBe(entry);
          const merged = merges ? yield* w.merge : undefined;
          if (!merges) yield* w.takeOut(at.change, at.c1, entry, stranger);
          yield* settled(w);
          expect(yield* says!, name).toBe(merges ? mergedAs(at, merged, " first,") : isOut(at));
          expect(yield* isMerged(w, at.c1), name).toBe(merges);
        }
    }),
  { ...depth, timeout: 60_000 },
);

/** A row that this version cannot read. `named`: it still says which delivery it is of. */
const unreadable = (w: World, b: Binding, type: "asked" | "answered", named = true) =>
  w.runner.append("os/deliveries", EntryId.make("odd-" + id()), {
    type,
    body: {
      _tag: type,
      ...(named
        ? {
            project: w.project,
            repository: w.repository,
            name: b.name,
            id: b.id,
            request: b.request,
          }
        : {}),
      new: "field",
    },
  });
const logged = () => {
  const all: string[] = [];
  return {
    all,
    layer: Logger.layer([
      Logger.map(Logger.formatStructured, ({ message, level }) => {
        all.push(`${level} ${JSON.stringify(message)}`);
      }),
    ]),
  };
};

// Plants: decode the whole stream or fail; say nothing of the row that was left out.
it.effect.prop(
  "HL6 a delivery row that does not read holds up its own delivery alone: the rounds finish every other, and log it each time",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const named of [true, false]) {
        const w = yield* world(draw);
        const [a, bad, late] = [
          yield* asked(w, "answered"),
          yield* asked(w, "answered"),
          yield* asked(w, "answered"),
        ];
        const says = yield* over(w, a.at, "stop");
        const others = yield* over(w, bad.at, "stop");
        yield* Effect.asVoid(over(w, late.at, "stop"));
        yield* unreadable(w, bad.b, "answered", named);
        for (const _again of [1, 2]) {
          const log = logged();
          yield* settled(w).pipe(Effect.provide(log.layer));
          expect(log.all.join(), String(named)).toMatch(/warn/iu);
          expect(log.all.join()).not.toContain(w.project);
        }
        for (const { at, b } of [a, late]) {
          expect(yield* w.requestOf(at.change)).toBeUndefined();
          expect((yield* rowsOf(w, b)).at(-1)).toBe("left");
        }
        expect(yield* says).toBe(isOut(a.at));
        // Nobody can tell what is known of this one, so it is not touched and not said to be over.
        expect((yield* w.requestOf(bad.at.change)) !== undefined).toBe(named);
        if (named) expect(yield* others).toContain(mayMerge);
      }
    }),
  { ...depth, timeout: 60_000 },
);

// Plants: fail every question for one row; show no line where the maker of an entry is not known.
it.effect.prop(
  "HL7 a question about a stop or a kill fails only when a row that does not read could be about that job: its own delivery, or the maker of an entry it follows",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const type of ["asked", "answered"] as const) {
        const w = yield* world(draw);
        const [bad, free] = [yield* asked(w, "answered"), yield* asked(w, "answered")];
        const none = yield* allowed(w);
        const follower = yield* another(w, bad.at);
        yield* look(w, w.bindingOf(follower, "observe"));
        const byHand = yield* allowed(w);
        yield* w.enqueue(byHand.change, byHand.c1);
        yield* look(w, w.bindingOf(byHand, "observe"));
        const ended = yield* asked(w, "answered");
        const says = yield* over(w, ended.at, "kill");
        const line = yield* says;
        const alone = yield* allowed(w);
        yield* unreadable(w, w.bindingOf(alone), "answered");
        yield* unreadable(w, bad.b, type);
        for (const action of actions) {
          for (const at of [bad.at, alone]) expect(yield* questionOf(w, at, action)).toBe("failed");
          expect(yield* questionOf(w, follower, action)).toBe("failed");
          expect(yield* questionOf(w, free.at, action)).toContain(mayMerge);
          expect(yield* questionOf(w, none, action)).toBe("");
          // The row of a request may be the one that made this entry.
          if (type === "answered") expect(yield* questionOf(w, byHand, action)).toContain(mayMerge);
        }
        expect(yield* says).toBe(line);
        // Not even whose row it is can be read, so it could be about any job. What was ended before is told all the same.
        yield* unreadable(w, bad.b, type, false);
        for (const action of actions)
          for (const at of [bad.at, follower, free.at, none, byHand])
            expect(yield* questionOf(w, at, action)).toBe("failed");
        expect(yield* says).toBe(line);
      }
    }),
  { ...depth, timeout: 60_000 },
);

// Plant: tell our own withdrawal as somebody's.
it.effect.prop(
  "HL8 an entry that our own request took out is said to be out, and nobody is named for it, also when the job that asked for that was cut off",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions) {
        const maker = yield* allowed(w);
        const at = yield* another(w, maker);
        const watch = w.bindingOf(at, "observe");
        // It looked before anything was queued, so the round comes to its delivery first.
        yield* look(w, watch);
        const b = w.bindingOf(maker);
        yield* look(w, b);
        expect(yield* look(w, watch)).toEqual(queued(at.c1));
        const says = yield* over(w, at, action);
        yield* pushOn(w, maker);
        w.meet({
          after: (call) => (call === "take out" ? Effect.die("killed") : Effect.void),
        });
        yield* Effect.exit(w.look(b));
        expect(yield* w.requestOf(at.change), action).toBeUndefined();
        expect((yield* rowsOf(w, b)).at(-1), action).toBe("leaving");
        yield* settled(w);
        expect(yield* says, action).toBe(isOut(at));
      }
    }),
  depth,
);

// Plant: read an entry's place from the rows of its followers alone.
it.effect.prop(
  "HL9 what the job that made an entry saved of it is told to one that only followed it, before any round",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions) {
        const maker = yield* allowed(w);
        const b = w.bindingOf(maker);
        yield* look(w, b);
        const at = yield* another(w, maker);
        yield* look(w, w.bindingOf(at, "observe"));
        const says = yield* over(w, at, action);
        expect(yield* says).toContain(mayMerge);
        const c2 = yield* pushOn(w, maker);
        expect(yield* look(w, b)).toEqual(replaced(c2));
        expect(yield* says, action).toBe(isOut(at));
      }
    }),
  depth,
);

// Plant: let an entry on its way out speak before one that was seen after it.
it.effect.prop(
  "HL10 the job's own request that never came does not hide the entry of a person or of a live job: before the yes and after it the line says that this one stays",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions)
        for (const maker of ["by hand", "a live job"] as const)
          for (const isEnding of [false, true]) {
            const name = `${action}, ${maker}, ${isEnding ? "its end is saved" : "it goes on"}`;
            const { at, b } = yield* asked(w, "it arrives late");
            if (maker === "by hand") yield* w.enqueue(at.change, at.c1);
            else {
              const other = yield* another(w, at);
              yield* look(w, w.bindingOf(other, "ready", { request: EntryId.make(id()) }));
            }
            yield* look(w, b);
            expect((yield* rowsOf(w, b)).at(-1), name).toBe("saw");
            if (isEnding) {
              yield* pushOn(w, at);
              w.meet({ loseOut: "never" });
              yield* w.look(b);
              expect((yield* rowsOf(w, b)).at(-1), name).toBe("leaving");
            }
            const entry = yield* w.requestOf(at.change);
            const effect = action === "stop" ? "Stop" : "Kill";
            const waits = `Change ${its(at)} is queued. ${effect} leaves it there. ${mayMerge}`;
            expect(yield* questionOf(w, at, action), name).toBe(waits);
            const says = yield* over(w, at, action);
            for (const _again of [1, 2]) {
              expect(yield* says, name).toBe(waits);
              yield* settled(w);
            }
            expect(yield* says, name).toBe(waits);
            expect(yield* w.requestOf(at.change), name).toBe(entry);
          }
    }),
  { ...depth, timeout: 60_000 },
);

// Plants: let the one that was seen first speak; let a queued one always speak before one on its way out.
it.effect.prop(
  "HL11 of two entries of a commit the one that was seen last speaks: one that somebody took out since does not hide the job's own, before the yes or after it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const at = yield* allowed(w);
      yield* w.enqueue(at.change, at.c1, "hand");
      expect(yield* look(w, w.bindingOf(at, "observe"))).toEqual(queued(at.c1));
      yield* w.takeOut(at.change, at.c1, "hand", stranger);
      expect(yield* look(w, again(w, at))).toEqual(queued(at.c1));
      expect(yield* questionOf(w, at, "stop")).toBe(
        `Change ${its(at)} is queued. Stop tries to take it out. ${mayMerge}`,
      );
      const says = yield* over(w, at, "stop");
      expect(yield* says).toBe(`Taking change ${its(at)} out of the queue. ${mayMerge}`);
      for (const _again of [1, 2]) yield* settled(w);
      expect(yield* w.requestOf(at.change)).toBeUndefined();
      expect(yield* says).not.toContain(mayMerge);
    }),
  depth,
);

// Plants: say that it did not merge where no row speaks; the same only where every row reads.
it.effect.prop(
  "HL12 a refused request is no end: nobody says that its change did not merge until a last row says so, and a row that does not read changes nothing of that",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* desk(draw);
      for (const isRead of [true, false]) {
        const { to } = yield* f.job();
        const d = delivery(f, to);
        yield* d.found;
        yield* d.asked();
        const { ask } = yield* f.yes(to, "kill");
        if (!isRead)
          yield* f.runner.append("os/deliveries", EntryId.make("odd-" + id()), {
            type: "answered",
            body: { _tag: "answered", ...d.at, new: "field" },
          });
        yield* d.answered(1, "NotReady", true);
        expect(yield* f.after(ask)).toEqual([
          `Can't tell if change 14 (c6c6c6c) is queued. ${mayMerge}`,
        ]);
        yield* d.leaving({ _tag: "over" }, []);
        expect((yield* f.after(ask)).join()).toContain(mayMerge);
        yield* d.left;
        expect(yield* f.after(ask)).toEqual(["Change 14 (c6c6c6c) did not merge."]);
      }
    }).pipe(Effect.scoped),
  depth,
);

/** What later readers of the rows are told: how this one delivery has ended, or nothing. */
const endOf = (w: World, { project, name, id: process, request }: Binding) =>
  w.ledger
    .transaction((tx) => Deliveries.end(tx, { project, name, id: process, request }))
    .pipe(Effect.flatMap(Effect.fromResult), Effect.orDie);

// Plants: hand out an end that only the saved rows know; hide each end of a job that is over.
it.effect.prop(
  "HL13 later readers are told no end that only a stop or a kill made, and they are told one that the job had saved, a merge, and who took the entry out",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions)
        for (const how of ["nothing merged", "saved", "merged", "taken out"] as const) {
          // A stop takes the entry out itself.
          if (action === "stop" && how === "taken out") continue;
          const name = `${action}, ${how}`;
          const at = yield* allowed(w);
          const b = w.bindingOf(at);
          const isRefused = action === "kill" && how === "nothing merged";
          w.meet(isRefused ? { say: new Errors.NotReady({ missing: [{ _tag: "commit" }] }) } : {});
          yield* w.look(b);
          let end = Option.none<unknown>();
          if (how === "saved") {
            const c2 = yield* pushOn(w, at);
            w.meet({ loseOut: "never" });
            yield* w.look(b);
            end = Option.some(replaced(c2));
          }
          yield* Effect.asVoid(over(w, at, action));
          if (how === "merged") end = Option.some({ _tag: "landed", commit: yield* w.merge });
          else if (how === "taken out") {
            yield* w.takeOut(at.change, at.c1, (yield* w.requestOf(at.change))!, robot);
            end = Option.some({ _tag: "withdrawn", account: robot.name });
          }
          expect(yield* endOf(w, b), name).toEqual(Option.none());
          yield* settled(w);
          expect((yield* rowsOf(w, b)).at(-1), name).toBe(how === "merged" ? "landed" : "left");
          expect(yield* endOf(w, b), name).toEqual(end);
        }
    }),
  { ...depth, timeout: 60_000 },
);

// Plant: fail every question and every round for it.
it.effect.prop(
  "HL14 format: a `replaced` as it was saved before it named its patch set holds up its own delivery alone, and once that one is over nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const [old, done, free] = [
        yield* asked(w, "answered"),
        yield* asked(w, "answered"),
        yield* asked(w, "answered"),
      ];
      const save = Effect.fnUntraced(function* (b: Binding, type: "leaving" | "left") {
        const { project, repository, name, id: process, request } = b;
        const { own } = yield* known(b, old.at.c1);
        const end = { end: { _tag: "replaced", commit: old.at.c1 }, out: [own] };
        yield* w.runner.append("os/deliveries", EntryId.make("old-" + id()), {
          type,
          body: {
            _tag: type,
            project,
            repository,
            name,
            id: process,
            request,
            ...(type === "leaving" ? end : {}),
          },
        });
      });
      yield* save(old.b, "leaving");
      yield* save(done.b, "leaving");
      yield* save(done.b, "left");
      for (const action of actions) {
        expect(yield* questionOf(w, old.at, action)).toBe("failed");
        expect(yield* questionOf(w, done.at, action)).toBe("");
        expect(yield* questionOf(w, free.at, action)).toContain(mayMerge);
      }
      const says = yield* over(w, free.at, "stop");
      yield* settled(w);
      expect(yield* says).toBe(isOut(free.at));
      expect(yield* w.requestOf(old.at.change)).toBeDefined();
    }),
  { ...depth, timeout: 60_000 },
);

// Plant: end the `observe` of an ended job only once its own process's request says how.
it.effect.prop(
  "HL15 of an `observe` and a `ready` of one process over one entry: one line that tells of the entry while it waits and what became of it, and none of one that was out before",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions)
        for (const when of ["waits", "out, and nobody looked", "out, and both looked"] as const) {
          const name = `${action}, ${when}`;
          const at = yield* allowed(w);
          const [watch, b] = [w.bindingOf(at, "observe"), w.bindingOf(at)];
          for (const each of [watch, b, watch]) yield* look(w, each);
          if (when !== "waits")
            yield* w.takeOut(at.change, at.c1, (yield* w.requestOf(at.change))!, stranger);
          if (when === "out, and both looked") {
            expect(yield* look(w, b), name).toMatchObject({ _tag: "withdrawn" });
            // It goes on, since the `ready` tells that end.
            expect(yield* look(w, watch), name).toMatchObject({ _tag: "waiting" });
          }
          const isKnown = when === "out, and both looked";
          const effect = action === "stop" ? "Stop tries to take it out." : "Kill leaves it there.";
          const waits = `Change ${its(at)} is queued. ${effect} ${mayMerge}`;
          expect(yield* questionOf(w, at, action), name).toBe(isKnown ? "" : waits);
          const says = yield* over(w, at, action);
          if (isKnown) expect(yield* says, name).toBe("");
          else {
            const taking = `Taking change ${its(at)} out of the queue. ${mayMerge}`;
            expect(yield* says, name).toBe(action === "stop" ? taking : waits);
          }
          // The `observe` comes first, and it waits until the entry of the `ready` is out.
          for (const _again of [1, 2]) yield* settled(w);
          const merged = yield* w.merge;
          expect(merged !== undefined, name).toBe(action === "kill" && when === "waits");
          yield* settled(w);
          for (const each of [watch, b])
            expect((yield* rowsOf(w, each)).at(-1), name).toBe(merged ? "landed" : "left");
          const last = merged
            ? mergedAs(at, merged)
            : when === "waits"
              ? isOut(at)
              : `stranger took change ${its(at)} out of the queue.`;
          expect(yield* says, name).toBe(isKnown ? "" : last);
        }
    }),
  { ...depth, timeout: 60_000 },
);

// Plant: count an entry from its first sighting.
it.effect.prop(
  "HL16 an entry counts from its last sighting: a lost request of one delivery does not hide the entry that another one saw first and that both follow",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions) {
        const at = yield* allowed(w);
        const [watch, b] = [w.bindingOf(at, "observe"), w.bindingOf(at)];
        yield* look(w, watch);
        let isIn = false;
        w.meet({
          lose: "never",
          before: (call) => {
            if (call !== "writer" || isIn) return Effect.void;
            isIn = true;
            return w
              .enqueue(at.change, at.c1)
              .pipe(Effect.andThen(w.look(watch)), Effect.asVoid, Effect.orDie);
          },
        });
        yield* w.look(b);
        expect(isIn && w.sends()).toBe(1);
        expect((yield* rowsOf(w, b)).slice(-2)).toEqual(["asked", "saw"]);
        const effect = action === "stop" ? "Stop" : "Kill";
        const waits = `Change ${its(at)} is queued. ${effect} leaves it there. ${mayMerge}`;
        expect(yield* questionOf(w, at, action), action).toBe(waits);
        // More looks of both learn nothing, so the yes still answers that question.
        for (const each of [watch, b, watch, b]) yield* look(w, each);
        const says = yield* over(w, at, action);
        for (const _again of [1, 2]) {
          expect(yield* says, action).toBe(waits);
          yield* settled(w);
        }
        expect(yield* says, action).toBe(waits);
      }
    }),
  { ...depth, timeout: 60_000 },
);

const orders = [
  "it merged",
  "an entry waits and merges",
  "an entry waits and is taken out",
] as const;
// Plants: let a refused request read as the end; let it read so once the entry that it made is out.
it.effect.prop(
  "HL17 a request that the host refuses after the stop or the kill ends nothing: the line waits for a reading of the host, also when the project dies as it saved the refusal",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      for (const action of actions)
        for (const order of orders) {
          const name = `${action}, ${order}`;
          const isFirst = order === "it merged";
          const { at, b } = isFirst
            ? yield* Effect.map(allowed(w), (at) => ({ at, b: w.bindingOf(at) }))
            : yield* asked(w, "it arrives late");
          const entry = "hand " + at.n;
          let says: Effect.Effect<string> | undefined;
          let merged: Effect.Success<typeof w.merge>;
          const beside = Effect.gen(function* () {
            says = yield* over(w, at, action);
            if (!isFirst) {
              yield* w.arrive;
              yield* w.takeOut(at.change, at.c1, (yield* w.requestOf(at.change))!, stranger);
            }
            yield* w.enqueue(at.change, at.c1, entry);
            if (isFirst) merged = yield* w.merge;
          }).pipe(Effect.scoped, Effect.orDie);
          w.meet({
            before: (call) => (call === "send" ? beside : Effect.void),
            after: (call) =>
              call === "ledger" && says
                ? Effect.flatMap(rowsOf(w, b), (rows) =>
                    rows.at(-1) === "answered" ? Effect.die("killed") : Effect.void,
                  )
                : Effect.void,
          });
          yield* Effect.exit(w.look(b));
          expect((yield* rowsOf(w, b)).at(-1), name).toBe("answered");
          expect((yield* w.rows).at(-1)?.body, name).toMatchObject({
            said: isFirst ? "ChangeRequestEnded" : "EntryWithdrawn",
          });
          const waits = `Can't tell if change ${its(at)} is queued. ${mayMerge}`;
          expect(yield* says!, name).toBe(waits);
          if (!isFirst) {
            for (const _again of [1, 2]) {
              yield* settled(w);
              expect(yield* says!, name).toBe(waits);
            }
            // Nobody asked for that one to go.
            expect(yield* w.requestOf(at.change), name).toBe(entry);
            if (order === "an entry waits and merges") merged = yield* w.merge;
            else yield* w.takeOut(at.change, at.c1, entry, stranger);
          }
          for (const _again of [1, 2]) {
            yield* settled(w);
            const line = yield* says!;
            if (order === "an entry waits and is taken out")
              expect(line, name).not.toContain(mayMerge);
            else expect(line, name).toBe(mergedAs(at, merged, action === "stop" ? " first," : ""));
          }
          expect(yield* isMerged(w, at.c1), name).toBe(merged !== undefined);
        }
    }),
  { ...depth, timeout: 60_000 },
);
