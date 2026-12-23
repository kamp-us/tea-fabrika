/**
 * What a program says about its own events in the room, and about its outputs while it waits. The words sit in the schema's annotations, so
 * its contract stays as it was.
 */
import { Result, Schema } from "effect";

import { type Declaration, own } from "./declaration.ts";
import { runsPlain } from "./plain.ts";

const Text = Schema.String.check(Schema.isPattern(/\S/u));
const head = Schema.optionalKey(Schema.NonEmptyString);
const question = { question: Schema.NonEmptyString, text: Text, head };

/** One line about one event, written by its program. A step's text is the whole line and starts with its result. */
export const RoomWords = Schema.TaggedUnion({
  step: {
    result: Schema.Literals(["running", "passed", "failed", "canceled"]),
    text: Text,
    head,
  },
  notice: { text: Text },
  question,
  /** The host adds who answered, from the saved input. */
  answer: question,
});
export type RoomWords = typeof RoomWords.Type;

type Say = (data: unknown) => unknown;
const annotation = "@kalfa/program/words";
const waitAnnotation = "@kalfa/program/waits";
const strict = { onExcessProperty: "error" } as const;

/**
 * A schema's or a check's annotations as they are without a program's own words, which are no part of a contract. Nothing left is the same as
 * none: a schema nobody said anything about has no annotations at all.
 */
export const withoutWords = (
  annotations: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined => {
  const { [annotation]: _words, [waitAnnotation]: _waits, ...rest } = annotations ?? {};
  return Object.keys(rest).length === 0 ? undefined : rest;
};

/**
 * Puts a program's own words on one of its events, or `"quiet"` for an event that leaves no row. The event's type, saved data and description
 * stay the same.
 */
export const say = <S extends Schema.Top>(
  event: S,
  words: (data: S["Type"]) => RoomWords | "quiet",
): S["Rebuild"] => event.annotate({ [annotation]: words });

/**
 * The words for one saved event, for a host that shows the room. `"none"` says the event has no words, and `"broken"` that its data does not
 * fit, or that its words function threw or gave something else. No error comes out, since one could hold the event's data.
 */
export const wordsFrom = (
  declaration: Declaration,
  { name, data }: { readonly name: string; readonly data: Schema.Json },
): RoomWords | "none" | "quiet" | "broken" => {
  const event = Object.hasOwn(declaration.events, name) ? declaration.events[name] : undefined;
  const words = event && (Schema.resolveAnnotations(event)?.[annotation] as Say | undefined);
  if (!words) return "none";
  return Result.getOrElse(
    Result.try(() => {
      const said = runsPlain(() =>
        words(Schema.decodeUnknownSync(Schema.toCodecJson(event), strict)(data)),
      );
      return said === "quiet" ? said : Schema.decodeUnknownSync(RoomWords, strict)(said);
    }),
    () => "broken" as const,
  );
};

/** One line of a list, so it holds something to read and no line break. */
const Wait = Text.check(Schema.isPattern(/^[^\n\v\f\r\u0085\u2028\u2029]*$/u));
const Waits = Schema.Array(Wait);
const waitWordsOf = (output: Schema.Top) =>
  Schema.resolveAnnotations(output)?.[waitAnnotation] as Say | undefined;

/**
 * Puts on an output what its program waits for, in the program's own words: each text follows "Waiting for", and an empty list waits for
 * nothing. The output's type, saved data and description stay the same.
 */
export const sayWait = <S extends Schema.Top>(
  output: S,
  words: (value: S["Type"]) => readonly string[],
): S["Rebuild"] => output.annotate({ [waitAnnotation]: words });

/** Whether any output says what its program waits for. Working out an output runs the program's own code, so a host asks this first. */
export const saysWaits = ({ outputs }: Declaration): boolean =>
  Object.values(outputs).some((output) => waitWordsOf(output) !== undefined);

/**
 * What a program waits for, from its saved outputs, each text once. `"broken"` says that an output does not fit, or that its words function
 * threw or gave anything but one-line texts. No error comes out, since one could hold the output's data.
 */
export const waitsFrom = (
  declaration: Declaration,
  outputs: Schema.Json,
): readonly string[] | "broken" =>
  Result.getOrElse(
    Result.try(() => [
      ...new Set(
        Object.entries(declaration.outputs).flatMap(([name, output]) => {
          const words = waitWordsOf(output);
          if (!words) return [];
          const said = runsPlain(() =>
            words(Schema.decodeUnknownSync(Schema.toCodecJson(output), strict)(own(outputs, name))),
          );
          return Schema.decodeUnknownSync(Waits)(said);
        }),
      ),
    ]),
    () => "broken" as const,
  );
