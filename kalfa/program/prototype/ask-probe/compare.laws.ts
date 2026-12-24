// Runs once per form, after every form has run `probe.laws.ts`. C1 holds what the forms did against today's. C2 opens the journals the other
// forms left at each cut, old by new and new by old.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  ended,
  FORM,
  FORMS,
  NAMES,
  open,
  readFrom,
  refill,
  run,
  saved,
  textOf,
  world,
  write,
} from "./desk.ts";

const seenBy = (form: string) => readFrom("seen", form) as Record<string, any>;
/** S9 is the one law where the forms may differ, and says so itself. */
const same = (seen: Record<string, any>) =>
  Object.fromEntries(Object.entries(seen).filter(([law]) => !law.startsWith("S9")));

it("C1 the provider heard the same calls at the same milliseconds, and the same records were saved, as today", () => {
  expect(Object.keys(same(seenBy(FORM))).length).toBeGreaterThan(90);
  expect(same(seenBy(FORM))).toEqual(same(seenBy("today")));
});

it("C1 where the host left its wrapper out", () => {
  const seen = seenBy(FORM);
  for (const name of NAMES)
    expect(seen["S9 " + name]).toEqual(
      FORM === "today"
        ? { calls: 3, end: "answered" }
        : { calls: 1, end: { reason: "unavailable" } },
    );
});

for (const other of FORMS.filter((form) => form !== FORM))
  for (const name of NAMES)
    it.effect("C2 " + FORM + " goes on with a journal of " + other + ": " + name, () =>
      Effect.gen(function* () {
        const mine = seenBy(FORM)["S4 " + name];
        const cuts = readFrom("journals-" + name, other) as Record<string, any>;
        expect(Object.keys(cuts).length).toBeGreaterThan(20);
        for (const [law, cut] of Object.entries(cuts)) {
          const memory = yield* refill(cut.rows);
          const seen = world();
          yield* run(name, yield* open(memory), seen, () => cut.schedule, []);
          const rows = yield* textOf(memory);
          expect(ended(rows), law).toHaveLength(1);
          // The same end, and the same number of new calls, as when this form goes on with its own journal.
          expect(ended(rows), law).toEqual(
            ended(mine[law].rows.map((msg: unknown) => JSON.stringify({ record: { msg } }))),
          );
          expect(seen.calls.length, law).toBe(mine[law].late);
          expect(saved(rows).filter((msg) => msg._tag === "answered").length, law).toBe(
            name === "assign_ticket" ? 1 : 0,
          );
        }
        const memory = yield* refill(readFrom("acted-" + name, other) as string[]);
        const seen = world();
        seen.done.set("one", 3);
        yield* run(name, yield* open(memory), seen, () => "ok", []);
        expect(ended(yield* textOf(memory))[0].refused).toBeUndefined();
        expect([...seen.done]).toEqual([["one", 3]]);
        write("crossed-" + other + "-" + name, Object.keys(cuts).length + 1);
      }),
    );
