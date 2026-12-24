/**
 * The laws a `Store` must keep, each as an effect that fails when one is broken. They need no test runner, so whoever
 * writes a store can run them anywhere: `Effect.runPromise(laws(openTwice))`.
 */
import { Effect, Schema } from "effect";
import type { Store } from "./Store.ts";

export class LawBroken extends Schema.TaggedError<LawBroken>()("LawBroken", { law: Schema.String, message: Schema.String }) {}

/** `one` and `two` are two handles on the same storage, as two live copies would have. */
export const laws = (one: Store["Service"], two: Store["Service"]) => {
  const expect = (law: string, got: unknown, want: unknown) =>
    JSON.stringify(got) === JSON.stringify(want)
      ? Effect.void
      : Effect.fail(new LawBroken({ law, message: `got ${JSON.stringify(got)}, and not ${JSON.stringify(want)}` }));
  const entry = (seq: number, id?: string, text = `${seq}`) => ({ seq, id, text });
  return Effect.gen(function* () {
    let law = "an append is there for everybody, in order, and in pages";
    for (const seq of [1, 2, 3]) yield* expect(law, yield* one.append("a", entry(seq, `m${seq}`)), true);
    yield* expect(law, yield* two.read("a", 0, 10), ["1", "2", "3"]);
    yield* expect(law, [yield* two.read("a", 1, 1), yield* two.read("a", 3, 10), yield* two.read("none", 0, 10)], [["2"], [], []]);

    law = "a place that is taken is refused, and what stands there stays";
    yield* expect(law, yield* two.append("a", entry(3, "m9", "other")), false);
    yield* expect(law, [yield* one.read("a", 2, 10), yield* one.find("a", "m9")], [["3"], undefined]);

    law = "an id that was used is refused, at any place";
    yield* expect(law, yield* two.append("a", entry(4, "m1", "other")), false);
    yield* expect(law, [yield* one.read("a", 3, 10), yield* one.find("a", "m1")], [[], "1"]);

    law = "journals do not meet, whatever is in their names";
    yield* expect(law, yield* one.append("a/b", entry(1, "c")), true);
    yield* expect(law, yield* one.append("a", entry(4, "b/c")), true);
    yield* expect(law, [yield* two.find("a", "c"), yield* two.find("a/b", "b/c"), yield* two.find("a/b", "c")], [undefined, undefined, "1"]);

    law = "of many at once for one place, one is kept";
    const race = yield* Effect.forEach(
      Array.from({ length: 20 }, (_, n) => n),
      (n) => (n % 2 === 0 ? one : two).append("race", entry(1, `r${n}`, `${n}`)),
      { concurrency: "unbounded" },
    );
    yield* expect(law, [race.filter((kept) => kept).length, yield* one.read("race", 0, 10)], [1, [`${race.indexOf(true)}`]]);

    law = "text comes back as it was given";
    const text = JSON.stringify({ v: "tea \u0000 ' \" \n é 茶 🍵", n: 1e21 });
    yield* expect(law, yield* one.append("text ' ?", entry(1, "' OR 1=1 --", text)), true);
    yield* expect(law, [yield* two.read("text ' ?", 0, 1), yield* two.find("text ' ?", "' OR 1=1 --")], [[text], text]);

    law = "a later snapshot stands, and an earlier one never takes its place";
    yield* expect(law, yield* one.loadSnapshot("a"), undefined);
    yield* one.saveSnapshot("a", 2, "two");
    yield* two.saveSnapshot("a", 4, "four");
    yield* one.saveSnapshot("a", 3, "three");
    yield* expect(law, [yield* one.loadSnapshot("a"), yield* two.loadSnapshot("a"), yield* one.loadSnapshot("a/b")], ["four", "four", undefined]);
  });
};
