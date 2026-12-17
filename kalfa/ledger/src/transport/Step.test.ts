// S1, the shared step of the remote ledger's app's half (ticket 2091): what one frame's value does, for every class of value a client may send after it
// signed in, every state of the connection and every set of served logs. The expected step is written from each class's label, not from the wire's
// schemas, so the law never leans on the step's own reading. It runs in memory on every pull request; S2 is 2090's F laws, kept, over `serve` on the step.
import { expect, it } from "@effect/vitest";
import { Format } from "@kalfa/transport";
import { Arbitrary, Cause, Effect, Exit, Option, Schema } from "effect";

import { draw } from "../Draw.test-support.ts";
import { between, defectText, NAME_CHARS, textBetween } from "../Ledger.test-support.ts";
import { decide, type Step } from "./internal/step.ts";
import { Refd, Sent, type Log } from "./internal/wire.ts";

/** What S1 draws once: a ref, a stream's name, a revision and a word. */
const texture = Arbitrary.all({
  ref: between(0, 1_000_000),
  after: between(0, 1_000),
  word: textBetween(NAME_CHARS, 1, 10),
  tag: textBetween(NAME_CHARS, 1, 8),
});

type Texture = typeof texture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** What a value is, by its class: the step it must give is read from this, never from the wire. */
type Kind =
  | { readonly _: "open"; readonly log: string }
  | {
      readonly _: "call";
      readonly tag: "Append" | "Read" | "Wait" | "Streams" | "Follow";
      readonly ref: number;
    }
  | { readonly _: "interrupt"; readonly ref: number }
  | { readonly _: "misshapen"; readonly ref: number; readonly tag: string | undefined }
  | { readonly _: "noise" };

interface Drawn {
  readonly label: string;
  readonly value: Schema.Json;
  readonly kind: Kind;
}

/** (b): every class of value a signed-in client may send, one value each, from the texture. */
const valuesOf = (t: Texture): ReadonlyArray<Drawn> => {
  const stream = `s/${t.word}`;

  return [
    { label: "Open app", value: { _tag: "Open", log: "app" }, kind: { _: "open", log: "app" } },
    {
      label: "Open spans",
      value: { _tag: "Open", log: "spans" },
      kind: { _: "open", log: "spans" },
    },
    { label: "Open of no log", value: { _tag: "Open", log: `x-${t.word}` }, kind: { _: "noise" } },
    {
      label: "Append",
      value: {
        _tag: "Append",
        ref: t.ref,
        stream,
        id: t.word,
        entry: { type: "T", body: { w: t.word } },
      },
      kind: { _: "call", tag: "Append", ref: t.ref },
    },
    {
      label: "Append with an expected revision",
      value: {
        _tag: "Append",
        ref: t.ref,
        stream,
        id: t.word,
        entry: { type: "T", body: null },
        expectedRevision: t.after,
      },
      kind: { _: "call", tag: "Append", ref: t.ref },
    },
    {
      label: "Read",
      value: { _tag: "Read", ref: t.ref, stream, after: t.after },
      kind: { _: "call", tag: "Read", ref: t.ref },
    },
    {
      label: "Read of types",
      value: { _tag: "Read", ref: t.ref, stream, after: t.after, types: [t.word] },
      kind: { _: "call", tag: "Read", ref: t.ref },
    },
    {
      label: "Wait",
      value: { _tag: "Wait", ref: t.ref, stream, after: t.after },
      kind: { _: "call", tag: "Wait", ref: t.ref },
    },
    {
      label: "Streams",
      value: { _tag: "Streams", ref: t.ref, prefix: t.word },
      kind: { _: "call", tag: "Streams", ref: t.ref },
    },
    {
      label: "Follow",
      value: { _tag: "Follow", ref: t.ref, stream, after: t.after },
      kind: { _: "call", tag: "Follow", ref: t.ref },
    },
    {
      label: "Interrupt",
      value: { _tag: "Interrupt", ref: t.ref },
      kind: { _: "interrupt", ref: t.ref },
    },
    ...(["Append", "Wait", "Read", "Streams", "Follow"] as const).map((tag) => ({
      label: `a bad ${tag}`,
      value: { _tag: tag, ref: t.ref, stream: 7, after: "no", prefix: 9 },
      kind: { _: "misshapen", ref: t.ref, tag } as const,
    })),
    {
      label: "a ref and another tag",
      value: { _tag: `Z${t.tag}`, ref: t.ref },
      kind: { _: "misshapen", ref: t.ref, tag: `Z${t.tag}` },
    },
    {
      label: "a ref and no tag",
      value: { ref: t.ref },
      kind: { _: "misshapen", ref: t.ref, tag: undefined },
    },
    { label: "a negative ref", value: { _tag: "Append", ref: -1 - t.ref }, kind: { _: "noise" } },
    { label: "a word", value: t.word, kind: { _: "noise" } },
    { label: "a number", value: t.after, kind: { _: "noise" } },
    { label: "null", value: null, kind: { _: "noise" } },
    { label: "an object with no ref", value: { hello: t.word }, kind: { _: "noise" } },
    {
      label: "a hello's value",
      value: { versions: [1], features: [], proof: t.word },
      kind: { _: "noise" },
    },
  ];
};

/** (g): the sets of logs a host serves: the class's, and Node's. */
const SERVED: ReadonlyArray<ReadonlySet<Log>> = [new Set(["app"]), new Set(["app", "spans"])];

const OPENED: ReadonlyArray<Option.Option<Log>> = [
  Option.none(),
  Option.some("app"),
  Option.some("spans"),
];

/** What the step must be, written from the class of the value: a step, with a defect answer read as its tag, ref and kind. */
/** A step as the law writes it: its tag, and whatever else it holds. */
type Expected = { readonly _tag: string } & Readonly<Record<string, unknown>>;

const expected = (served: ReadonlySet<Log>, opened: Option.Option<Log>, kind: Kind): Expected => {
  if (Option.isNone(opened)) {
    return kind._ === "open" && (kind.log === "app" || kind.log === "spans") && served.has(kind.log)
      ? { _tag: "Open", log: kind.log }
      : { _tag: "End" };
  }

  switch (kind._) {
    case "open":
      return { _tag: "Nothing" };
    case "call":
      return { _tag: "Run", log: opened.value, call: { _tag: kind.tag, ref: kind.ref } };
    case "interrupt":
      return { _tag: "Stop", ref: kind.ref };
    case "misshapen":
      return {
        _tag: "Answer",
        answer: {
          _tag: kind.tag === "Append" ? "Appended" : kind.tag === "Wait" ? "Waited" : "Ended",
          ref: kind.ref,
          defect: `Error ${kind.tag === undefined ? "call" : kind.tag.toLowerCase()}: the call is not the wire's shape`,
        },
      };
    case "noise":
      return { _tag: "Drop" };
  }
};

/** A step as the law compares it: a run's call by its tag and ref, and an answer by its tag, ref and defect's text. */
const seen = (step: Step): unknown => {
  switch (step._tag) {
    case "Run":
      return { _tag: "Run", log: step.log, call: { _tag: step.call._tag, ref: step.call.ref } };
    case "Answer": {
      const answer = step.answer;
      const exit: Exit.Exit<unknown, unknown> | undefined =
        "exit" in answer ? answer.exit : undefined;

      return {
        _tag: "Answer",
        answer: {
          _tag: answer._tag,
          ref: "ref" in answer ? answer.ref : undefined,
          defect:
            exit !== undefined && Exit.isFailure(exit) && Cause.hasDies(exit.cause)
              ? defectText(exit)
              : undefined,
        },
      };
    }
    default:
      return step;
  }
};

// S1. Plant: take an `Open` for a log not in `served` (the class serves the span log: the spans Open on { app } is red); run a call before an `Open` (a
// call with no Open is red); answer a value with no ref (noise is red).
// J4 (3224), S1 amended with the Follow class: a Follow runs, and a bad Follow gets one Ended defect whose text starts `follow:`. Plant: answer a misshapen
// Follow with Waited (the bad Follow is red).
it.effect.prop(
  "S1 decide gives the step its table says for every class of value of (b), each opened state and each served set of (g): before an Open only an Open of a served log is taken and anything else ends; after it a call runs on the opened log, an Interrupt stops its ref, a second Open changes nothing, a value with a ref that is no call gets one defect answer of its call's kind, and anything else is dropped",
  { texture },
  ({ texture: t }) =>
    Effect.gen(function* () {
      const format = yield* Format;
      const read = {
        sent: Schema.decodeUnknownResult(format.codecFor(Sent)),
        refd: Schema.decodeUnknownResult(format.codecFor(Refd)),
      };
      const reached = new Set<string>();

      for (const served of SERVED) {
        for (const opened of OPENED) {
          for (const each of valuesOf(t)) {
            const want = expected(served, opened, each.kind);
            const label = `${each.label}, opened ${Option.getOrElse(opened, () => "none")}, serving ${[...served].join("+")}`;

            expect(seen(decide(served, opened, each.value, read)), label).toEqual(want);
            reached.add(want._tag);
          }
        }
      }

      expect([...reached].toSorted(), "every step is reached").toEqual([
        "Answer",
        "Drop",
        "End",
        "Nothing",
        "Open",
        "Run",
        "Stop",
      ]);
    }).pipe(Effect.provide(Format.layerJsonRpc)),
  draw({ fast: 5, full: 100 }),
);
