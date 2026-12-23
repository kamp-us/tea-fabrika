/** What a program says in the room about its own events. The words sit in the event's schema annotations, so its contract stays as it was. */
import { Result, Schema } from "effect";

import type { Declaration } from "./declaration.ts";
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
const strict = { onExcessProperty: "error" } as const;

/**
 * A schema's or a check's annotations as they are without room words, which are no part of an event's contract. Nothing left is the same as none:
 * a schema nobody said anything about has no annotations at all.
 */
export const withoutWords = (
  annotations: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined => {
  const { [annotation]: _words, ...rest } = annotations ?? {};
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
