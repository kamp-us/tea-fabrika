/** Does what a copy holds in memory agree with what a restart reads, by the records and by the snapshot? */
import { it } from "@effect/vitest";
import { Effect, JsonPatch, Schema } from "effect";
import { expect } from "vitest";
import { Journal, State, Step, Store } from "../../../candidates/record/state/index.ts";
import { life } from "../kit.ts";

const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const keys = ["a", "", "a/b", "~1", "~0", "0", "-", "v", "__proto__", "constructor", "é"];
const draw = (next: () => number, depth = 0): Schema.Json => {
  const pick = Math.floor(next() * (depth > 3 ? 5 : 8));
  if (pick < 5) return [null, true, Math.floor(next() * 5) - 2, "s" + Math.floor(next() * 3), 1.5][pick]!;
  const size = Math.floor(next() * 5);
  if (pick === 5) return Array.from({ length: size }, () => draw(next, depth + 1));
  return JSON.parse(`{${Array.from({ length: size }, () => `${JSON.stringify(keys[Math.floor(next() * keys.length)])}:${JSON.stringify(draw(next, depth + 1))}`).join()}}`);
};

it("Effect's JsonPatch, on which every replay stands: apply(get(a, b), a) is b, for drawn values", () => {
  const next = random(7);
  const bad: Array<string> = [];
  for (let n = 0; n < 20_000; n++) {
    const [a, b] = [draw(next), draw(next)];
    let got: unknown;
    try {
      got = JsonPatch.apply(JSON.parse(JSON.stringify(JsonPatch.get(a, b))), a);
    } catch (error) {
      got = String(error);
    }
    const same = (x: any, y: any): boolean =>
      x === y || (typeof x === "object" && typeof y === "object" && x !== null && y !== null && Array.isArray(x) === Array.isArray(y) &&
        Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((key) => Object.hasOwn(y, key) && same(Object.getOwnPropertyDescriptor(x, key)!.value, Object.getOwnPropertyDescriptor(y, key)!.value)));
    if (!same(got, b)) bad.push(JSON.stringify([a, b, got]));
  }
  const proto = bad.filter((each) => each.includes("__proto__"));
  console.log(`patches: ${bad.length} of 20000 part, ${proto.length} of them with a "__proto__" key`, bad.filter((each) => !proto.includes(each)).slice(0, 3), proto.slice(0, 1));
  expect(bad.length - proto.length).toBe(0);
});

it.effect("drawn steps, with undo by hand, on many states: memory, a replay and a snapshot agree", () =>
  Effect.gen(function* () {
    const one = State.make("one", { schema: Schema.Json, defaultValue: () => null });
    const many = State.family("many", { schema: Schema.Json });
    const states = [one, many] as const;
    for (let seed = 1; seed <= 150; seed++) {
      const next = random(seed);
      const see = (journal: Journal.Journal<any>) => journal.query(Effect.all([State.get(one), State.entries(many), Effect.map(Step.history, (all) => all.map(({ seq, writes }) => [seq, writes.map(({ now, state, was }) => [state, was, now])]))]));
      const seen: Array<unknown> = [];
      for (const snapshotEvery of [1, 1_000_000]) {
        const disk = new Store.Disk();
        const again = random(seed);
        for (let start = 0; start < 4; start++)
          yield* life(disk, Effect.gen(function* () {
            const journal = yield* Journal.open("j", { states, settings: { snapshotEvery, remember: 20 } });
            if (start > 0) expect(yield* see(journal)).toEqual(seen.at(-1));
            for (let n = 0; n < 6; n++)
              yield* journal.step(Effect.gen(function* () {
                const dice = again();
                const key = `k${Math.floor(again() * 3)}`;
                if (dice < 0.3) yield* State.set(one, draw(again));
                else if (dice < 0.7) yield* State.set(many(key), draw(again));
                else if (dice < 0.8) yield* State.remove(many(key));
                else {
                  const past = (yield* Step.history).at(-1 - Math.floor(again() * 2));
                  yield* Effect.ignore(Step.attempt(Effect.forEach([...(past?.writes ?? [])].reverse(), Step.revert)));
                }
              }));
            seen.push(yield* see(journal));
          }));
      }
      expect(seen.slice(0, 4)).toEqual(seen.slice(4));
      void next;
    }
  }), 60_000);
