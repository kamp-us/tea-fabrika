/**
 * What the law of `decide` shares (ticket 3504, D1): the facts a decision is made from, drawn in every class, and the
 * model of the answer, written apart from the code that decides.
 */
import { Option, Schema } from "effect";

const Folder = Schema.String.check(Schema.isPattern(/^\/[a-z]{2,6}$/u));

/** What the nearest installed copy is, as `decide` is told: none, the running copy itself, another with a bin, another with none. */
const Nearest = Schema.Literals(["none", "own", "other-with-bin", "other-without-bin"]);

export const Facts = Schema.Struct({
  skip: Schema.Boolean,
  own: Folder,
  other: Folder,
  bin: Schema.String.check(Schema.isPattern(/^\/[a-z]{2,6}\/bin\.js$/u)),
  nearest: Nearest,
});

export type Facts = typeof Facts.Type;

/** The facts as `decide` takes them. */
export const given = (facts: Facts) => ({
  skip: facts.skip,
  own: facts.own,
  nearest:
    facts.nearest === "none"
      ? Option.none<{ readonly folder: string; readonly bin: Option.Option<string> }>()
      : Option.some({
          folder: facts.nearest === "own" ? facts.own : `${facts.other}x`,
          bin: facts.nearest === "other-with-bin" ? Option.some(facts.bin) : Option.none<string>(),
        }),
});

/** What the plan says `decide` answers: this copy runs when told to skip, when no copy is found and when the found one is this one; another copy with a bin is deferred to; another with none is `broken`. */
export const model = (
  facts: Facts,
): { readonly _tag: "here" | "defer" | "broken" } & Record<string, unknown> => {
  if (facts.skip || facts.nearest === "none" || facts.nearest === "own") {
    return { _tag: "here" };
  }

  return facts.nearest === "other-with-bin"
    ? { _tag: "defer", bin: facts.bin }
    : { _tag: "broken", reason: "no-bin" };
};
