import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { hears, soon, type World, world } from "./Connections.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const boxes = Effect.fnUntraced(function* (f: World, names: readonly string[]) {
  const steps = [];
  for (const name of names) steps.push(yield* f.step("box", name));
  return steps;
});
/** How often the room sent to each of these steps. */
const sent = (f: World, steps: readonly { readonly id: string }[]) =>
  Effect.map(f.sends, (all) => steps.map(({ id }) => all.filter(({ to }) => to.id === id).length));

// Plant: sleep the whole recheck between two looks.
it.effect.prop(
  "L31 a word crosses one connection in under a second, also right after the last one crossed, which is just after a look",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, undefined, 1);
      const [, b] = yield* boxes(f, ["a", "b"]);
      yield* f.wire("ada", "@a: said -> @b.check");
      const words = ["w1", "w2", "w3"];
      for (const [i, word] of words.entries()) {
        yield* f.type("noor", "@a say --commit " + word);
        yield* hears(f, b!, words.slice(0, i + 1), 1000);
      }
      yield* f.rest(3);
      expect(yield* sent(f, [b!])).toEqual([3]);
      expect(yield* f.asked).toHaveLength(3);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L32 a word crosses a chain of two connections in under two seconds, once each",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, undefined, 1);
      const [, b, c] = yield* boxes(f, ["a", "b", "c"]);
      yield* f.wire("ada", "@a: said -> @b.pass");
      yield* f.wire("ada", "@b: said -> @c.check");
      for (const words of [["w1"], ["w1", "w2"]]) {
        yield* f.type("noor", "@a say --commit " + words.at(-1));
        yield* hears(f, c!, words, 2000);
      }
      yield* f.rest(3);
      expect(yield* sent(f, [b!, c!])).toEqual([2, 2]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L33 a step that is busy hears the words of that time in order and once, in under a second after it is free",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, undefined, 1);
      const [, b] = yield* boxes(f, ["a", "b"]);
      yield* f.wire("ada", "@a: said -> @b.check");
      const busy = yield* f.pause(
        (stream, type) => stream.startsWith(`journal/${b!.name}#`) && type !== "read",
      );
      yield* f.type("noor", "@b check --commit own");
      yield* busy.reached;
      for (const word of ["w1", "w2"]) yield* f.type("noor", "@a say --commit " + word);
      // The room does not wait for the step. Both words are in its inbox while it is busy.
      yield* soon(
        "the send of both",
        Effect.map(sent(f, [b!]), ([count]) => count === 2),
        2000,
      );
      yield* busy.release;
      yield* hears(f, b!, ["own", "w1", "w2"], 1000);
      yield* f.rest(3);
      expect(yield* sent(f, [b!])).toEqual([2]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: wait only for the streams that were known before the first look, and a room that just opened is deaf for a recheck.
it.effect.prop(
  "L34 a room and its steps that were opened again hear the next word in under a second",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, undefined, 1);
      const [a, b] = yield* boxes(f, ["a", "b"]);
      yield* f.wire("ada", "@a: said -> @b.check");
      for (const words of [["w1"], ["w1", "w2"], ["w1", "w2", "w3"]]) {
        yield* f.reopen;
        yield* f.type("noor", "@a say --commit " + words.at(-1));
        yield* f.events(a!, words.length, true);
        yield* hears(f, b!, words, 1000);
      }
      yield* f.rest(3);
      expect(yield* sent(f, [b!])).toEqual([3]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L35 a line that comes twice, and two hosts that wake for one word, bring it once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, undefined, 2);
      const [, b] = yield* boxes(f, ["a", "b"]);
      yield* f.wire("ada", "@a: said -> @b.check");
      const key = delivery("twice" + draw.id);
      yield* f.type("noor", "@a say --commit w1", key);
      yield* hears(f, b!, ["w1"], 1000);
      yield* f.type("noor", "@a say --commit w1", key);
      yield* f.type("noor", "@a say --commit w2");
      yield* hears(f, b!, ["w1", "w2"], 1000);
      yield* f.rest(3);
      expect(yield* sent(f, [b!])).toEqual([2]);
      expect(yield* f.asked).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);
