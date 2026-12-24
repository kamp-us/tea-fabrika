import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Arbitrary, Effect, Schema, Stream } from "effect";

import {
  flowAnswers,
  flowSaves,
  reach,
  type Step,
  track,
  type World,
  world,
} from "./Connections.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Named = readonly [Step, string];
const named = Effect.fnUntraced(function* <const N extends string>(f: World, name: N) {
  return [yield* f.step("box", name), name] as const;
});
/** How many rows each stream of the whole Ledger holds. */
const sizes = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const all: Record<string, number> = {};
  for (const name of yield* Stream.runCollect(ledger.streams("")))
    all[name] = (yield* read(ledger, name)).length;
  return all;
});
/** What one step heard, in order, each message once. */
const got = (f: World, [step]: Named) =>
  [...new Map(f.heard.map((one) => [one.child + one.id, one])).values()]
    .filter(({ child }) => child === step.id)
    .map(({ commit }) => commit);
/** The flow is about to save a step of its own. The watch reads the same journal. */
const turns = (stream: string, type: string) => flowSaves(stream) && type !== "read";
const wait = (f: World, what: string, done: () => boolean) =>
  f.until(
    what,
    Effect.sync(() => done() || undefined),
  );

it.effect(
  "L18 a thousand rounds of two rooms in which nothing happens add no row to any stream",
  () =>
    Effect.gen(function* () {
      const f = yield* world({ id: 1, word: 1, order: true }, undefined, 1);
      const rooms: { readonly a: Named; readonly b: Named }[] = [];
      for (const first of [true, false]) {
        if (!first) yield* f.second;
        const [a, b] = [yield* named(f, "a"), yield* named(f, "b")];
        yield* f.wire("ada", "@a: said -> @b.check");
        yield* f.type("noor", "@a say --commit early");
        yield* f.rest(3);
        yield* wait(f, "the word before", () => got(f, b).includes("early"));
        rooms.push({ a, b });
      }
      yield* f.rest(5);
      const before = yield* sizes(f.ledger);
      const reads = f.reads();
      for (let part = 0; part < 10; part++) {
        yield* f.rest(100);
        expect(yield* sizes(f.ledger)).toEqual(before);
      }
      // Every round of every room looked where its streams end.
      expect(f.reads() - reads).toBeGreaterThanOrEqual(2000);
      // After all that the room still hears its source.
      yield* f.type("noor", "@a say --commit late");
      yield* f.rest(2);
      yield* wait(f, "a word after it", () => got(f, rooms[1]!.b).includes("late"));
    }).pipe(Effect.scoped),
);

const gaps = ["none", "line", "answer", "word", "ask", "choice", "send", "busy"] as const;
for (const gap of gaps)
  it.effect.prop(
    `L19 a typed line hears the next word of its source once, with nobody asking for a look, wherever its host stops and however many hosts watch (${gap})`,
    {
      ...draws,
      watchers: Arbitrary.schema(Schema.Literals([1, 2])),
    },
    ({ watchers, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* world(draw, undefined, watchers);
        const t = track(f);
        const a = yield* named(f, "a");
        const b = yield* named(f, "b");
        // A person cannot ask a room for a look.
        const forged = yield* Effect.result(f.submit({ _tag: "look" }));
        expect(forged).toMatchObject({ _tag: "Success", success: { _tag: "refused" } });
        yield* t.say("ada", a);
        const early = (gap === "line" || gap === "answer") && {
          line: yield* f.pause(gap === "line" ? turns : flowAnswers),
        };
        const reply = yield* f.type("ada", "@a: said -> @b.check");
        if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
        if (early) {
          yield* early.line.reached;
          yield* f.reopen;
        }
        const { send } = yield* f.mail(reply.position);
        expect((yield* f.answered(send)).result).toMatchObject({ _tag: "connected" });
        yield* f.rest(2);
        expect(yield* f.asked).toEqual([]);
        // The typed word is the first send from here on, the question to the room the second, and what the room sends the third.
        const place = {
          ask: ["os/sends", 2],
          choice: ["os/handoffs", 1],
          send: ["os/sends", 3],
        } as const;
        let nth = 0;
        const stop =
          gap === "ask" || gap === "choice" || gap === "send"
            ? yield* f.pause(
                (stream, type) =>
                  stream === place[gap][0] && type !== "read" && ++nth === place[gap][1],
              )
            : undefined;
        const busy = gap === "busy" ? yield* f.pause(turns) : undefined;
        yield* t.say("noor", a);
        if (busy) {
          // The room is slow to begin, and every host looks again meanwhile.
          yield* f.rest(1);
          yield* busy.reached;
          yield* f.rest(3);
          yield* busy.release;
        }
        if (stop) {
          yield* f.rest(1);
          yield* stop.reached;
        }
        if (stop || gap === "word") yield* f.reopen;
        yield* f.rest(3);
        yield* wait(f, "the word", () => got(f, b).length > 0);
        yield* f.rest(3);
        expect(got(f, b)).toEqual(["c1"]);
        expect(yield* f.watched()).toBe("nothing");
        // One word is one question, whoever asked it. It is nobody's own send.
        expect(yield* f.asked).toHaveLength(1);
        for (const who of ["ada", "noor"] as const)
          expect((yield* f.seen(who)).filter(({ send, to }) => send.issuer === to.id)).toEqual([]);
        yield* t.say("ada", a);
        yield* f.rest(2);
        yield* wait(f, "the next word", () => got(f, b).length > 1);
        expect(got(f, b)).toEqual(["c1", "c2"]);
      }).pipe(Effect.scoped),
    depth,
  );

for (const when of ["before the question", "while it waits", "during the turn"] as const)
  it.effect.prop(
    `L20 whoever loses use, the room asks in the name of somebody who has it, and with nobody left it stays quiet (${when})`,
    { ...draws, others: Arbitrary.schema(Schema.Boolean) },
    ({ others, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* world(draw, undefined, 1);
        const t = track(f);
        const cases = reach("the word", "the refusal", others ? "somebody else" : "nobody");
        const a = yield* named(f, "a");
        const b = yield* named(f, "b");
        const c = yield* named(f, "c");
        const refused = Effect.map(f.sends, (rows) =>
          rows.flatMap(({ to, decision }) => (decision._tag === "accepted" ? [] : [to.id])),
        );
        // Ada's line is the older one, so the room asks in her name first.
        yield* t.wire("ada", a, b);
        if (others) yield* t.wire("noor", a, c);
        yield* f.rest(2);
        const turn = when === "before the question" ? undefined : yield* f.pause(turns);
        if (when === "while it waits" && turn) {
          // The room is busy with another line, so the question in Ada's name waits behind it.
          yield* f.type("noor", "box as z");
          yield* turn.reached;
        }
        // The clock stands still for this word, so nobody looks before Ada loses use.
        yield* t.say("noor", a, "say", when === "before the question");
        if (turn) {
          yield* f.rest(1);
          yield* turn.reached;
          // The flow may stand still for the other line already, and the host signs its question in real time.
          yield* f.until(
            "the question",
            Effect.map(f.asked, (all) => all.length || undefined),
            true,
          );
          expect(yield* f.asked).toHaveLength(1);
        }
        yield* f.lose;
        if (turn) yield* turn.release;
        yield* f.rest(4);
        expect(yield* read(f.ledger, "os/refusals")).toHaveLength(
          when === "before the question" ? 0 : 1,
        );
        if (others) {
          yield* wait(f, "the word of the other line", () => got(f, c).length > 0);
          expect(got(f, c)).toEqual(["c0"]);
        }
        expect(yield* f.watched()).toBe("nothing");
        expect(got(f, b)).toEqual([]);
        cases.hit("the word");
        // A send that waits for its step, for Ada alone, who loses use before the step is back.
        yield* f.regain;
        yield* t.wire("ada", a, b, "note");
        yield* f.away(b[0]);
        yield* t.say("ada", a);
        expect(yield* f.watched()).toBe("blocked");
        yield* f.lose;
        yield* f.back(b[0]);
        const asked = (yield* f.asked).length;
        if (others) {
          expect(yield* f.watched()).toBe("nothing");
          expect(yield* refused).toEqual([b[0].id]);
          const { metadata } = (yield* f.asked).at(-1)!;
          expect(metadata.identity).toMatchObject({ senders: f.people.noor });
          cases.hit("somebody else");
        } else {
          // Nobody is left who may ask. The room keeps the send, and saves nothing while it waits.
          expect(yield* f.watched()).toBe("nothing");
          const still = yield* sizes(f.ledger);
          yield* f.rest(30);
          expect(yield* sizes(f.ledger)).toEqual(still);
          expect(yield* refused).toEqual([]);
          yield* f.regain;
          yield* f.rest(3);
          expect(yield* f.watched()).toBe("nothing");
          expect(yield* refused).toEqual([b[0].id]);
          cases.hit("nobody");
        }
        expect((yield* f.asked).length).toBe(asked + 1);
        expect(got(f, b)).toEqual([]);
        cases.hit("the refusal");
        cases.all();
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "L21 a paused room is asked nothing and saves nothing, and hears its news once it goes on",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, undefined, 1);
      const t = track(f);
      const a = yield* named(f, "a");
      const b = yield* named(f, "b");
      yield* t.wire("ada", a, b);
      yield* f.rest(2);
      // A paused room holds its steps too, so what it has to hear was said before. The clock stands still, so nobody asks before the pause.
      for (let i = 0; i <= draw.word % 3; i++)
        yield* t.say(draw.order ? "ada" : "noor", a, "say", true);
      yield* f.hold("pause");
      expect((yield* f.peek()).said).toBe("work");
      const paused = yield* sizes(f.ledger);
      yield* f.rest(20);
      expect(yield* sizes(f.ledger)).toEqual(paused);
      if (draw.id % 2) {
        yield* f.reopen;
        yield* f.rest(5);
      }
      expect(yield* f.asked).toEqual([]);
      yield* f.hold("resume");
      yield* f.rest(5);
      expect(yield* f.watched()).toBe("nothing");
      const words = Array.from({ length: 1 + (draw.word % 3) }, (_, i) => "c" + i);
      yield* wait(f, "the words of the pause", () => got(f, b).length >= words.length);
      expect(got(f, b)).toEqual(words);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L22 a room whose flow used up its restarts hears its connections again once it comes back by itself",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, undefined, 1);
      const t = track(f);
      const a = yield* named(f, "a");
      const b = yield* named(f, "b");
      yield* t.wire("ada", a, b);
      yield* f.rest(2);
      f.fault.flow = true;
      yield* f.type("noor", "box as trip");
      const down = (count: number) =>
        f.until(
          "the flow down",
          Effect.map(read(f.ledger, "os/restarts"), (all) => all.length >= count || undefined),
        );
      yield* down(1);
      yield* f.rest(1);
      // Its first new life breaks too. The next one comes after five minutes, and the watch passes it many times before that.
      yield* down(2);
      yield* t.say(draw.order ? "ada" : "noor", a);
      yield* f.rest(5);
      expect(yield* f.asked).toEqual([]);
      f.fault.flow = false;
      yield* f.rest(30);
      yield* wait(f, "the word", () => got(f, b).length > 0);
      expect(got(f, b)).toEqual(["c0"]);
      expect(yield* f.watched()).toBe("nothing");
    }).pipe(Effect.scoped),
  depth,
);

for (const how of ["it is busy with its next word", "the host lost its program"] as const)
  it.effect.prop(
    `L24 a source that cannot be read between the question and the look loses no word, stops no other line and is not asked about without end (${how})`,
    {
      ...draws,
      watchers: Arbitrary.schema(Schema.Literals([1, 2])),
      /** For each time the source goes away, whether the other line hears a word meanwhile. That word saves the room's state. */
      first: Arbitrary.array(Arbitrary.schema(Schema.Boolean), { maxLength: 2 }),
    },
    ({ watchers, first, ...draw }) =>
      Effect.gen(function* () {
        const busy = how === "it is busy with its next word";
        const f = yield* world(draw, undefined, watchers);
        const a = [yield* f.step(busy ? "box" : "relay", "a"), "a"] as const;
        const b = yield* named(f, "b");
        const other = yield* named(f, "other");
        const c = yield* named(f, "c");
        const lines = [
          busy ? "@a: said -> @b.check" : "@a: told -> @b.note { why: commit }",
          "@other: said -> @c.check",
        ];
        for (const line of draw.order ? lines : lines.toReversed()) yield* f.wire("ada", line);
        yield* f.rest(2);
        const words: string[] = [];
        const others: string[] = [];
        const say = Effect.fnUntraced(function* (from: Named, verb: string, said: string[]) {
          said.push(`${from[1]}${said.length}`);
          yield* f.type("noor", `@${from[1]} ${verb} --commit ${said.at(-1)}`);
          yield* f.events(from[0], said.length);
        });
        const refused = Effect.map(read(f.ledger, "os/refusals"), (all) => all.length);
        const journal = `journal/${a[0].name}#${a[0].id}`;
        let back: Effect.Effect<unknown> = Effect.void;
        // When nothing else saves the room's state, only a new question can bring the word. That is always so the last time a busy source is
        // away.
        const times = busy ? [...first, false] : [first.includes(true)];
        for (const meanwhile of times) {
          const turn = yield* f.pause(turns);
          // A busy source is back only now, so the same word is asked about again and is cut off again.
          yield* back;
          if (!busy || !words.length) yield* say(a, busy ? "say" : "go", words);
          yield* f.rest(1);
          yield* turn.reached;
          const { news } = yield* f.peek();
          expect(news).toBeDefined();
          if (busy) {
            let nth = 0;
            const held = yield* f.pause(
              (stream, type) => stream === journal && type === "applied" && ++nth === 2,
            );
            yield* say(a, "say", words);
            yield* held.reached;
            yield* turn.release;
            back = held.release;
          } else yield* f.without("relay");
          yield* f.rest(3);
          expect((yield* f.peek()).said).toBe("blocked");
          // While the source stays away nobody asks, however long it takes.
          const still = yield* sizes(f.ledger);
          yield* f.rest(20);
          expect(yield* sizes(f.ledger)).toEqual(still);
          if (meanwhile) {
            yield* say(other, "say", others);
            yield* f.rest(2);
            yield* wait(f, "the other line's word", () => got(f, c).length === others.length);
          }
          if (busy) continue;
          yield* f.without();
          yield* f.rest(3);
          yield* wait(f, "the word once its source is back", () =>
            got(f, b).includes(words.at(-1)!),
          );
        }
        yield* back;
        yield* f.rest(5);
        yield* wait(f, "every word of the source", () => got(f, b).length >= words.length);
        yield* say(other, "say", others);
        yield* f.rest(2);
        yield* wait(f, "the other line's last word", () => got(f, c).length >= others.length);
        expect(yield* f.watched()).toBe("nothing");
        const done = yield* sizes(f.ledger);
        yield* f.rest(20);
        expect(yield* sizes(f.ledger)).toEqual(done);
        expect(got(f, b)).toEqual(words);
        expect(got(f, c)).toEqual(others);
        // Each word is one question, and each time the source went away is at most one more.
        expect(yield* refused).toBeLessThanOrEqual(times.length);
        expect((yield* f.asked).length).toBeLessThanOrEqual(
          words.length + others.length + times.length,
        );
      }).pipe(Effect.scoped),
    depth,
  );
