// W1 and W2: what a program says in the room about an event of its own. `say` puts the words beside the event's schema, and `wordsFrom` reads
// them back for a host. The second half of W2, that a broken row never stops a file, runs in `@kalfa/os`.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Result, Schema } from "effect";

import { Program } from "./index.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 20, full: 200 }) } };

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
  // @ts-expect-error a notice has no result
  Program.say(event, () => ({ _tag: "notice", result: "failed", text: "x" }) as const);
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
