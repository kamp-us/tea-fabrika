/**
 * The form of an event at a door. A first version of the call gave only the event as the program reads it, as the
 * kernel's `events` does. It passed the judge, and got 6 of these 8 wrong. The door now sends the saved form.
 */
import { Effect, Option, Schema, Stream } from "effect";
import { describe, expect, it } from "vitest";

import { Program } from "../../../../candidates/joined/kalfa/index.ts";
import { door as kitDoor } from "../../study/door/c2.ts";
import { folder } from "../../test/kit.ts";
import { door, start } from "./c2.ts";

const cases: ReadonlyArray<readonly [string, Schema.Codec<any, any>, unknown, boolean]> = [
  ["plain fields", Schema.Struct({ n: Schema.Number }), { n: 1 }, true],
  ["a date", Schema.Struct({ on: Schema.Date }), { on: new Date(0) }, true],
  ["an option", Schema.Struct({ who: Schema.Option(Schema.String) }), { who: Option.some("a") }, false], // prettier-ignore
  ["a bigint", Schema.Struct({ n: Schema.BigInt }), { n: 5n }, false],
  ["not a number", Schema.Struct({ n: Schema.Number }), { n: Number.NaN }, false],
  ["plain text", Schema.String, "abc", false],
  ["a list", Schema.Array(Schema.Number), [1, 2], false],
  ["an event with its own _tag", Schema.TaggedStruct("inner", { n: Schema.Number }), { _tag: "inner", n: 1 }, false], // prettier-ignore
];

describe("an event through the door, against the test kit's read of the disk", () => {
  for (const [name, schema, value, decodedIsFine] of cases)
    it(name, async () => {
      const program = Program.make("x", {
        inputs: { go: {} },
        events: { told: schema },
      } as never) as any;
      const live = program.toLayer({ go: () => program.emit("told", value) });
      const dir = folder();
      const before = await kitDoor({ program }, live)(dir);
      await before.send("1", "go", {});
      const wanted = await before.events();
      await before.close();
      const app = await door({ program }, live)(dir);
      expect(await app.events()).toEqual(wanted);
      await app.close();

      // What a door makes of the event as the kernel's public `events` stream gives it.
      const copy = await start(dir, { program }, live);
      const [event] = await copy.run(Stream.runCollect(Stream.take(copy.p.events, 1)));
      await copy.kill();
      const text = await copy
        .run(
          Effect.sync(() => {
            const { _tag: tag, ...data } = event as any;
            return JSON.stringify([{ tag, data }]);
          }),
        )
        .catch(() => "no JSON");
      expect(text === JSON.stringify(wanted)).toBe(decodedIsFine);
    });
});
