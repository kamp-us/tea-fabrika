// Who may be behind what a borrowed line sends, and what a pause, a stop or a new version does to it.
import { expect, it } from "@effect/vitest";
import { InboxLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Logger, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  delivered,
  ending,
  type Ends,
  minutes,
  owed,
  roomFor,
  round,
  sizes,
  timer,
  type To,
  type World,
  world,
} from "./BorrowedLines.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const times = { ...depth, timeout: 240_000 };
const provider = (f: World, room?: string) => f.serve("board", "provider", room);

// B10. Plant: work out what the process shows when the script reads its words.
it.effect.prop(
  "B10 property: what a borrowed process shows runs with what its own program declared, and never because a script reads its words",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, {});
      const ends = yield* f.tracker(yield* f.serve("board", "showing"));
      yield* f.tell(ends.provider, "synced", 1);
      yield* f.still;
      expect(yield* f.inbox(ends.log, ends.job)).toEqual([["confirm", 1]]);
      expect(f.made.shown.length).toBeGreaterThan(0);
      expect(f.made.shown).toEqual(f.made.shown.map(() => ({ script: false, own: true })));
      const { length } = f.made.shown;
      // Another step takes a word and says none, so the script looks at everything it listens to again.
      yield* f.tell(ends.log, "confirm", 2);
      yield* f.still;
      expect(f.made.shown).toHaveLength(length);
    }).pipe(Effect.scoped),
  times,
);

// B10. Plants: hold the script for somebody else's word; let that word spend a line's limit; or leave its sender out.
it.effect.prop(
  "B10 property: a word whose sender may not use the script's room is passed over once: it spends no limit, ends nothing, and the script goes on",
  {
    ...draws,
    words: Arbitrary.schema(
      Schema.Array(Schema.Literals(["synced", "answer"])).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(3),
      ),
    ),
  },
  ({ words, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, {
        guarded: `from ./tickets use sync_log, relay
use @provider
outputs over {}
sync_log as log
relay as r
@provider: synced -> @log.confirm max 1 then -> @log.record_failure
@provider: answer -> @r.pass
@r: passed -> over!`,
      });
      const { path, room } = yield* roomFor(f, "in" + draw.id, f.them);
      const board = yield* provider(f);
      const job = yield* f.start("guarded with { provider: @board } as job", { board }, { path });
      const log = yield* f.child(job.id, 0, room);
      yield* f.still;
      const passed = Effect.map(
        f.saves(job),
        (all) => all.filter((choice) => choice.passed).length,
      );
      for (const [i, word] of words.entries()) yield* f.tell(board.to, word, i, f.owner);
      yield* f.still;
      expect(yield* f.over(job)).toBe(false);
      expect(yield* f.inbox(log, job)).toEqual([]);
      expect(yield* passed).toBe(words.length);
      expect((yield* f.saves(job)).flatMap(({ passed }) => passed ?? [])).toEqual(
        words.map(() => "denied"),
      );
      const rows = yield* sizes(f.ledger);
      yield* f.still;
      expect(yield* sizes(f.ledger)).toEqual(rows);
      for (const update of [10, 11]) yield* f.tell(board.to, "synced", update);
      yield* f.still;
      // The right comes too late for a word that was passed over.
      yield* f.grant(room, "user", f.me);
      yield* f.tell(board.to, "synced", 12, f.owner);
      yield* f.still;
      expect(yield* f.inbox(log, job)).toEqual([
        ["confirm", 10],
        ["record_failure", 11],
        ["record_failure", 12],
      ]);
      expect(yield* passed).toBe(words.length);
      yield* f.tell(board.to, "answer", 13, f.owner);
      yield* f.ended(job);
    }).pipe(Effect.scoped),
  times,
);

/** The warnings about a word that was passed over, as the host logs them. */
const warnings = () => {
  const all: { readonly text: string; readonly notes: Readonly<Record<string, unknown>> }[] = [];
  const logger = Logger.map(Logger.formatStructured, ({ message, annotations }) => {
    if (String(message).includes("passed over"))
      all.push({ text: String(message), notes: annotations });
  });
  return { all, layer: Logger.layer([logger]) };
};
// B10. Plants: save it as a word that somebody without access caused; or log nothing.
it.effect.prop(
  "B10 property: a word of a borrowed process that no person is behind is passed over once, saved and logged with that reason, and the script goes on",
  draws,
  (draw) => {
    const { all, layer } = warnings();
    return Effect.gen(function* () {
      const f = yield* world(draw);
      const ends = yield* f.tracker(yield* provider(f));
      f.unsigned.add(41);
      yield* f.tell(ends.provider, "synced", 41);
      yield* f.tell(ends.provider, "synced", 42);
      yield* f.still;
      expect(yield* f.inbox(ends.log, ends.job)).toEqual([["confirm", 42]]);
      expect((yield* f.saves(ends.job)).map(({ passed }) => passed)).toEqual(["nobody", undefined]);
      expect(all.map(({ notes }) => notes)).toEqual([
        { role: "provider", event: "synced", reason: "nobody" },
      ]);
      expect(JSON.stringify(all)).not.toContain("41");
      yield* f.revive;
      yield* f.still;
      expect(yield* f.saves(ends.job)).toHaveLength(2);
      expect(all).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
  times,
);

/** Who was behind each input this process got, in order. */
const behind = (f: World, to: To) =>
  Effect.map(read(f.ledger, InboxLedger.streamOf(to.name)), (rows) =>
    rows.flatMap(({ metadata }) => {
      const Stamped = Schema.Struct({
        identity: Schema.Struct({ senders: Schema.Array(Schema.Json) }),
      });
      return Option.toArray(Schema.decodeUnknownOption(Stamped)(metadata)).map(
        ({ identity }) => identity.senders,
      );
    }),
  );
const timed = `from ./tickets use sync_log
use @clock
sync_log as log
@clock: synced -> @log.confirm`;

// B10. Plant: read a timer's word as asked for by nobody.
it.effect.prop(
  "B10 property: a word that a borrowed process says from its own timer is sent on once as from whoever asked for the timer, and is passed over when they lost the script's room or no person asked",
  { ...draws, turn: Arbitrary.schema(Schema.Literals([0, 1, 2, 3, 4])) },
  ({ turn, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { timed });
      const { path, room } = yield* roomFor(f, "in" + draw.id, f.me, f.them);
      const board = yield* f.serve("board", "ticker");
      const job = yield* f.start("timed with { clock: @board } as job", { board }, { path });
      const log = yield* f.child(job.id, 0, room);
      yield* f.still;
      const [starter, other] = [f.guest, f.owner];
      f.unsigned.add(4);
      f.nameless.add(5);
      const cases = [
        { update: 1, by: starter, senders: starter },
        { update: 2, by: other, senders: [...other, ...starter] },
        { update: 3, by: other, passed: "denied" },
        { update: 4, by: other, passed: "nobody" },
        { update: 5, by: other, passed: "nobody" },
      ];
      const got: (typeof cases)[number][] = [];
      const passed: string[] = [];
      for (const one of [...cases.slice(turn), ...cases.slice(0, turn)]) {
        yield* f.tell(board.to, "later", one.update, one.by);
        yield* f.still;
        if (one.passed === "denied") yield* f.grant(room, "user", f.me, "Delete");
        yield* TestClock.adjust(timer);
        yield* f.still;
        if (one.passed) passed.push(one.passed);
        else got.push(one);
        expect((yield* f.said(board.to)).at(-1)).toMatchObject({ update: one.update });
        expect(yield* f.inbox(log, job)).toEqual(got.map(({ update }) => ["confirm", update]));
        expect(yield* behind(f, log)).toEqual(got.map(({ senders }) => senders));
        expect((yield* f.saves(job)).flatMap(({ passed }) => passed ?? [])).toEqual(passed);
        if (one.passed === "denied") yield* f.grant(room, "user", f.me);
      }
      yield* f.tell(board.to, "synced", 6);
      yield* f.still;
      expect((yield* f.inbox(log, job)).at(-1)).toEqual(["confirm", 6]);
      expect(yield* f.over(job)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

// B10. Plant: count a borrowed process as one of the script's own steps in the picture of its job.
it.effect.prop(
  "B10 property: the job list says what a script's own step waits for and nothing of what a process it borrowed waits for, whoever opens it, and runs none of that one's words",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, {
        both: `from ./tickets use sync_log, ticker
use @clock
inputs later own.later
ticker as own
sync_log as log
@own: synced -> @log.confirm
@clock: synced -> @log.record_failure`,
      });
      const here = yield* roomFor(f, "in" + draw.id, f.me, f.them);
      const there = yield* roomFor(f, "there" + draw.id, f.them);
      const board = yield* f.serve("board", "ticker", there.room);
      const job = yield* f.start("both with { clock: @board } as job", { board }, here);
      yield* f.child(job.id, 0, here.room);
      yield* f.tell(job, "later", 1);
      yield* f.tell(board.to, "later", 2);
      yield* f.still;
      const waits = Effect.fnUntraced(function* (by: typeof f.guest) {
        const { jobs } = yield* f.as(by);
        return (yield* jobs(here.path)).find(({ id }) => id === job.id)?.waits;
      });
      // The second of these may not even read the other room at first.
      for (const by of [f.guest, f.owner]) expect(yield* waits(by)).toEqual(["update 1"]);
      yield* f.grant(there.room, "reader", f.me);
      expect(yield* waits(f.owner)).toEqual(["update 1"]);
      expect(new Set(f.made.asked)).toEqual(new Set([1]));
    }).pipe(Effect.scoped),
  times,
);

// B10. Plant: wait for access that nobody can give.
it.effect.prop(
  "B10 property: a word of the script's own step that no person is behind is not sent to a borrowed process, saved and logged with that reason, and the next one is",
  draws,
  (draw) => {
    const { all, layer } = warnings();
    return Effect.gen(function* () {
      const f = yield* world(draw);
      const ends = yield* f.tracker(yield* provider(f));
      f.unsigned.add(42);
      yield* f.tell(ends.updates, "look", 42);
      yield* f.tell(ends.updates, "look", 45);
      yield* f.still;
      expect(yield* f.inbox(ends.provider, ends.job)).toEqual([["apply", 45]]);
      expect(yield* f.inbox(ends.log, ends.job)).toEqual([["confirm", 45]]);
      const [first, ...rest] = yield* f.saves(ends.job);
      expect(first!.passed).toBe("nobody");
      expect(rest.filter(({ passed }) => passed)).toEqual([]);
      expect(all.map(({ notes }) => notes)).toEqual([
        { role: "provider", event: "pending", reason: "nobody" },
      ]);
      expect(yield* f.over(ends.job)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
  times,
);

// B10. Plants: ask for the script's room only; or offer a refused send again.
it.effect.prop(
  "B10 property: a word of the script's own step goes to the provider only while its sender may use the provider's room, and a refusal is saved for good",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const { room } = yield* roomFor(f, "there" + draw.id, f.them);
      const ends = yield* f.tracker(yield* provider(f, room));
      yield* f.tell(ends.updates, "look", 0, f.owner);
      yield* f.tell(ends.updates, "look", 3);
      yield* f.still;
      expect(yield* f.inbox(ends.provider, ends.job)).toEqual([["apply", 3]]);
      expect(yield* f.refusals(ends.job)).toEqual(["denied"]);
      yield* f.grant(room, "user", f.me);
      yield* f.revive;
      yield* f.tell(ends.updates, "look", 6, f.owner);
      yield* f.still;
      expect(yield* f.inbox(ends.provider, ends.job)).toEqual([
        ["apply", 3],
        ["apply", 6],
      ]);
      expect(yield* f.inbox(ends.log, ends.job)).toEqual([
        ["confirm", 3],
        ["confirm", 6],
      ]);
      expect(yield* f.refusals(ends.job)).toEqual(["denied"]);
    }).pipe(Effect.scoped),
  times,
);

// B10. Plants: leave the script's person out of who is behind a provider's word; or ask for one of the two rooms only.
for (const lost of ["script", "provider"] as const)
  it.effect.prop(
    `B10 property: when the script's person loses use of the ${lost}'s room, nothing is sent and nothing is missed, and it goes on from its place when use is back`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const here = yield* roomFor(f, "in" + draw.id, f.me, f.them);
        const there = yield* roomFor(f, "there" + draw.id, f.me, f.them);
        const board = yield* provider(f, there.room);
        const ends = yield* f.tracker(board, "tracker", { path: here.path });
        const since = yield* f.typed;
        const { room } = lost === "script" ? here : there;
        // One send is chosen, and is about to leave.
        const waiting = yield* f.stopAt({
          at: "send",
          side: "before",
          of: ends.job.id + ">" + ends.log.id,
        });
        yield* f.tell(board.to, "synced", 1, f.owner);
        yield* waiting;
        yield* f.grant(room, "user", f.them, "Delete");
        yield* f.revive;
        yield* f.tell(board.to, "synced", 2, f.owner);
        yield* f.still;
        // The log is in the script's room. A person who may still use that one keeps what was chosen for it.
        const kept = lost === "script" ? [] : [["confirm", 1]];
        expect(yield* f.inbox(ends.log, ends.job)).toEqual(kept);
        expect(yield* f.refusals(ends.job)).toEqual(lost === "script" ? ["denied"] : []);
        yield* f.grant(room, "user", f.them);
        yield* f.tell(board.to, "synced", 3);
        yield* f.still;
        expect(yield* f.inbox(ends.log, ends.job)).toEqual([
          ...kept,
          ["confirm", 2],
          ["confirm", 3],
        ]);
        expect((yield* owed(f, ends, since)).log).toHaveLength(3);
      }).pipe(Effect.scoped),
    times,
  );

// B10. Plants: do not ask for the room of a provider that is over; ask for no room of one that is away; say that it is over first; or ask only
// for the rooms that a line of the very script names, and one that calls it says why.
for (const [end, how] of [
  ["nothing", "lives on"],
  ["restarts", "runs out of restarts"],
  ["stop", "is stopped"],
  ["quit", "says its last word"],
  ["version", "is stopped while it runs another version"],
] as const)
  for (const [first, called] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])
    it.effect.prop(
      `B10 property: a script ${called ? "that calls one with the line and " : ""}whose person may not use the provider's room ${first ? "starts no step" : "does nothing"} and does not say why when the provider ${how}, and goes on when use is back`,
      { ...draws, line: Arbitrary.schema(Schema.Boolean) },
      ({ line, ...draw }) =>
        Effect.gen(function* () {
          const f = yield* world(
            draw,
            {
              outer: `from . use mine
use @provider
inputs look i.look
mine as i${line ? "\n@i: alone -> alone" : ""}`,
              mine: ending(line ? (end === "quit" ? "closed" : "ended") : undefined).replace(
                "use @provider\n",
                "use @provider\ninputs look updates.look\n",
              ),
            },
            [],
            end === "version",
          );
          const here = yield* roomFor(f, "in" + draw.id, f.me, f.them);
          const there = yield* roomFor(f, "there" + draw.id, f.me, f.them);
          const board = yield* provider(f, there.room);
          const typed = `${called ? "outer" : "mine"} with { provider: @board } as tracker`;
          const at = { path: here.path };
          /** The job that has the line. */
          const inner = (job: To) => (called ? f.child(job.id, 0, here.room) : Effect.succeed(job));
          // The host's own copy of who may do what gets the two rooms.
          yield* f.use(there.room);
          let log: To | undefined;
          if (first) {
            yield* f.tracker(board, "first", at);
            const waiting = yield* f.stopAt({
              at: "send",
              side: "before",
              of: yield* f.flowIn(here.room),
            });
            expect((yield* f.type(typed, { board }, at))._tag).toBe("accepted");
            yield* waiting;
          } else {
            const job = yield* inner(yield* f.start(typed, { board }, at));
            log = yield* f.child(job.id, 1, here.room);
            yield* f.still;
          }
          yield* f.use(there.room, "Delete");
          yield* f.tell(board.to, "synced", 77, f.owner);
          yield* f.spoke(board.to, 1);
          if (end === "version") yield* f.change(board, "later");
          if (end === "stop" || end === "version") yield* f.stop(board.to.name);
          if (end === "quit") yield* f.tell(board.to, "quit", 0, f.owner);
          if (end === "restarts") yield* f.crash(board.to, f.owner);
          else if (end !== "nothing") yield* f.ended(board.to);
          if (first) yield* f.revive;
          const outer = yield* f.last;
          yield* f.still;
          // A provider that lives sets no limit to this wait, so one that does not sets none either.
          yield* TestClock.adjust(minutes(16));
          yield* f.still;
          for (const job of first ? [outer] : [outer, yield* inner(outer)]) {
            expect(yield* f.over(job)).toBe(false);
            expect(yield* f.emitted(job)).toEqual([]);
            expect(yield* f.reasons(job)).not.toContain("Binding");
          }
          if (first) expect(yield* f.children(outer)).toEqual([]);
          else expect(yield* f.inbox(log!, yield* inner(outer))).toEqual([]);
          yield* f.use(there.room);
          // What a caller does with a provider that is over is no matter of who may use its room.
          if (called && end !== "nothing" && end !== "restarts") return;
          // A script whose start was set aside starts with the next input.
          if (first) yield* f.tell(outer, "look", 3);
          if (end === "restarts") yield* f.restart(board.to);
          const job = yield* inner(outer);
          // What it said last cannot be read by the version the script chose, so a line for its end does not help.
          const lost = end === "version" || (!line && (end === "stop" || end === "quit"));
          if (lost) yield* f.ended(job);
          else yield* f.still;
          expect(yield* f.over(job)).toBe(lost);
          if (lost) expect(yield* f.reasons(job)).toContain("BindingLost");
          if (end === "version" && !first) return expect(yield* f.inbox(log!, job)).toEqual([]);
          if (lost && first) return expect(yield* f.children(job)).toEqual([]);
          log ??= yield* f.child(job.id, 1, here.room);
          expect((yield* f.inbox(log, job))[0]).toEqual(["confirm", 77]);
          const over = end === "stop" || end === "quit";
          const alone = (yield* f.emitted(job)).filter((name) => name === "alone");
          expect(alone).toHaveLength(over && line ? 1 : 0);
        }).pipe(Effect.scoped),
      times,
    );

// B10. Plant: go on in such a turn, and let the host end the step without asking again. Either of the two alone keeps the word: a step
// whose sender lost the right saves nothing.
it.effect.prop(
  "B10 property: a script whose person loses use of its room in the middle of a turn keeps the provider's word for when use is back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const here = yield* roomFor(f, "in" + draw.id, f.me, f.them);
      const there = yield* roomFor(f, "there" + draw.id, f.me, f.them);
      const board = yield* provider(f, there.room);
      const ends = yield* f.tracker(board, "tracker", { path: here.path });
      yield* f.still;
      const right = { at: "right", side: "after", of: there.room } as const;
      const turn = yield* f.stopAt(right);
      for (const update of [1, 2]) yield* f.tell(board.to, "synced", update, f.owner);
      yield* f.spoke(board.to, 2);
      yield* turn;
      // A message wakes the script for the first word. Its own timer, which has no sender, does for the second.
      if (draw.order) yield* yield* f.stopAt(right);
      yield* f.grant(here.room, "user", f.them, "Delete");
      yield* f.go;
      yield* f.still;
      const before = draw.order ? [["confirm", 1]] : [];
      expect((yield* f.saves(ends.job)).map(({ passed }) => passed)).toEqual(
        before.map(() => undefined),
      );
      yield* f.grant(here.room, "user", f.them);
      yield* f.still;
      expect(yield* f.saves(ends.job)).toHaveLength(2);
      expect((yield* f.inbox(ends.log, ends.job)).at(-1)).toEqual(["confirm", 2]);
    }).pipe(Effect.scoped),
  times,
);

// B10. Plant: ask for the provider's room only at the moment a chosen word leaves.
for (const lost of ["script", "provider"] as const)
  it.effect.prop(
    `B10 property: a word chosen for the provider is refused for good when its sender loses use of the ${lost}'s room before it leaves`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const here = yield* roomFor(f, "in" + draw.id, f.me, f.them);
        const there = yield* roomFor(f, "there" + draw.id, f.me, f.them);
        const ends = yield* f.tracker(yield* provider(f, there.room), "tracker", {
          path: here.path,
        });
        const { room } = lost === "script" ? here : there;
        const leaving = yield* f.stopAt({
          at: "send",
          side: "before",
          of: ends.job.id + ">" + ends.provider.id,
        });
        // The words are the owner's, so the script's person keeps every right.
        yield* f.tell(ends.updates, "look", 0, f.owner);
        yield* leaving;
        yield* f.grant(room, "user", f.me, "Delete");
        yield* f.revive;
        yield* f.still;
        expect(yield* f.inbox(ends.provider, ends.job)).toEqual([]);
        expect(yield* f.refusals(ends.job)).toEqual(["denied"]);
        yield* f.grant(room, "user", f.me);
        yield* f.tell(ends.updates, "look", 3);
        yield* f.still;
        expect(yield* f.inbox(ends.provider, ends.job)).toEqual([["apply", 3]]);
        expect(yield* f.refusals(ends.job)).toEqual(["denied"]);
      }).pipe(Effect.scoped),
    times,
  );

const whole = Effect.fnUntraced(function* (f: World, ends: Ends, since: number) {
  expect(yield* delivered(f, ends.job, ends)).toEqual(yield* owed(f, ends, since));
});
// B11. Plant: send to a provider without saying which script sends.
it.effect.prop(
  "B11 property: a paused script chooses and sends nothing, also not what it had chosen, and catches up after the resume",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ends = yield* f.tracker(yield* provider(f));
      const since = yield* f.typed;
      const there = yield* f.stopAt({
        at: "send",
        side: "before",
        of: ends.job.id + ">" + ends.provider.id,
      });
      yield* f.tell(ends.updates, "look", 3);
      yield* there;
      const prompt = yield* (yield* f.as(f.guest)).prompt({});
      expect((yield* prompt.line("pause @tracker"))._tag).toBe("accepted");
      yield* f.revive;
      yield* f.tell(ends.provider, "synced", 6);
      yield* f.still;
      expect(yield* delivered(f, ends.job, ends)).toEqual({ provider: [], log: [], answers: [] });
      const again = yield* (yield* f.as(f.guest)).prompt({});
      expect((yield* again.line("resume @tracker"))._tag).toBe("accepted");
      yield* f.still;
      yield* whole(f, ends, since);
      expect(yield* f.inbox(ends.provider, ends.job)).toEqual([["apply", 3]]);
      expect(yield* f.inbox(ends.log, ends.job)).toHaveLength(2);
    }).pipe(Effect.scoped),
  times,
);

// B11. Plant: end the borrowed process with the script's steps.
it.effect.prop(
  "B11 property: a script that is stopped while its provider works ends its own steps, and the provider finishes and stays",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ends = yield* f.tracker(yield* provider(f));
      const there = yield* f.stopAt({ at: "step", side: "before", of: ends.provider.id });
      yield* f.tell(ends.updates, "look", 3);
      yield* there;
      yield* f.end(ends.job);
      yield* f.ended(ends.job);
      yield* f.revive;
      yield* f.spoke(ends.provider, 1);
      yield* f.still;
      expect(yield* f.over(ends.log)).toBe(true);
      expect(yield* f.over(ends.provider)).toBe(false);
      expect(yield* f.inbox(ends.log, ends.job)).toEqual([]);
      yield* f.tell(ends.provider, "synced", 6);
      yield* f.spoke(ends.provider, 2);
    }).pipe(Effect.scoped),
  times,
);

// B9. Plant: send or read without comparing the provider's version with the chosen one.
for (const back of [true, false])
  it.effect.prop(
    `B9 property: a provider that runs another version is sent nothing and not heard, and the script ${back ? "goes on once the chosen one is back" : "ends at its deadline when the chosen one stays away"}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw, {}, [], true);
        const board = yield* provider(f);
        const ends = yield* f.tracker(board);
        const since = yield* f.typed;
        const later = yield* f.change(board, "later");
        yield* f.tell(ends.updates, "look", 3);
        yield* f.tell(board.to, "synced", 6);
        yield* round;
        yield* round;
        expect(yield* delivered(f, ends.job, ends)).toEqual({ provider: [], log: [], answers: [] });
        if (back) {
          yield* f.change(later, "provider");
          yield* f.still;
          yield* whole(f, ends, since);
          expect(yield* f.inbox(ends.log, ends.job)).toHaveLength(2);
          return;
        }
        yield* TestClock.adjust(minutes(15));
        yield* f.ended(ends.job);
        expect(yield* f.reasons(ends.job)).toContain("BindingExpired");
        expect(yield* f.over(board.to)).toBe(false);
        expect(yield* f.inbox(board.to, ends.job)).toEqual([]);
      }).pipe(Effect.scoped),
    times,
  );

// B15. Plant: save each look.
it.effect.prop(
  "B15 property: an hour in which nobody says anything adds no row, with one script on a provider and with two",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const board = yield* provider(f);
      const ends = yield* f.tracker(board);
      if (draw.order) yield* f.tracker(board, "second");
      yield* f.tell(ends.updates, "look", 3);
      yield* f.still;
      const before = yield* sizes(f.ledger);
      for (let part = 0; part < 12; part++) {
        yield* Effect.repeat(round, { times: 29 });
        expect(yield* sizes(f.ledger)).toEqual(before);
      }
      yield* f.tell(ends.updates, "look", 6);
      yield* f.still;
      expect(yield* f.inbox(ends.log, ends.job)).toEqual([
        ["confirm", 3],
        ["confirm", 6],
      ]);
    }).pipe(Effect.scoped),
  times,
);

// B10. Plant: ask for the right to start jobs in the provider's room.
for (const [whose, takes] of [
  ["that the start file started", true],
  ["that nobody can say who started", false],
] as const)
  it.effect.prop(
    `B10 property: a member's script does with a process ${whose} in /etc or /packs what the member's own message does: it is ${takes ? "taken, and the answer is heard" : "set aside"}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const room = draw.order ? "etc" : "packs";
        const above = takes ? [] : ([id()] as const);
        const board = yield* f.serve("board", "provider", room, ...above);
        const ends = yield* f.tracker(board);
        // Both words come out as `synced`: one the member asks for, one that the script passes on.
        const [own, passed] = [30, 60];
        yield* f.tell(board.to, "apply", own);
        yield* f.tell(ends.updates, "look", passed);
        yield* f.still;
        const words = takes ? [own, passed] : [];
        const got = f.made.heard.flatMap(({ id, update }) => (id === board.to.id ? [update] : []));
        expect(got.toSorted()).toEqual(words);
        expect(yield* f.inbox(board.to, ends.job)).toEqual([["apply", passed]]);
        expect((yield* f.inbox(ends.log, ends.job)).toSorted()).toEqual(
          words.map((update) => ["confirm", update]),
        );
        expect(yield* f.over(ends.job)).toBe(false);
      }).pipe(Effect.scoped),
    times,
  );
