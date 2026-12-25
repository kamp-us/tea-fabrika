/**
 * A reply saved by the first version, and a later version that changes that reply's shape. The same moves on the
 * two builds. The first version answers `claim` with `{ room, hour, who }`. The later versions:
 *
 * - `more`: a new required field, `held` (how many slots that person holds now);
 * - `maybe`: the same field, optional;
 * - `less`: the field `who` taken out;
 * - `other`: `hour` becomes a string such as "9:00";
 * - `mended`: `more`, with a decoding default of 0 for the new field.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import type { Open } from "../port.ts";
import { c2, rival } from "./open.ts";

const fresh = () => mkdtempSync(join(tmpdir(), "shape-"));
const Hold = Schema.Struct({ room: Schema.String, hour: Schema.Number, who: Schema.String });
type Hold = typeof Hold.Type;
const count = (hold: Hold, holds: ReadonlyArray<Hold>) =>
  holds.filter((one) => one.who === hold.who).length;

const versions = (make: typeof c2) => ({
  first: make(Hold, (hold) => hold),
  more: make(Schema.Struct({ ...Hold.fields, held: Schema.Number }), (hold, holds) => ({
    ...hold,
    held: count(hold, holds),
  })),
  maybe: make(
    Schema.Struct({ ...Hold.fields, held: Schema.optional(Schema.Number) }),
    (hold, holds) => ({ ...hold, held: count(hold, holds) }),
  ),
  less: make(Schema.Struct({ room: Schema.String, hour: Schema.Number }), ({ room, hour }) => ({
    room,
    hour,
  })),
  other: make(
    Schema.Struct({ room: Schema.String, hour: Schema.String, who: Schema.String }),
    (hold) => ({ ...hold, hour: `${hold.hour}:00` }),
  ),
  mended: make(
    Schema.Struct({
      ...Hold.fields,
      held: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
    }),
    (hold, holds) => ({ ...hold, held: count(hold, holds) }),
  ),
});

const ada = { room: "a", hour: 9, who: "ada" };
const told = async (work: Promise<unknown>) =>
  work.then(
    (value) => value,
    (error) => `threw ${String(error).slice(0, 160)}`,
  );

/** The first version saves a reply to `m1`. The later version opens the record and is asked five things. */
const across = async (first: Open, later: Open) => {
  const dir = fresh();
  const old = await first(dir);
  expect(await old.send("m1", "claim", ada)).toEqual({ ok: ada });
  await old.close();
  const seen: Record<string, unknown> = {};
  let next;
  try {
    next = await later(dir);
  } catch (error) {
    return { opened: `threw ${String(error).slice(0, 200)}` };
  }
  seen.opened = true;
  seen.again = await told(next.send("m1", "claim", ada));
  seen.read = await told(next.read("holder", { room: "a", hour: 9 }));
  seen.new = await told(next.send("m2", "claim", { room: "a", hour: 10, who: "ada" }));
  await told(next.reopen());
  seen.againAfterReopen = await told(next.send("m1", "claim", ada));
  seen.newAgain = await told(next.send("m2", "claim", { room: "a", hour: 10, who: "ada" }));
  seen.events = await told(next.events());
  await told(next.close());
  return seen;
};

for (const [name, make] of [
  ["candidate 2", c2],
  ["the rival", rival],
] as const) {
  describe(`${name}: a reply saved by the first version, asked again of a later one`, () => {
    const v = versions(make);

    it("control: the same version gives the first reply again", async () => {
      const seen = await across(v.first, v.first);
      expect(seen.again).toEqual({ ok: ada });
      expect(seen.againAfterReopen).toEqual({ ok: ada });
    });

    it("control: a reply saved by the later version has the new field", async () => {
      const seen = await across(v.first, v.more);
      expect(seen.new).toEqual({ ok: { room: "a", hour: 10, who: "ada", held: 2 } });
      expect(seen.newAgain).toEqual(seen.new);
    });

    it("a new required field: the open works, and the old reply cannot be given again, for good", async () => {
      const seen = await across(v.first, v.more);
      expect(seen.opened).toBe(true);
      expect(JSON.stringify(seen.again)).toMatch(/SchemaError/);
      expect(JSON.stringify(seen.again)).toMatch(/held/);
      // Not a declared failure of `claim`: the caller cannot tell whether its claim ran.
      expect(JSON.stringify(seen.again)).not.toMatch(/"tag":"(Taken|Closed)"/);
      // The program goes on: reads, new messages and their replies are well, and the hold is there.
      expect(seen.read).toEqual({ ok: "ada" });
      expect(seen.new).toEqual({ ok: { room: "a", hour: 10, who: "ada", held: 2 } });
      // Repetition and reopen do not mend it.
      expect(JSON.stringify(seen.againAfterReopen)).toMatch(/SchemaError/);
      expect(seen.events).toHaveLength(2);
    });

    it("a field of another type: the same", async () => {
      const seen = await across(v.first, v.other);
      expect(seen.opened).toBe(true);
      expect(JSON.stringify(seen.again)).toMatch(/SchemaError/);
      expect(JSON.stringify(seen.againAfterReopen)).toMatch(/SchemaError/);
      expect(seen.new).toEqual({ ok: { room: "a", hour: "10:00", who: "ada" } });
    });

    it("an optional new field: the old reply comes back as it was saved, without the field", async () => {
      const seen = await across(v.first, v.maybe);
      expect(seen.again).toEqual({ ok: ada });
      expect(seen.againAfterReopen).toEqual({ ok: ada });
    });

    it("a field taken out: the old reply comes back cut to the new shape, not as it was first given", async () => {
      const seen = await across(v.first, v.less);
      expect(seen.again).toEqual({ ok: { room: "a", hour: 9 } });
    });

    it("the mend, a default for the new field: the old reply comes back with a value nobody computed", async () => {
      const seen = await across(v.first, v.mended);
      // Ada held one slot when `m1` was answered. The default says 0.
      expect(seen.again).toEqual({ ok: { ...ada, held: 0 } });
      expect(seen.new).toEqual({ ok: { room: "a", hour: 10, who: "ada", held: 2 } });
    });

    it("recovery: going back to the first version gives the first reply again, and cuts the newer one", async () => {
      const dir = fresh();
      const one = await v.first(dir);
      await one.send("m1", "claim", ada);
      await one.close();
      const two = await v.more(dir);
      expect(JSON.stringify(await told(two.send("m1", "claim", ada)))).toMatch(/SchemaError/);
      await two.send("m2", "claim", { room: "a", hour: 10, who: "ada" });
      await two.close();
      const back = await v.first(dir);
      expect(await back.send("m1", "claim", ada)).toEqual({ ok: ada });
      expect(await back.send("m2", "claim", { room: "a", hour: 10, who: "ada" })).toEqual({
        ok: { room: "a", hour: 10, who: "ada" },
      });
      await back.close();
    });

    it("a declared failure that gets a new required field: the old refusal cannot be given again", async () => {
      class Taken2 extends Schema.TaggedError<Taken2>()("Taken", {
        by: Schema.String,
        since: Schema.Number,
      }) {}
      const later = make(Hold, (hold) => hold, {
        schema: Taken2,
        make: (by) => new Taken2({ by, since: 7 }),
      });
      const ben = { room: "a", hour: 9, who: "ben" };
      const dir = fresh();
      const old = await v.first(dir);
      await old.send("m1", "claim", ada);
      const refused = await old.send("m2", "claim", ben);
      expect(refused).toEqual({ failed: { tag: "Taken", data: { by: "ada" } } });
      await old.close();
      const next = await later(dir);
      // Control: a new refusal has the new field.
      expect(await next.send("m3", "claim", ben)).toEqual({
        failed: { tag: "Taken", data: { by: "ada", since: 7 } },
      });
      const again = JSON.stringify(await told(next.send("m2", "claim", ben)));
      writeFileSync(
        join(import.meta.dirname, `seen-failure-${name.replace(/ /g, "-")}.txt`),
        `${again.slice(0, 300)}\n`,
      );
      expect(again).not.toEqual(JSON.stringify(refused));
      await told(next.close());
    });

    it("record what each later version says", async () => {
      const table: Record<string, unknown> = {};
      for (const later of ["more", "maybe", "less", "other", "mended"] as const) {
        const seen = await across(v.first, v[later]);
        table[later] = Object.fromEntries(
          Object.entries(seen).map(([key, value]) => [key, JSON.stringify(value).slice(0, 120)]),
        );
      }
      writeFileSync(
        join(import.meta.dirname, `seen-${name.replace(/ /g, "-")}.json`),
        `${JSON.stringify(table, null, 1)}\n`,
      );
    });
  });
}
