// W1 and W2: what a program says in the room about an event of its own. `say` puts the words beside the event's schema, and `wordsFrom` reads
// them back for a host. The second half of W2, that a broken row never stops a file, runs in `@kalfa/os`. `sayWait` and `waitsFrom` do the same
// for what a program waits for, on an output. That a broken text never stops a job list runs in `@kalfa/os` too.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Arbitrary, Effect, Result, Schema } from "effect";

import { Program } from "./index.ts";

const depth = { arbitrary: { runs: 60 } };

/** The fields an event may be made of, each with a value of its own and that value's saved form. */
const kinds = {
  text: [Schema.String, "text", "text"],
  words: [Schema.NonEmptyString.annotate({ identifier: "words" }), "words", "words"],
  count: [Schema.Int.check(Schema.isGreaterThan(0)), 3, 3],
  nobody: [Schema.NullOr(Schema.NonEmptyString), null, null],
  time: [Schema.DurationFromMillis, Program.Duration.millis(5), 5],
  list: [Schema.Array(Schema.Struct({ id: Schema.Int })), [{ id: 1 }], [{ id: 1 }]],
} as const;
const draws = {
  fields: Schema.Array(Schema.Literals(["text", "words", "count", "nobody", "time", "list"])),
  order: Schema.Literals(["plain", "final, then said", "said, then final"]),
};
const declared = (event: Schema.Codec<unknown, unknown>) =>
  Program.make("robot", {
    args: {},
    inputs: {},
    outputs: {},
    events: { told: event },
    startup: { actions: [] },
    needs: [],
  });
const notice = (text: string) => ({ _tag: "notice", text }) as const;

it("W1 type: `say` keeps the event's own type, and its words see the event's data", () => {
  const event = Schema.Struct({ why: Schema.NonEmptyString, count: Schema.Int });
  const said = Program.say(event, (data) => {
    expectTypeOf(data).toEqualTypeOf<{ readonly why: string; readonly count: number }>();
    return { _tag: "step", result: "failed", text: "failed " + data.why };
  });
  expectTypeOf(said).toEqualTypeOf<typeof event>();
  expectTypeOf(Program.say(event, () => "quiet")).toEqualTypeOf<typeof event>();
  // @ts-expect-error a result is one of four words
  Program.say(event, () => ({ _tag: "step", result: "landed", text: "x" }));
  // @ts-expect-error only "quiet" may stand in for words
  Program.say(event, () => "hidden");
});

// Plant: drop `final` in `say`; add a field to the event it gives.
it.effect.prop(
  "W1 `say` changes no contract: the same data, saved form, description, JSON Schema and end, whatever the fields and wherever `final` is set",
  draws,
  ({ fields, order }) =>
    Effect.gen(function* () {
      const plain = Schema.Struct(Object.fromEntries(fields.map((key) => [key, kinds[key][0]])));
      const say = (event: typeof plain) => Program.say(event, () => notice("told"));
      const bare = order === "plain" ? plain : plain.annotate({ final: true });
      const said =
        order === "plain"
          ? say(plain)
          : order === "said, then final"
            ? say(plain).annotate({ final: true })
            : say(bare);
      expect(said.fields).toBe(plain.fields);
      const data = Object.fromEntries(fields.map((key) => [key, kinds[key][1]]));
      const saved = Object.fromEntries(fields.map((key) => [key, kinds[key][2]]));
      const [before, after] = [declared(bare), declared(said)];
      const description = yield* Effect.fromResult(Program.inspect(after));
      expect(description).toEqual(yield* Effect.fromResult(Program.inspect(before)));
      expect(description.events.told?.final).toBe(order === "plain" ? undefined : true);
      expect(Schema.toJsonSchemaDocument(said)).toEqual(Schema.toJsonSchemaDocument(bare));
      const codec = Schema.toCodecJson(said);
      expect(yield* Schema.encodeUnknownEffect(codec)(data)).toEqual(saved);
      expect(yield* Schema.decodeUnknownEffect(codec)(saved)).toEqual(data);
      // Words stay with the event they were put on: not on the schema it came from, nor on one made anew from its fields.
      const event = { name: "told", data: saved };
      expect(Program.wordsFrom(after, event)).toEqual(notice("told"));
      expect(Program.wordsFrom(before, event)).toBe("none");
      expect(Program.wordsFrom(declared(Schema.Struct(said.fields)), event)).toBe("none");
    }),
  depth,
);

const Text = Schema.String.check(Schema.isPattern(/\S/u));
const Name = Schema.NonEmptyString;
const Words = Schema.Union([
  Schema.TaggedStruct("step", {
    result: Schema.Literals(["running", "passed", "failed", "canceled"]),
    text: Text,
    head: Schema.optionalKey(Name),
  }),
  Schema.TaggedStruct("notice", { text: Text }),
  Schema.TaggedStruct("question", { question: Name, text: Text, head: Schema.optionalKey(Name) }),
  Schema.TaggedStruct("answer", { question: Name, text: Text, head: Schema.optionalKey(Name) }),
]);
const secret = "private-sentinel";

// Plant: let what the words function throws out of `wordsFrom`; read the words with excess keys allowed.
it.prop(
  "W2 a reader gets the words, or that there are none, that the event is quiet, or that they are broken, and never an error",
  { words: Arbitrary.schema(Words), blank: Schema.Literals(["", " ", "\n\t"]) },
  ({ words, blank }) => {
    const Told = Schema.Struct({ why: Schema.String });
    const from = (say: (data: typeof Told.Type) => unknown, data: Schema.Json = { why: secret }) =>
      Program.wordsFrom(declared(Program.say(Told, say as never)), { name: "told", data });
    expect(from(() => words)).toEqual(words);
    expect(from(() => "quiet")).toBe("quiet");
    for (const broken of [
      () => {
        throw new Error(secret);
      },
      () => {
        throw secret;
      },
      () => ({ ...words, text: blank }),
      () => ({ ...words, _tag: "shout" }),
      () => ({ ...words, path: secret }),
      () => ({ ...words, author: secret }),
      () => ({ _tag: "step", text: "done", result: "landed" }),
      () => ({ _tag: words._tag }),
      () => ({
        ...words,
        get text() {
          throw new Error(secret);
        },
      }),
      () => Promise.resolve(words),
      () => "none",
      () => words.text,
      () => undefined,
      () => null,
    ])
      expect(from(broken), broken.toString()).toBe("broken");
    // The saved data does not fit the event, so the words are never asked.
    const asked: unknown[] = [];
    const listen = (data: unknown) => {
      asked.push(data);
      return words;
    };
    for (const data of [{}, { why: 1 }, { why: "", path: secret }, secret, null])
      expect(from(listen, data)).toBe("broken");
    expect(asked).toEqual([]);
    for (const name of ["other", "toString", "__proto__"])
      expect(
        Program.wordsFrom(declared(Program.say(Told, () => words as never)), {
          name,
          data: { why: secret },
        }),
      ).toBe("none");
  },
  depth,
);

it("W1 vector: the words are read from the saved form, after the data is decoded", () => {
  const event = Program.say(Schema.Struct({ wait: Schema.DurationFromMillis }), ({ wait }) =>
    notice("waits " + Program.Duration.format(wait)),
  );
  const declaration = declared(event);
  expect(Result.isSuccess(Program.inspect(declaration))).toBe(true);
  expect(Program.wordsFrom(declaration, { name: "told", data: { wait: 3000 } })).toEqual(
    notice("waits 3s"),
  );
});

const shows = (outputs: Record<string, Schema.Codec<unknown, unknown>>) =>
  Program.make("robot", {
    args: {},
    inputs: {},
    outputs,
    events: {},
    startup: { actions: [] },
    needs: [],
  });

it("W1 type: `sayWait` keeps the output's own type, and its words see the output's value", () => {
  const output = Schema.NullOr(Schema.Struct({ why: Schema.NonEmptyString, count: Schema.Int }));
  const said = Program.sayWait(output, (value) => {
    expectTypeOf(value).toEqualTypeOf<{ readonly why: string; readonly count: number } | null>();
    return value ? [value.why] : [];
  });
  expectTypeOf(said).toEqualTypeOf<typeof output>();
  // @ts-expect-error a wait is a list of texts
  Program.sayWait(output, () => "a push to finish");
  // @ts-expect-error a wait is no room row
  Program.sayWait(output, () => [{ _tag: "notice", text: "a push to finish" }]);
});

// Plants: add a field to the output that `sayWait` gives; drop what was said on it before.
it.effect.prop(
  "W1 `sayWait` changes no contract: the same value, saved form, description and JSON Schema, whatever the fields and whether it can be nothing",
  { fields: draws.fields, empty: Schema.Boolean, room: Schema.Boolean },
  ({ fields, empty, room }) =>
    Effect.gen(function* () {
      const struct = Schema.Struct(Object.fromEntries(fields.map((key) => [key, kinds[key][0]])));
      const bare: Schema.Codec<unknown, unknown> = empty ? Schema.NullOr(struct) : struct;
      const plain = room ? Program.say(bare, () => "quiet") : bare;
      const said = Program.sayWait(plain, () => ["a push"]);
      const data = Object.fromEntries(fields.map((key) => [key, kinds[key][1]]));
      const saved = Object.fromEntries(fields.map((key) => [key, kinds[key][2]]));
      const [before, after] = [shows({ now: plain }), shows({ now: said })];
      expect(yield* Effect.fromResult(Program.inspect(after))).toEqual(
        yield* Effect.fromResult(Program.inspect(before)),
      );
      expect(Schema.toJsonSchemaDocument(said)).toEqual(Schema.toJsonSchemaDocument(plain));
      const codec = Schema.toCodecJson(said);
      for (const [value, form] of [
        [data, saved] as const,
        ...(empty ? [[null, null] as const] : []),
      ]) {
        expect(yield* Schema.encodeUnknownEffect(codec)(value)).toEqual(form);
        expect(yield* Schema.decodeUnknownEffect(codec)(form)).toEqual(value);
        expect(Program.waitsFrom(after, { now: form })).toEqual(["a push"]);
        expect(Program.waitsFrom(before, { now: form })).toEqual([]);
      }
      // The two kinds of words on one schema stay apart.
      const event = Program.wordsFrom(declared(said), { name: "told", data: saved });
      expect(event).toBe(room ? "quiet" : "none");
    }),
  depth,
);

/** Characters that start a new line somewhere, each by its number. */
const breaks = [10, 11, 12, 13, 0x85, 0x2028, 0x2029];
const pieces = [
  "a",
  "the host",
  " ",
  "\t",
  "",
  ...breaks.map((code) => String.fromCodePoint(code)),
];
const text = Schema.Array(Schema.Literals(pieces)).check(Schema.isMaxLength(4));

// Plants: let out what the words throw; take a text with a line break; keep a text twice; read an output that does not fit.
it.prop(
  "W2 a reader gets each text a program waits for once, or that they are broken, and never an error, whatever the value and the words",
  {
    lists: Schema.Array(Schema.Array(text).check(Schema.isMaxLength(3))).check(
      Schema.isMaxLength(3),
    ),
    value: Schema.Json,
  },
  ({ lists, value }) => {
    const drawn = lists.map((list) => list.map((parts) => parts.join("")));
    const fits = (line: string) =>
      line.trim() !== "" && ![...line].some((c) => breaks.includes(c.codePointAt(0)!));
    const well = drawn.map((list) => list.filter(fits));
    // The first is as drawn. The second keeps the texts that fit, and says each of them again.
    for (const said of [drawn, [["a push"], ...well, ["a push", ...well.flat()]]]) {
      const outputs = Object.fromEntries(
        said.map((list, i) => ["now" + i, Program.sayWait(Schema.Json, () => list)]),
      );
      const values = Object.fromEntries(said.map((_, i) => ["now" + i, value]));
      const all = shows({ ...outputs, other: Schema.String });
      expect(Program.waitsFrom(all, { ...values, other: "x" })).toEqual(
        said.flat().every(fits) ? [...new Set(said.flat())] : "broken",
      );
    }
    const Now = Schema.Struct({ why: Schema.String });
    const from = (words: (value: typeof Now.Type) => unknown, now: Schema.Json = { why: secret }) =>
      Program.waitsFrom(shows({ now: Program.sayWait(Now, words as never) }), { now });
    for (const broken of [
      () => {
        throw new Error(secret);
      },
      () => {
        throw secret;
      },
      () => ["a push", secret + "\n"],
      () => ["a push", ""],
      () => ["a push", 1],
      () => ["a push", ["a person"]],
      () => ({
        get length() {
          throw new Error(secret);
        },
      }),
      () =>
        new Proxy([secret], {
          get() {
            throw new Error(secret);
          },
        }),
      () => Promise.resolve(["a push"]),
      () => "a push",
      () => (value === null || typeof value !== "object" ? value : { value }),
      () => undefined,
    ])
      expect(from(broken), broken.toString()).toBe("broken");
    // The saved value does not fit the output, so the words are never asked.
    const asked: unknown[] = [];
    const listen = (now: unknown) => {
      asked.push(now);
      return ["a push"];
    };
    for (const now of [{}, { why: 1 }, { why: "", path: secret }, secret, null, [value]])
      expect(from(listen, now)).toBe("broken");
    const alone = shows({ now: Program.sayWait(Now, listen) });
    for (const outputs of [{}, null, secret, [value], { other: { why: "" } }])
      expect(Program.waitsFrom(alone, outputs)).toBe("broken");
    expect(asked).toEqual([]);
  },
  depth,
);

it("W1 vector: what a program waits for is read from the saved form, after the value is decoded", () => {
  const output = Program.sayWait(Schema.Struct({ left: Schema.DurationFromMillis }), ({ left }) => [
    Program.Duration.format(left) + " to pass",
  ]);
  expect(Program.waitsFrom(shows({ now: output }), { now: { left: 3000 } })).toEqual([
    "3s to pass",
  ]);
});
