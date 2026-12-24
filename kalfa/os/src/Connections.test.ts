import { expect, it } from "@effect/vitest";
import { InboxLedger } from "@kalfa/program/ledger";
import { Effect, Fiber, Schema } from "effect";

import {
  type Answer,
  type Step,
  flowAnswers,
  flowReads,
  flowSaves,
  reach,
  stepExits,
  track,
  world,
} from "./Connections.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "L1 a connection takes only what its source saved after the line, however late the room hears it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const cases = reach(
        "just before",
        "while undecided",
        "before a newer line",
        "a look before the line",
        "last word",
        "finished before",
      );
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const c = [yield* f.step("box", "c"), "c"] as const;
      const [first, second] = draw.order ? [b, c] : [c, b];
      const before = yield* t.say("ada", a);
      // The room is busy: the line is saved, the source speaks, and only then does the room answer the line.
      const busy = yield* f.pause(flowSaves);
      const reply = yield* f.type("ada", `@a: said -> @${first[1]}.check`);
      if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
      yield* busy.reached;
      const during = yield* t.say("noor", a);
      yield* busy.release;
      const { send } = yield* f.mail(reply.position);
      const answer = yield* f.answered(send);
      expect(answer).toMatchObject({ since: reply.position, result: { _tag: "connected" } });
      expect(before).toBeLessThan(answer.since);
      expect(during).toBeGreaterThan(answer.since);
      expect(during).toBeLessThan(answer.position);
      t.line("ada", a[0], "said", first[0], "check", answer.since);
      cases.hit("just before");
      cases.hit("while undecided");
      if (draw.word % 2) yield* t.drain();
      yield* t.say("ada", a);
      yield* t.wire("noor", a, second);
      cases.hit("before a newer line");
      yield* t.say("noor", a);
      if (draw.word % 3 === 0) yield* f.reopen;
      expect((yield* t.drain()).sent).toBe(4);
      expect(yield* f.told("ada", send)).toBe(
        `connected @a: said -> @${first[1]}.check · starts with the next said`,
      );
      // A look stands before a line that stands before a word. The look may take that word, and the line's own connection still gets it.
      const queue = yield* f.pause(flowSaves);
      const early = yield* f.post({ _tag: "look" });
      const next = yield* f.type("noor", `@a: said -> @${first[1]}.note { why: commit }`);
      if (next._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(next)));
      yield* queue.reached;
      yield* t.say("ada", a);
      yield* queue.release;
      yield* f.ended(early.step);
      yield* f.answered((yield* f.mail(next.position)).send);
      t.line("noor", a[0], "said", first[0], "note", next.position);
      cases.hit("a look before the line");
      expect((yield* t.drain()).sent).toBe(7);
      // The last word of a step is an event like any other. A line after it comes too late, and its sender hears so.
      yield* t.wire("ada", a, second, "note", "done");
      const exit = yield* f.pause(stepExits);
      yield* t.say("noor", a, "end");
      cases.hit("last word");
      const late = yield* f.wire("noor", `@a: done -> @${first[1]}.check`);
      const heard = yield* f.told("noor", late.send);
      yield* exit.release;
      expect(late.result).toEqual({ _tag: "refused", reason: "ended" });
      const over =
        "not connected · @a already finished. To check that commit, type " +
        `@${first[1]} check --commit <commit>`;
      expect(heard).toBe(over);
      yield* f.until(
        "the end of the source",
        Effect.map(f.type("ada", "@a say --commit gone"), (r) =>
          r._tag === "accepted" ? undefined : r,
        ),
      );
      expect(yield* f.type("noor", `@a: done -> @${first[1]}.check`)).toMatchObject({
        _tag: "refused",
        fault: { code: "finished", explanation: over },
      });
      cases.hit("finished before");
      expect((yield* t.drain()).sent).toBe(8);
      cases.all();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L2 equal lines of two people make one connection, by whoever's line was saved first",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const [one, two] = draw.order ? (["ada", "noor"] as const) : (["noor", "ada"] as const);
      const person = { ada: f.guest.actsFor, noor: f.host.actsFor };
      const busy = yield* f.pause(flowSaves);
      const text = "@a: said -> @b.check";
      const replies = [yield* f.type(one, text), yield* f.type(two, text)];
      yield* busy.reached;
      yield* busy.release;
      const [won, lost] = yield* Effect.forEach(replies, (reply) =>
        reply._tag === "accepted"
          ? Effect.flatMap(f.mail(reply.position), ({ send }) => f.answered(send))
          : Effect.die(new Error(JSON.stringify(reply))),
      );
      expect(won!.since).toBeLessThan(lost!.since);
      expect(won!.result).toMatchObject({ _tag: "connected" });
      expect(lost!.result).toEqual({ _tag: "present", connection: won!.number });
      expect(yield* f.told(two, lost!.send)).toBe(`${person[one]} already connected ${text}`);
      t.line(one, a[0], "said", b[0], "check", won!.since);
      // The same work with another mapping or limit is not a second connection.
      for (const other of [
        text + " { commit: commit }",
        text + " max 2 then -> @b.note { why: commit }",
      ]) {
        const answer = yield* f.wire(two, other);
        expect(answer.result).toEqual({ _tag: "overlap", connection: won!.number });
        expect(yield* f.told(two, answer.send)).toBe(
          `not connected · already connected as ${text}, by ${person[one]}. That one stays.`,
        );
      }
      const pair = yield* f.wire(one, "@a: failed -> @b.pair { one: commit, two: commit }");
      expect(
        (yield* f.wire(two, "@a: failed -> @b.pair { two: commit, one: commit }")).result,
      ).toEqual({
        _tag: "present",
        connection: pair.number,
      });
      yield* t.say(two, a);
      expect((yield* t.drain()).sent).toBe(1);
      // The first one is removed while the room checks the next equal line. Nothing is there any more, so that one connects.
      const checking = yield* f.pause(flowSaves);
      const again = yield* f.type(two, text);
      if (again._tag !== "accepted") return yield* Effect.die(new Error("not accepted"));
      yield* checking.reached;
      const reading = yield* f.pause(flowReads);
      yield* checking.release;
      yield* reading.reached;
      yield* t.remove({ ...won!, at: won!.since });
      yield* reading.release;
      const { send } = yield* f.mail(again.position);
      const next = yield* f.answered(send);
      expect(next.result).toMatchObject({ _tag: "connected" });
      t.line(two, a[0], "said", b[0], "check", next.since);
      yield* t.say(one, a);
      expect((yield* t.drain()).sent).toBe(2);
      // The same words, about another process.
      yield* f.type("noor", "@b quit");
      const newer = [yield* f.renew("box", "b"), "b"] as const;
      yield* t.wire(one, a, newer);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L3 a removed connection stays removed, and only a new line starts another",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const who = draw.order ? "ada" : "noor";
      const text = "@a: said -> @b.check";
      const key = delivery("once");
      yield* t.say(who, a);
      const first = yield* f.wire(who, text, key);
      t.line(who, a[0], "said", b[0], "check", first.at);
      yield* t.say(who, a);
      expect((yield* t.drain()).sent).toBe(1);
      const heard = draw.word % 2 === 0;
      // A word it did not hear before it was removed is not sent either.
      if (heard) yield* t.say(who, a);
      yield* t.remove(first);
      const saved = yield* f.record;
      expect(yield* f.wire(who, text, key)).toEqual(first);
      yield* f.reopen;
      expect(yield* f.wire(who, text, key)).toEqual(first);
      expect(yield* f.record).toEqual(saved);
      yield* t.say(who, a);
      expect((yield* t.drain()).sent).toBe(1);
      const again = yield* t.wire(who, a, b);
      expect(again.number).toBeGreaterThan(first.number);
      expect(again.since).toBe(again.at);
      expect((yield* t.drain()).sent).toBe(1);
      yield* t.say(who, a);
      expect((yield* t.drain()).sent).toBe(2);
      // The host stops before the room knows it answered. The connection is removed before the line runs again.
      const row = yield* f.pause(flowAnswers);
      const lost = yield* f.type(who, "@a: said -> @b.note { why: commit }");
      if (lost._tag !== "accepted") return yield* Effect.die(new Error("not accepted"));
      yield* row.reached;
      const [{ number }] = (yield* f.answers).slice(-1) as [Answer];
      yield* f.close;
      yield* f.remove(number);
      yield* f.open;
      yield* t.say(who, a);
      expect((yield* t.drain()).sent).toBe(3);
      expect((yield* f.answers).filter((one) => one.since === lost.position)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

/** A source and two steps that hear it. `end` says that the room is done and used each id of its inbox once. */
const heard = Effect.fnUntraced(function* (draw: Parameters<typeof world>[0]) {
  const f = yield* world(draw);
  const t = track(f);
  const a = [yield* f.step("box", "a"), "a"] as const;
  const b = [yield* f.step("box", "b"), "b"] as const;
  const c = [yield* f.step("box", "c"), "c"] as const;
  const end = Effect.gen(function* () {
    yield* t.drain();
    const inbox = yield* read(f.ledger, InboxLedger.streamOf((yield* f.flow).name));
    expect(new Set(inbox.map((row) => row.id)).size).toBe(inbox.length);
  });
  return { f, t, a, b, c, end };
});

it.effect.prop(
  "L4 a room stopped at any place of taking a line in answers it once, with its own start",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, a, b, c, end } = yield* heard(draw);
      const cases = reach("line", "check", "row");
      const { id } = yield* f.flow;
      const spots = ["line", "check", "row"] as const;
      const turn = draw.word % 3;
      for (const spot of [...spots.slice(turn), ...spots.slice(0, turn)]) {
        const to = spot === "check" ? c : b;
        const input = spot === "row" ? "note" : "check";
        const line = yield* f.pause(flowSaves);
        const text =
          `@a: said -> @${to[1]}.${input}` + (input === "note" ? " { why: commit }" : "");
        const reply = yield* f.type("ada", text);
        if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
        yield* line.reached;
        if (spot !== "line") {
          const at = yield* f.pause(spot === "row" ? flowAnswers : flowReads);
          yield* line.release;
          yield* at.reached;
        }
        yield* t.say("noor", a);
        yield* f.reopen;
        const { send } = yield* f.mail(reply.position);
        const answer = yield* f.answered(send);
        expect(answer).toMatchObject({ since: reply.position, result: { _tag: "connected" } });
        t.line("ada", a[0], "said", to[0], input, reply.position);
        cases.hit(spot);
      }
      yield* end;
      expect((yield* f.flow).id).toBe(id);
      cases.all();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L4 a room stopped at any place of sending an event on sends it once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, a, b, c, end } = yield* heard(draw);
      const cases = reach("choice", "send");
      yield* t.wire("ada", a, b);
      yield* t.wire("ada", a, c);
      yield* t.wire("ada", a, b, "note");
      const { id } = yield* f.flow;
      for (const [spot, place] of [
        ["choice", "os/handoffs"],
        ["send", "os/sends"],
      ] as const) {
        yield* t.say("ada", a);
        const stop = yield* f.pause((stream, type) => stream === place && type !== "read");
        const { step } = yield* f.post({ _tag: "look" });
        yield* stop.reached;
        yield* f.reopen;
        yield* f.ended(step);
        yield* t.drain();
        cases.hit(spot);
      }
      yield* end;
      expect((yield* f.flow).id).toBe(id);
      cases.all();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L4 a source that speaks inside every read of the check, and says its last word there, is connected and heard",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, a, b, c, end } = yield* heard(draw);
      yield* t.wire("ada", a, b);
      yield* t.wire("ada", a, c);
      // A record of three lines is read in two pages, so the check has a fourth read to speak in.
      yield* t.wire("ada", a, b, "note");
      const line = yield* f.pause(flowSaves);
      const reply = yield* f.type("ada", "@a: done -> @b.check");
      if (reply._tag !== "accepted") return yield* Effect.die(new Error("not accepted"));
      yield* line.reached;
      let gate = yield* f.pause(flowReads);
      yield* line.release;
      for (const verb of ["say", "say", "say", "end"] as const) {
        yield* gate.reached;
        yield* t.say("noor", a, verb);
        if (verb === "end") break;
        const next = yield* f.pause(flowReads);
        yield* gate.release;
        gate = next;
      }
      yield* gate.release;
      const { send } = yield* f.mail(reply.position);
      expect((yield* f.answered(send)).result).toMatchObject({ _tag: "connected" });
      t.line("ada", a[0], "done", b[0], "check", reply.position);
      yield* end;
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L5 a new process under an old name takes no part in the old one's connection",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const c = [yield* f.step("box", "c"), "c"] as const;
      yield* t.wire("ada", a, b);
      yield* t.wire("noor", c, b, "note");
      yield* t.say("noor", a);
      yield* t.say("ada", c);
      expect((yield* t.drain()).sent).toBe(2);
      const newA = [yield* f.renew("box", "a"), "a"] as const;
      yield* t.say("ada", newA);
      if (draw.order) yield* f.reopen;
      expect((yield* t.drain()).sent).toBe(2);
      yield* t.wire("ada", newA, b);
      yield* t.say("ada", newA);
      expect((yield* t.drain()).sent).toBe(3);
      const newB = [yield* f.renew("box", "b"), "b"] as const;
      yield* t.say("noor", newA);
      yield* t.say("noor", c);
      // Both sends name the process that is gone. The new one hears nothing.
      for (let i = 0; i < 3; i++) yield* f.look();
      const [, , , ...last] = yield* f.sends;
      expect(last.map(({ to }) => to.id)).toEqual([b[0].id, b[0].id]);
      expect(last.every(({ decision }) => decision._tag !== "accepted")).toBe(true);
      yield* t.wire(draw.order ? "ada" : "noor", c, newB);
      yield* t.say("ada", c);
      yield* f.look();
      const got = yield* f.until(
        "a word at the new process",
        Effect.sync(() => f.heard.filter(({ child }) => child === newB[0].id).at(0)),
      );
      expect(got).toMatchObject({ input: "check", commit: "c6" });
      expect(f.heard.filter(({ child }) => child === newB[0].id)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L6 a break in use ends a contributor's connection for good, and only the one send of an event's sender",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const cases = reach("author", "pressed Enter", "before the answer", "sender");
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const c = [yield* f.step("box", "c"), "c"] as const;
      const d = [yield* f.step("box", "d"), "d"] as const;
      // Ada is the only author of one line, and stands first or second behind another.
      yield* t.wire("ada", a, b);
      yield* t.wire(draw.order ? "byAda" : "byNoor", a, b, "note");
      yield* t.wire("noor", a, c);
      yield* t.say("noor", a);
      yield* t.say("ada", a);
      expect(yield* t.drain()).toEqual({ sent: 6, refused: 0 });
      // Whatever was said and not heard before the break ends with it, and so does everything after.
      yield* t.say("noor", a);
      yield* t.say("ada", a);
      yield* t.lose;
      const back = draw.word % 2 === 0;
      if (back) yield* f.regain;
      if (draw.word % 3 === 0) yield* f.reopen;
      yield* t.say("noor", a);
      expect(yield* t.drain()).toEqual({ sent: 8, refused: 1 });
      cases.hit("author");
      cases.hit("pressed Enter");
      cases.hit("sender");
      if (!back) yield* f.regain;
      yield* t.say("ada", a);
      yield* t.say("noor", a);
      expect(yield* t.drain()).toEqual({ sent: 10, refused: 1 });
      // A line is a new choice. A break before the room answers it refuses that line.
      yield* t.wire("ada", a, d);
      const busy = yield* f.pause(flowSaves);
      const reply = yield* f.type("ada", "@a: said -> @d.note { why: commit }");
      if (reply._tag !== "accepted") return yield* Effect.die(new Error("not accepted"));
      yield* busy.reached;
      yield* t.lose;
      yield* f.regain;
      yield* busy.release;
      const { send } = yield* f.mail(reply.position);
      expect((yield* f.answered(send)).result).toEqual({ _tag: "refused", reason: "denied" });
      cases.hit("before the answer");
      yield* t.say("ada", a);
      expect(yield* t.drain()).toEqual({ sent: 11, refused: 1 });
      cases.all();
    }).pipe(Effect.scoped),
  depth,
);

// C1. Plants: give a timer's event no asker; take an event with no person behind it as allowed; or ask only whether its asker may use the room now.
for (const use of ["kept", "lost", "given back"] as const)
  for (const restart of [false, true])
    it.effect.prop(
      `C1 a timer's word goes on as the line's author and whoever asked for the timer, and is refused once where that is nobody or where their use broke (${use}${restart ? ", with a restart" : ""})`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const f = yield* world(draw);
          const t = track(f);
          // Each asker has a step, and each step a line of each author: every pair of them, for this use and this restart.
          const asked = [];
          for (const who of ["ada", "noor", "file"] as const)
            asked.push([who, [yield* f.step("box", who), who]] as const);
          const b = [yield* f.step("box", "b"), "b"] as const;
          const c = [yield* f.step("box", "c"), "c"] as const;
          const authors = [["ada", b] as const, ["noor", c] as const];
          for (const [, from] of asked)
            for (const [author, to] of draw.order ? authors : authors.toReversed())
              yield* t.wire(author, from, to);
          const turn = draw.word % asked.length;
          for (const [who, from] of [...asked.slice(turn), ...asked.slice(0, turn)])
            yield* t.later(who, from);
          if (use !== "kept") yield* t.lose;
          if (use === "given back") yield* f.regain;
          if (restart) yield* f.reopen;
          // While Ada keeps her use, her words and Noor's reach both ends. A break ends her lines, and her word on Noor's line.
          const kept = use === "kept";
          expect(yield* t.drain()).toEqual({ sent: kept ? 4 : 1, refused: 2 });
          for (const [, from] of asked) yield* t.say("noor", from);
          const after = { sent: kept ? 10 : 4, refused: 2 };
          expect(yield* t.drain()).toEqual(after);
          if (use === "lost") yield* f.regain;
          yield* f.reopen;
          expect(yield* t.drain()).toEqual(after);
        }).pipe(Effect.scoped),
      depth,
    );

it.effect.prop(
  "W1 while the room says nothing is left, one of the streams it names grows with everything that can change that",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const who = draw.order ? "ada" : "noor";
      const grows = Effect.fnUntraced(function* <A, E, R>(
        change: Effect.Effect<A, E, R>,
        said: string,
      ) {
        const { said: first, heads } = yield* f.peek();
        expect(first).toBe("nothing");
        const saved = yield* change;
        const next = yield* f.peek();
        expect([...heads].some(([name, revision]) => next.heads.get(name) !== revision)).toBe(true);
        expect(next.said).toBe(said);
        return saved;
      });
      const first = yield* grows(t.wire(who, a, b), "nothing");
      for (let i = 0; i <= draw.word % 2; i++) {
        yield* grows(t.say("noor", a), "work");
        yield* t.drain();
      }
      yield* grows(t.lose, "nothing");
      yield* grows(f.regain, "nothing");
      yield* grows(t.remove(first), "nothing");
      if (draw.order) yield* t.wire(who, a, b);
      // A word that no connection takes is no work, and a line for it starts with the next one.
      yield* t.say("noor", a, "fail");
      yield* grows(t.wire("noor", a, b, "check", "failed"), "nothing");
    }).pipe(Effect.scoped),
  depth,
);

for (const [how, watchers] of [
  ["asked by hand", 0],
  ["through the watch", 1],
] as const)
  it.effect.prop(
    `L7 a send waits for its own step alone, arrives once when that step is back, and is dropped when it is gone (${how})`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw, undefined, watchers);
        const t = track(f);
        const cases = reach(
          "alone",
          "behind one that stays away",
          "after two breaks",
          "gone",
          "stopping",
        );
        const a = [yield* f.step("box", "a"), "a"] as const;
        const b = [yield* f.step("box", "b"), "b"] as const;
        const c = [yield* f.step("box", "c"), "c"] as const;
        const d = [yield* f.step("box", "d"), "d"] as const;
        type Named = readonly [Step, string];
        const got = (step: Step) =>
          [...new Map(f.heard.map((one) => [one.child + one.id, one])).values()]
            .filter(({ child }) => child === step.id)
            .map(({ commit }) => commit);
        const receives = (step: Step, commits: string[]) =>
          f.until(
            "the words at " + step.name,
            Effect.sync(() => (got(step).length >= commits.length ? got(step) : undefined)),
          );
        // Words are numbered c0, c1 and so on. The room names its owed sends oldest first, so both orders are drawn.
        const [first, second] = draw.order ? [b, c] : [c, b];
        yield* t.wire("ada", a, first);
        yield* f.away(first[0]);
        yield* t.say("ada", a);
        expect(yield* f.watched()).toBe("blocked");
        expect(yield* f.peek()).toMatchObject({ blocked: "owed " + first[0].id });
        expect(yield* f.sends).toEqual([]);
        yield* f.back(first[0]);
        if (draw.word % 2) yield* f.reopen;
        // Nothing else happens. The watcher asks again, and the send goes out.
        expect(yield* f.watched()).toBe("nothing");
        expect(yield* receives(first[0], ["c0"])).toEqual(["c0"]);
        cases.hit("alone");
        // Three steps, two of them away. Each one waits for itself.
        yield* t.wire("noor", a, second);
        yield* t.wire("ada", a, d);
        yield* f.away(first[0]);
        yield* f.away(second[0]);
        yield* t.say("noor", a);
        expect(yield* f.watched()).toBe("blocked");
        expect(yield* receives(d[0], ["c1"])).toEqual(["c1"]);
        yield* f.back(second[0]);
        expect(yield* f.watched()).toBe("blocked");
        expect(yield* receives(second[0], ["c1"])).toEqual(["c1"]);
        expect(got(first[0])).toEqual(["c0"]);
        cases.hit("behind one that stays away");
        // It breaks off once more before the room could look, and another word comes.
        yield* f.back(first[0]);
        const { news } = yield* f.peek();
        expect(news).toBeDefined();
        yield* f.away(first[0]);
        yield* t.say("ada", a);
        expect(yield* f.watched()).toBe("blocked");
        yield* f.back(first[0]);
        expect((yield* f.peek()).news).not.toBe(news);
        expect(yield* f.watched()).toBe("nothing");
        expect(yield* receives(first[0], ["c0", "c1", "c2"])).toEqual(["c0", "c1", "c2"]);
        cases.hit("after two breaks");
        // No life follows. The send is refused once, the room has nothing left to ask, and a line to that step is refused.
        yield* f.away(second[0]);
        yield* t.say("ada", a);
        expect(yield* f.watched()).toBe("blocked");
        yield* f.over(second[0]);
        expect(yield* f.watched()).toBe("nothing");
        const refused = (yield* f.sends).filter(({ decision }) => decision._tag === "refused");
        expect(refused.map(({ to }) => to.id)).toEqual([second[0].id]);
        expect(yield* receives(first[0], ["", "", "", ""])).toHaveLength(4);
        const late = yield* f.type("noor", `@a: said -> @${second[1]}.note { why: commit }`);
        expect(late._tag).toBe("refused");
        const slip = Effect.fnUntraced(function* (from: Named, to: Named) {
          const { send } = yield* f.post({
            _tag: "edge",
            from: { actor: from[1], id: from[0].id, event: "failed" },
            to: { _tag: "send", actor: to[1], id: to[0].id, input: "check" },
          });
          return (yield* f.answered(send)).result;
        });
        expect(yield* slip(a, second)).toEqual({ _tag: "refused", reason: "NoProcess" });
        expect(got(second[0])).toEqual(["c1", "c2"]);
        cases.hit("gone");
        // A step that somebody is stopping takes nothing more, and nothing new may start with it.
        yield* f.away(d[0]);
        yield* t.say("noor", a);
        expect(yield* f.watched()).toBe("blocked");
        yield* f.stopping(d[0]);
        expect(yield* f.watched()).toBe("nothing");
        const stopped = yield* f.type("noor", "@a: failed -> @d.check");
        expect(stopped._tag).toBe("refused");
        expect(yield* slip(a, d)).toEqual({ _tag: "refused", reason: "NoProcess" });
        expect(yield* receives(first[0], ["", "", "", "", ""])).toHaveLength(5);
        expect(got(d[0])).toEqual(["c1", "c2", "c3"]);
        // What a source said before it is stopped still arrives.
        yield* t.say("ada", a);
        yield* f.stopping(a[0]);
        expect(yield* slip(a, first)).toEqual({ _tag: "refused", reason: "ended" });
        expect(yield* f.watched()).toBe("nothing");
        expect(yield* receives(first[0], ["", "", "", "", "", ""])).toHaveLength(6);
        cases.hit("stopping");
        cases.all();
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "L23 the answer to a line reaches its sender once, also when the prompt looked many times before the room gave it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      yield* f.step("box", "a");
      yield* f.step("box", "b");
      const text = "@a: said -> @b.check";
      const later = [
        [text, `connected ${text} · starts with the next said`],
        [text + " { commit: commit }", `not connected · already connected as ${text}, by `],
      ] as const;
      for (const [line, answer] of later) {
        const busy = yield* f.pause((stream, type) => flowSaves(stream) && type !== "read");
        const reply = yield* f.type("ada", line);
        if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
        yield* busy.reached;
        const { send } = yield* f.mail(reply.position);
        const look = yield* f.listen("ada", send);
        for (let i = 0; i <= draw.word % 3; i++) expect(yield* look).toBeUndefined();
        yield* busy.release;
        yield* f.answered(send);
        expect(yield* look).toContain(answer);
        expect(yield* yield* f.listen("ada", send)).toContain(answer);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: work out the source's output when a typed line is checked, or when the room looks for a word.
it.effect.prop(
  "L24 a room answers a line and passes each later word on once while what the source shows never ends, and runs none of it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const a = [yield* f.step("mirror", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const who = draw.order ? "ada" : "noor";
      // The source has worked out its own output by now.
      f.output.stuck = true;
      const wiring = yield* Effect.forkChild(t.wire(who, a, b));
      yield* f.until(
        "the answer to the line",
        Effect.sync(() => wiring.pollUnsafe()),
      );
      yield* Fiber.join(wiring);
      expect(f.output.begun).toBe(0);
      yield* t.say(who, a);
      // The source itself works out its output once after its word.
      yield* f.until(
        "the source's own output",
        Effect.sync(() => f.output.begun || undefined),
      );
      expect((yield* t.drain()).sent).toBe(1);
      expect((yield* t.drain()).sent).toBe(1);
      expect(f.output.begun).toBe(1);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: hide only the sends that a prompt made; hide only ids that begin with `edge-`; hide only a second send with one id.
it.effect.prop(
  "L26 the room says of no send of a line that it went well, however many sends the line becomes: a script's start, two connections, the same line twice",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      /** Every send of the line with this id, once all of them went well. */
      const settled = (line: string, count: number) =>
        f.until(
          count + " good results of " + line,
          Effect.gen(function* () {
            yield* f.watched();
            const all = (yield* f.seen("noor")).filter(
              ({ send: { local } }) => local === line || local.endsWith(":" + line),
            );
            return all.length >= count && all.every(({ outcome }) => outcome?._tag === "answered")
              ? all.map(({ send: { local } }) => local)
              : undefined;
          }),
        );
      const say = Effect.fnUntraced(function* (line: string) {
        const reply = yield* f.type("noor", line);
        if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
        return (yield* read(f.ledger, "os/sends")).at(-1)!.body;
      });
      const idOf = (body: unknown) =>
        Schema.decodeUnknownSync(Schema.Struct({ send: Schema.Struct({ local: Schema.String }) }))(
          body,
        ).send.local;
      for (const alias of ["a", "b", "c"]) yield* f.step("box", alias);
      yield* f.wire("noor", "@a: said -> @b.pass");
      yield* f.wire("noor", "@b: said -> @c.check");
      const script = yield* f.step("relay", "r");
      const start = (yield* f.seen("noor")).find(({ to }) => to.id === script.id)!.send.local;
      // The room passes the start on to the script under the id of the line.
      expect(yield* settled(start, 2)).toEqual([start, start]);
      const input = idOf(yield* say("@a say --commit c1"));
      const passed = yield* settled(input, 3);
      expect(passed).toHaveLength(3);
      expect(passed.filter((local) => local.startsWith("edge-"))).toHaveLength(2);
      const twice = [
        idOf(yield* say("@c check --commit same")),
        idOf(yield* say("@c check --commit same")),
      ];
      expect(new Set(twice).size).toBe(2);
      for (const line of twice) expect(yield* settled(line, 1)).toEqual([line]);
      const { told, requests } = yield* f.own("noor");
      expect(told).toEqual([]);
      for (const line of [start, input, ...twice]) expect(requests).toContain(line);
      expect(new Set(requests).size).toBeGreaterThanOrEqual(4);
    }).pipe(Effect.scoped),
  depth,
);
