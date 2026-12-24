import { expect, it } from "@effect/vitest";
import { Arbitrary, Deferred, Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  answerTo,
  aloneAfter,
  delivered,
  ending,
  type Ends,
  minutes,
  owed,
  type Point,
  round,
  type To,
  type World,
  world,
} from "./BorrowedLines.test-support.ts";
import { comes } from "./ScriptOrder.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const times = { ...depth, timeout: 240_000 };
const some = (max: number) =>
  Arbitrary.schema(
    Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 }))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(max),
    ),
  );
/** Each line delivered what its source said after the start line, once and in order. */
const whole = Effect.fnUntraced(function* (f: World, ends: Ends, since: number) {
  const expected = yield* owed(f, ends, since);
  expect(yield* delivered(f, ends.job, ends)).toEqual(expected);
  return expected;
});
const board = (f: World) => f.serve("board", "provider");
const start = "sync_tickets with { provider: @board } as tracker";

// B1. Plants: read the script's own steps only; or send to its own steps only.
it.effect.prop(
  "B1 property: the four decided lines each deliver every word once, in the order the project saved them, and nothing else",
  { ...draws, updates: some(6), direct: some(3) },
  ({ updates, direct, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ends = yield* f.tracker(yield* board(f));
      const since = yield* f.typed;
      for (const [i, update] of updates.entries()) {
        yield* f.tell(ends.updates, "look", 10 * i + update);
        if (i % 2) yield* round;
      }
      // The provider speaks on its own too, for two people at once.
      yield* Effect.all(
        direct.map((n, i) => f.tell(ends.provider, "synced", 100 + n, i % 2 ? f.owner : f.guest)),
        { concurrency: "unbounded" },
      );
      yield* f.still;
      const expected = yield* whole(f, ends, since);
      expect(expected.provider).toHaveLength(updates.length);
      expect(Object.values(expected).flat()).toHaveLength(2 * updates.length + direct.length);
    }).pipe(Effect.scoped),
  times,
);

// B1. Plant: take the script's room from its first step.
it.effect.prop(
  "B1 property: a script with no step of its own delivers every word between the two processes it was given",
  { ...draws, updates: some(4) },
  ({ updates, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { bare: "use @x\nuse @y\n@x: synced -> @y.synced" });
      const [one, two] = [yield* f.serve("one", "provider"), yield* f.serve("two", "provider")];
      const job = yield* f.start("bare with { x: @one, y: @two } as bare", { one, two });
      yield* f.still;
      for (const [i, update] of updates.entries()) {
        yield* f.tell(one.to, "synced", 10 * i + update);
        if (i % 2) yield* f.revive;
      }
      yield* f.still;
      const all = updates.map((update, i) => ["synced", 10 * i + update]);
      expect(yield* f.inbox(two.to, job)).toEqual(all);
      yield* f.stop(one.to.name);
      yield* f.ended(job);
      expect(yield* f.reasons(job)).toContain("BindingLost");
    }).pipe(Effect.scoped),
  times,
);

// B2. Plants: listen from the head of the ledger at the first turn on; or from the very beginning.
it.effect.prop(
  "B2 property: a script hears what the provider said after the person's line, however long the room and the script took to start, and nothing older",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const provider = yield* board(f);
      // The room's program is there from its first job on.
      yield* f.tracker(provider, "first");
      const room = yield* f.room;
      const points: readonly Point[] = [
        // The line is in the room's inbox, and the room has not read it.
        { at: "step", side: "before", of: room },
        // The script is started, and nobody told it so.
        { at: "send", side: "before", of: room },
        // Its first turn has saved where it listens, and started no step.
        { at: "record", side: "after", of: "" },
      ];
      for (const [i, point] of points.entries()) {
        yield* f.tell(provider.to, "synced", 10 * i + 1);
        yield* f.still;
        const words = (yield* f.said(provider.to)).length;
        const there = yield* f.stopAt(point);
        const reply = yield* f.type(start.replace("tracker", "job" + i), { board: provider });
        expect(reply._tag).toBe("accepted");
        const since = yield* f.typed;
        yield* there;
        yield* f.tell(provider.to, "synced", 10 * i + 2);
        yield* f.spoke(provider.to, words + 1);
        yield* f.revive;
        const ends = yield* f.endsOf(yield* f.last, provider.to);
        yield* f.tell(provider.to, "synced", 10 * i + 3);
        yield* f.still;
        yield* whole(f, ends, since);
        expect(yield* f.inbox(ends.log, ends.job), point.at).toEqual([
          ["confirm", 10 * i + 2],
          ["confirm", 10 * i + 3],
        ]);
      }
    }).pipe(Effect.scoped),
  times,
);

// B3. Plants: listen to the provider from the first send to it on; or leave the place of an event out of the save.
it.effect.prop(
  "B3 property: an answer that is saved before the script's turn has ended its own work is heard once",
  { ...draws, update: some(1) },
  ({ update: [update], ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ends = yield* f.tracker(yield* board(f));
      const since = yield* f.typed;
      const there = yield* f.stopAt({
        at: "send",
        side: "after",
        of: ends.job.id + ">" + ends.provider.id,
      });
      yield* f.tell(ends.updates, "look", update);
      yield* there;
      yield* f.spoke(ends.provider, 1);
      // A script that forgets where it was hears this word for ever and never comes to rest, so look at the place while waiting.
      const kept = Effect.gen(function* () {
        const [said] = yield* f.said(ends.provider);
        yield* f.sent(ends.job, 2);
        expect(yield* f.places(ends.job, ends.provider)).toEqual([said!.position]);
        return yield* Effect.never;
      });
      yield* Effect.raceFirst(Effect.andThen(f.revive, f.still), kept);
      const expected = yield* whole(f, ends, since);
      expect(Object.values(expected).flat()).toHaveLength(2);
    }).pipe(Effect.scoped),
  times,
);

type Row = readonly [when: string, at: (ends: Ends) => Point];
const crashes: readonly Row[] = [
  ["before the step's word is saved", (e) => ({ at: "step", side: "before", of: e.updates.id })],
  ["after the step's word is saved", (e) => ({ at: "step", side: "after", of: e.updates.id })],
  ["before the choice is saved", (e) => ({ at: "step", side: "before", of: e.job.id })],
  ["after the choice is saved", (e) => ({ at: "step", side: "after", of: e.job.id })],
  [
    "before the send to the provider",
    (e) => ({ at: "send", side: "before", of: e.job.id + ">" + e.provider.id }),
  ],
  [
    "after the send to the provider",
    (e) => ({ at: "send", side: "after", of: e.job.id + ">" + e.provider.id }),
  ],
  [
    "before the provider's word is saved",
    (e) => ({ at: "step", side: "before", of: e.provider.id }),
  ],
  ["after the provider's word is saved", (e) => ({ at: "step", side: "after", of: e.provider.id })],
  [
    "before the send to the script's step",
    (e) => ({ at: "send", side: "before", of: e.job.id + ">" + e.log.id }),
  ],
  [
    "after the send to the script's step",
    (e) => ({ at: "send", side: "after", of: e.job.id + ">" + e.log.id }),
  ],
];
// B4. Plants: make a send's id from the script's own turn; clear the sends of a turn before they are out; or save the progress in a later turn.
for (const first of [0, 2, 4, 6, 8]) {
  const points = crashes.slice(first, first + 2);
  it.effect.prop(
    `B4 property: a host that stops ${points.map(([when]) => when).join(" or ")}, and once more on the way back, loses no word and delivers none twice`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const ends = yield* f.tracker(yield* board(f));
        const since = yield* f.typed;
        // Each update is answered `synced`, which goes to the log.
        for (const [i, row] of points.entries()) {
          const [when, at] = row;
          const again = crashes[(crashes.indexOf(row) + 1 + (draw.word % 9)) % crashes.length]!;
          for (const [n, point] of [
            at,
            ...(i % 2 === Number(draw.order) ? [again[1]] : []),
          ].entries()) {
            const there = yield* f.stopAt(point(ends));
            yield* f.tell(ends.updates, "look", 30 * i + 3 * n);
            yield* there;
            yield* f.revive;
          }
          yield* f.still;
          const expected = yield* whole(f, ends, since);
          const told = yield* f.told(ends.updates, f.asker);
          expect(expected.provider, when).toEqual(told.map(({ update }) => ["apply", update]));
          expect(expected.log, when).toHaveLength(told.length);
        }
      }).pipe(Effect.scoped),
    times,
  );
}

// B5. Plants: keep a script's place or its record by the process; or give two scripts' sends one id.
it.effect.prop(
  "B5 property: each of several scripts on one provider gets every word once, whoever started it and wherever, and one that is stopped takes nothing from the others",
  { ...draws, updates: some(3) },
  ({ updates, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const at = "other" + draw.id;
      yield* f.add("public", at, at, "own");
      for (const who of [f.me, f.them])
        for (const relation of ["reader", "writer", "user"]) yield* f.grant(at, relation, who);
      const provider = yield* board(f);
      const places = [
        { path: "/public" },
        { path: "/public/" + at },
        ...(draw.order ? [{ path: "/public" }] : []),
      ];
      const all: { readonly ends: Ends; readonly since: number }[] = [];
      for (const [i, place] of places.entries()) {
        const ends = yield* f.tracker(provider, "job" + i, {
          ...place,
          by: i ? f.owner : f.guest,
        });
        all.push({ ends, since: yield* f.typed });
        // The next script starts after this word, so it is not for that one.
        yield* f.tell(provider.to, "synced", 200 + i);
        yield* f.spoke(provider.to, i + 1);
      }
      const say = Effect.fnUntraced(function* (from: number) {
        for (const [i, update] of updates.entries())
          yield* f.tell(all[i % all.length]!.ends.updates, "look", from + 10 * i + update);
        yield* f.still;
      });
      yield* say(0);
      for (const { ends, since } of all) yield* whole(f, ends, since);
      const [gone, ...rest] = all;
      const before = yield* delivered(f, gone!.ends.job, gone!.ends);
      yield* f.end(gone!.ends.job);
      yield* f.ended(gone!.ends.job);
      yield* f.tell(provider.to, "synced", 99);
      yield* f.still;
      expect(yield* f.over(provider.to)).toBe(false);
      for (const { ends, since } of rest) {
        const expected = yield* whole(f, ends, since);
        expect(expected.log!.at(-1)).toEqual(["confirm", 99]);
      }
      expect(yield* f.inbox(gone!.ends.log, gone!.ends.job)).toEqual(before.log);
    }).pipe(Effect.scoped),
  times,
);

// B6. Plants: take the process that has the name now; or wait for one that is gone.
it.effect.prop(
  "B6 property: a provider that is over ends the script at once, and a new one of its name is never heard and gets nothing",
  { ...draws, how: Arbitrary.schema(Schema.Literals(["ended", "stop", "kill", "its last word"])) },
  ({ how, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const old = yield* board(f);
      const ends = yield* f.tracker(old);
      yield* f.tell(ends.updates, "look", 3);
      yield* f.still;
      if (how === "ended") yield* f.stop(old.to.name);
      else if (how === "its last word") yield* f.tell(old.to, "quit");
      else expect((yield* f.act(old.to, how))._tag).toBe("ending");
      yield* f.ended(old.to);
      const next = yield* board(f);
      expect(next.to.id).not.toBe(old.to.id);
      yield* f.tell(next.to, "synced", 6);
      yield* f.ended(ends.job);
      expect(yield* f.reasons(ends.job)).toContain("BindingLost");
      expect(yield* f.inbox(next.to, ends.job)).toEqual([]);
      expect(yield* f.inbox(ends.log, ends.job)).toEqual([["confirm", 3]]);
      expect(yield* f.over(next.to)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

// B6. Plant: start the steps before the script asks whether its provider is still there.
it.effect.prop(
  "B6 property: a provider that is over before the script's first turn ends it before any step starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const old = yield* board(f);
      yield* f.tracker(old, "first");
      const there = yield* f.stopAt({ at: "send", side: "before", of: yield* f.room });
      expect((yield* f.type(start, { board: old }))._tag).toBe("accepted");
      yield* there;
      yield* f.stop(old.to.name);
      yield* f.ended(old.to);
      if (draw.order) yield* board(f);
      yield* f.revive;
      const job = yield* f.last;
      yield* f.ended(job);
      expect(yield* f.reasons(job)).toContain("BindingLost");
      expect(yield* f.children(job)).toEqual([]);
    }).pipe(Effect.scoped),
  times,
);

// B6. Plant: count a provider that a person stopped as away until its host has closed it.
it.effect.prop(
  "B6 property: a provider that a person stopped or killed is over before its host has closed it, so a script that starts then ends before any step starts",
  { ...draws, how: Arbitrary.schema(Schema.Literals(["stop", "kill"])) },
  ({ how, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const old = yield* board(f);
      yield* f.tracker(old, "first");
      const typed = yield* f.stopAt({ at: "send", side: "before", of: yield* f.room });
      expect((yield* f.type(start, { board: old }))._tag).toBe("accepted");
      yield* typed;
      const close = yield* f.holdClosing(old.to);
      expect((yield* f.act(old.to, how))._tag).toBe("ending");
      yield* f.go;
      const job = yield* f.last;
      // The host ends one process after the other, so the script's own end waits for the provider's. What it ends for is saved now.
      yield* round;
      yield* round;
      expect(yield* f.over(old.to)).toBe(false);
      expect(yield* f.reasons(job)).toContain("BindingLost");
      expect(yield* f.children(job)).toEqual([]);
      yield* close;
      yield* f.ended(old.to);
      yield* f.ended(job);
      expect(yield* f.children(job)).toEqual([]);
    }).pipe(Effect.scoped),
  times,
);

// B7. Plants: look only for a line on `ended`; or look at the lines of one role only.
for (const [end, role, word, taken] of [
  ["stop", "x", "ended", true],
  ["last word", "x", "closed", true],
  ["stop", "y", "ended", true],
  ["last word", "y", "closed", true],
  ["stop", "x", "closed", false],
  ["last word", "x", "ended", false],
] as const)
  it.effect.prop(
    `B7 property: a provider's ${end} means the same before the script's first turn as after it, ${taken ? "and goes" : "and the script ends, with no step started before it,"} where its only line for an end is @${role}: ${word}`,
    draws,
    (draw) =>
      Effect.forEach(
        [true, false],
        (early) =>
          Effect.gen(function* () {
            const f = yield* world(draw, {
              last: `from ./tickets use sync_log, relay
use @x
${role === "y" ? "use @y\n" : ""}sync_log as log
@x: synced -> @log.confirm${aloneAfter(role, word)}`,
            });
            const a = yield* f.serve("a", "provider");
            const line = `last with { x: @a${role === "y" ? ", y: @a" : ""} } as job`;
            let log: To | undefined;
            if (early) {
              yield* f.tracker(a, "first");
              const there = yield* f.stopAt({ at: "send", side: "before", of: yield* f.room });
              expect((yield* f.type(line, { a }))._tag).toBe("accepted");
              yield* there;
            } else {
              log = yield* f.child((yield* f.start(line, { a })).id, 0);
              yield* f.still;
            }
            yield* f.tell(a.to, "synced", 5);
            yield* f.spoke(a.to, 1);
            if (!early) yield* f.still;
            if (end === "stop") yield* f.stop(a.to.name);
            else yield* f.tell(a.to, "quit");
            yield* f.ended(a.to);
            if (early) yield* f.revive;
            const job = yield* f.last;
            if (taken) yield* f.still;
            else yield* f.ended(job);
            expect(yield* f.over(job)).toBe(!taken);
            const alone = (yield* f.emitted(job)).filter((name) => name === "alone");
            expect(alone).toHaveLength(taken ? 1 : 0);
            if (!taken) expect(yield* f.reasons(job)).toContain("BindingLost");
            // With no line for the end, a script that comes too late starts nothing and handles nothing.
            if (!taken && early) return expect(yield* f.children(job)).toEqual([]);
            log ??= yield* f.child(job.id, 0);
            expect(yield* f.inbox(log, job)).toEqual([["confirm", 5]]);
          }).pipe(Effect.scoped),
        { discard: true },
      ),
    times,
  );

// B7. Plant: take a last word that is not saved yet for a stop.
for (const [role, word] of [
  ["x", "closed"],
  ["y", "closed"],
  ["x", "ended"],
  ["x", undefined],
] as const)
  it.effect.prop(
    `B7 property: a script starts beside a provider that a person stopped while it still says its last word, ${word === undefined ? "but not when it has no line for any end" : word === "closed" ? `and its line on @${role}: closed takes that word` : "and ends then when its line is only for another end"}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw, {
          last: `from ./tickets use sync_log, relay
use @x
${role === "y" ? "use @y\n" : ""}sync_log as log
@x: synced -> @log.confirm${word ? aloneAfter(role, word) : ""}`,
        });
        const a = yield* f.serve("a", "provider");
        yield* f.tracker(a, "first");
        const there = yield* f.stopAt({ at: "send", side: "before", of: yield* f.room });
        const line = `last with { x: @a${role === "y" ? ", y: @a" : ""} } as job`;
        expect((yield* f.type(line, { a }))._tag).toBe("accepted");
        yield* there;
        const last = { at: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
        f.made.quitting.last = last;
        yield* f.tell(a.to, "quit");
        yield* Deferred.await(last.at);
        expect((yield* f.act(a.to, "stop"))._tag).toBe("ending");
        yield* f.go;
        const job = yield* f.last;
        // The clock stands still, or the host would not wait for the word.
        const turn = yield* comes(
          "the script's first turn",
          Effect.gen(function* () {
            const [over, steps] = [yield* f.over(job), yield* f.children(job)];
            return over || steps.length ? Option.some({ over, steps }) : Option.none();
          }),
        );
        expect(yield* f.said(a.to)).toEqual([]);
        expect(turn.over).toBe(word === undefined);
        expect(turn.steps.length > 0).toBe(word !== undefined);
        yield* Deferred.succeed(last.go, undefined);
        yield* f.ended(a.to);
        expect((yield* f.said(a.to)).map(({ event }) => event)).toEqual(["closed"]);
        if (word === "closed") yield* f.still;
        else yield* f.ended(job);
        expect(yield* f.over(job)).toBe(word !== "closed");
        const alone = (yield* f.emitted(job)).filter((name) => name === "alone");
        expect(alone).toHaveLength(word === "closed" ? 1 : 0);
        if (word !== "closed") expect(yield* f.reasons(job)).toContain("BindingLost");
      }).pipe(Effect.scoped),
    times,
  );

/** When a provider breaks, it is away this long. */
const away = [minutes(2), minutes(2)];
// B6. Plant: end the script when its provider is only away.
it.effect.prop(
  "B6 property: a provider that is away for less than the deadline keeps the script waiting, and then every word is delivered once",
  { ...draws, updates: some(3) },
  ({ updates, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, {}, away);
      const ends = yield* f.tracker(yield* board(f));
      const since = yield* f.typed;
      yield* f.crash(ends.provider);
      for (const [i, update] of updates.entries())
        yield* f.tell(ends.updates, "look", 10 * i + update);
      yield* round;
      expect(yield* f.inbox(ends.provider, ends.job)).toEqual([]);
      yield* TestClock.adjust(away[0]!);
      yield* f.still;
      const expected = yield* whole(f, ends, since);
      expect(expected.provider).toHaveLength(updates.length);
      expect(yield* f.over(ends.job)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

// B8. Plant: skip a word for a provider that is away.
it.effect.prop(
  "B8 property: a word chosen for a provider that goes away before it leaves goes out once when the provider is back",
  { ...draws, updates: some(2) },
  ({ updates, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, {}, away);
      const ends = yield* f.tracker(yield* board(f));
      const since = yield* f.typed;
      const leaving = yield* f.stopAt({
        at: "send",
        side: "before",
        of: ends.job.id + ">" + ends.provider.id,
      });
      for (const [i, update] of updates.entries())
        yield* f.tell(ends.updates, "look", 10 * i + update);
      yield* leaving;
      yield* f.crash(ends.provider);
      yield* f.revive;
      yield* round;
      expect(yield* f.inbox(ends.log, ends.job)).toEqual([]);
      yield* TestClock.adjust(away[0]!);
      yield* f.still;
      const expected = yield* whole(f, ends, since);
      expect(expected.provider).toHaveLength(updates.length);
      expect(yield* f.refusals(ends.job)).toEqual([]);
    }).pipe(Effect.scoped),
  times,
);

// B6, B8. Plants: refuse a word for a provider that is out of restarts; or count such a provider as over.
it.effect.prop(
  "B6 property: a provider that is out of restarts keeps its scripts waiting, and once a person restarts it, a word from before the outage and one from after arrive once each",
  { ...draws, updates: some(2), minute: Arbitrary.schema(Schema.Literals([0, 3, 12])) },
  ({ updates, minute, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ends = yield* f.tracker(yield* board(f));
      const since = yield* f.typed;
      const leaving = yield* f.stopAt({
        at: "send",
        side: "before",
        of: ends.job.id + ">" + ends.provider.id,
      });
      for (const [i, update] of updates.entries())
        yield* f.tell(ends.updates, "look", 10 * i + update);
      yield* leaving;
      yield* f.tell(ends.provider, "synced", 60);
      yield* f.crash(ends.provider);
      yield* f.revive;
      yield* round;
      yield* TestClock.adjust(minutes(minute));
      yield* round;
      expect(yield* f.over(ends.job)).toBe(false);
      expect(yield* f.refusals(ends.job)).toEqual([]);
      yield* f.restart(ends.provider);
      yield* f.still;
      yield* f.tell(ends.updates, "look", 30);
      yield* f.tell(ends.provider, "synced", 61);
      yield* f.still;
      const expected = yield* whole(f, ends, since);
      expect(expected.provider).toEqual([
        ...updates.map((update, i) => ["apply", 10 * i + update]),
        ["apply", 30],
      ]);
      expect(expected.log).toEqual(
        expect.arrayContaining([
          ["confirm", 60],
          ["confirm", 61],
        ]),
      );
      expect(yield* f.over(ends.job)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

// B6. Plant: count a provider that is out of restarts as over.
it.effect.prop(
  "B6 property: a provider that is out of restarts and that nobody restarts ends its script at the deadline and not before",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ends = yield* f.tracker(yield* board(f));
      yield* f.crash(ends.provider);
      yield* round;
      yield* TestClock.adjust(minutes(14));
      yield* round;
      expect(yield* f.over(ends.job)).toBe(false);
      yield* TestClock.adjust(minutes(1));
      yield* Effect.repeat(round, { times: 3 });
      expect(yield* f.over(ends.job)).toBe(true);
      expect(yield* f.reasons(ends.job)).toContain("BindingExpired");
      expect(yield* f.over(ends.provider)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

// B6. One deadline for the script's whole life is the decided rule, made for one run of `land`. Whether a script that runs for weeks needs
// another is https://github.com/kamp-us/tea-fabrika/issues/4461, so whoever changes it finds this law.
it.effect.prop(
  "B6 property: a provider's second outage ends the script at once when the first began longer ago than the deadline",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, {}, away);
      const ends = yield* f.tracker(yield* board(f));
      yield* f.crash(ends.provider);
      // The script has seen it.
      yield* f.tell(ends.updates, "look", 3);
      yield* round;
      yield* TestClock.adjust(away[0]!);
      yield* f.still;
      expect(yield* f.inbox(ends.log, ends.job)).toEqual([["confirm", 3]]);
      yield* TestClock.adjust(minutes(15));
      yield* f.still;
      expect(yield* f.over(ends.job)).toBe(false);
      yield* f.crash(ends.provider);
      yield* round;
      yield* f.ended(ends.job);
      expect(yield* f.reasons(ends.job)).toContain("BindingExpired");
      yield* TestClock.adjust(away[1]!);
      yield* f.still;
      expect(yield* f.over(ends.provider)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

// B7. Plants: end the script as soon as its provider is over; or hear nothing of one that is.
for (const [end, word, line] of [
  ["stop", "ended", false],
  ["stop", "ended", true],
  ["last word", "closed", false],
  ["last word", "closed", true],
] as const)
  it.effect.prop(
    `B7 property: what a provider said before its ${end} is delivered before that counts, and the script ${line ? "goes on with a line for it" : "ends without a line for it"}`,
    { ...draws, words: some(3) },
    ({ words, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* world(draw, {
          mine: ending(line ? word : undefined),
        });
        const provider = yield* board(f);
        const job = yield* f.start("mine with { provider: @board } as tracker", {
          board: provider,
        });
        const ends = yield* f.endsOf(job, provider.to);
        const since = yield* f.typed;
        // Everything is saved before the script may look.
        const there = yield* f.stopAt({ at: "step", side: "before", of: job.id });
        yield* f.tell(provider.to, "synced", 50);
        yield* there;
        for (const [i, n] of words.entries())
          yield* f.tell(provider.to, answerTo(n), 60 + 10 * i + n);
        yield* f.spoke(provider.to, 1 + words.length);
        if (end === "stop") yield* f.stop(provider.to.name);
        else yield* f.tell(provider.to, "quit");
        yield* f.ended(provider.to);
        yield* f.revive;
        if (line) yield* f.still;
        else yield* f.ended(job);
        const expected = yield* whole(f, ends, since);
        expect(Object.values(expected).flat()).toHaveLength(1 + words.length);
        expect(yield* f.over(job)).toBe(!line);
        if (!line) return;
        expect((yield* f.emitted(job)).filter((name) => name === "alone")).toHaveLength(1);
        // It goes on: a word for the process that is over is refused, and the next lines still work.
        yield* f.tell(ends.updates, "look", 3);
        yield* f.still;
        expect(yield* f.over(job)).toBe(false);
        expect(yield* f.refusals(job)).toEqual(["NoProcess"]);
      }).pipe(Effect.scoped),
    times,
  );

// B8. Plant: work out what the provider shows when the script reads what it said.
for (const how of ["stays", "is stopped"] as const)
  it.effect.prop(
    `B8 property: a script whose provider ${how} while what that shows never ends ${how === "stays" ? "still passes on every word of its own steps" : "still ends for it"}, and runs none of it`,
    { ...draws, updates: some(3) },
    ({ updates, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* world(draw, {
          beside: `from ./tickets use relay, sync_log
use @x
relay as r
sync_log as log
@r: passed -> @log.confirm
@x: synced -> @log.record_failure`,
        });
        const provider = yield* f.serve("board", "showing");
        const job = yield* f.start("beside with { x: @a } as job", { a: provider });
        const [relay, log] = [yield* f.child(job.id, 0), yield* f.child(job.id, 1)];
        yield* f.still;
        // The provider has worked out its own by now, and it takes no more steps.
        f.made.stuck.on = true;
        const { length } = f.made.shown;
        if (how === "stays") {
          for (const update of updates) yield* f.tell(relay, "pass", update);
          yield* f.still;
          expect(yield* f.inbox(log, job)).toEqual(updates.map((update) => ["confirm", update]));
          expect(yield* f.over(job)).toBe(false);
        } else {
          yield* f.stop(provider.to.name);
          yield* f.ended(job);
          expect(yield* f.reasons(job)).toContain("BindingLost");
        }
        expect(f.made.shown).toHaveLength(length);
      }).pipe(Effect.scoped),
    times,
  );
