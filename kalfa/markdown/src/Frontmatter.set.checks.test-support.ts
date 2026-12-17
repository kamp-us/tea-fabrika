// The helpers that two or more of the set law files read (ticket 1927), moved out of them when the laws were split by law group (ticket 2813).
//
// A property law takes the cases of one run (see Frontmatter.set.test-support.ts), one for each class of input the plan names, so every class is
// reached in every run. A law keeps the forms of the cases it checked and fails when a class it must reach has a form missing.
import { expect } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";
import { Effect, Equal, Option, Predicate, Result, Schema } from "effect";

import * as Support from "./Frontmatter.set.test-support.ts";
import * as Base from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

export const runs = (count: number) => ({ arbitrary: { runs: count } });

// The slow laws run as PARTS laws of a third of their runs each, so no one law is the whole cost: 300 runs took 17.3 s of CI's 60 s limit for E2's slowest group and 16.6 s for E4.
// The parts together run the full count.
export const PARTS = [1, 2, 3] as const;

type Failure = Frontmatter.NoFrontmatter | Frontmatter.BadFrontmatter;

// The reason of a BadFrontmatter, or the tag of what else it was.
export const tagOrReason = (error: Failure): string =>
  Predicate.isTagged(error, "BadFrontmatter") ? error.reason : error._tag;

/** A call that failed in a law, under the label of the case it was. */
class LawFailed extends Schema.TaggedError<LawFailed, { readonly brand: unique symbol }>()(
  "LawFailed",
  {
    message: Schema.String,
  },
) {}

// A call that failed names which case it was, since a property run only reports the drawn input.
export const labeled = <A, R>(label: string, effect: Effect.Effect<A, Failure, R>) =>
  Effect.mapError(
    effect,
    (error) =>
      new LawFailed({
        message: `${label}: ${tagOrReason(error)} ${"message" in error ? error.message : ""}`,
      }),
  );

export const answerFrontmatter = (answer: string, label: string): string => {
  const cut = Frontmatter.split(answer);

  return Option.isSome(cut.frontmatter)
    ? cut.frontmatter.value
    : expect.unreachable(`${label}: the answer has no frontmatter`);
};

// A value as JSON text, cut short, for a message. A number JSON cannot hold (`NaN`, `Infinity`) is shown by name.
export const short = (value: Support.Json): string =>
  (
    JSON.stringify(value, (_key, item: Support.Json) =>
      Number.isFinite(item) || !Predicate.isNumber(item) ? item : String(item),
    ) ?? ""
  ).slice(0, 300);

// E2's check on a list of cases, for the property's runs and for the pinned run.
export const keepsBytes = (cases: ReadonlyArray<Support.SetCase>, classes: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const seen = new Set<string>();

    for (const c of cases) {
      const text = Support.fileText(c.typed, c.body);
      const changed = Support.changedKeys(c.typed, c.values);
      const added = Support.addedKeys(c.typed, c.values);
      const answer = yield* labeled(c.name, Support.setOnce(text, c.values));
      const kept = Support.keeps(
        c.typed,
        answerFrontmatter(answer, c.name),
        changed,
        added.length > 0,
      );

      if (Result.isFailure(kept)) {
        return expect.unreachable(`${c.name}: ${kept.failure}`);
      }

      // New keys are written as `write` writes them, at the first key's column, and nothing else is added.
      const adding = kept.success.find((written) => written.keys.length === 0);

      if (adding !== undefined && !c.typed.flow) {
        strictEqual(
          adding.text,
          Support.appendedText(c.typed, c.values, added),
          `${c.name}: the added keys' lines`,
        );
      }

      strictEqual(answer.startsWith(c.typed.fence), true, `${c.name}: the opening fence`);
      strictEqual(Frontmatter.split(answer).body, c.body, `${c.name}: the body`);

      for (const form of c.forms) {
        seen.add(form);
      }
    }

    deepStrictEqual(Support.unreached(seen, classes), [], "classes never checked in this run");
  });

// E3's read-back of a list of cases, for the property's runs and for the pinned run.
export const readsBack = (cases: ReadonlyArray<Support.SetCase>, classes: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const seen = new Set<string>();

    for (const c of cases) {
      const answer = yield* labeled(
        c.name,
        Support.setOnce(Support.fileText(c.typed, c.body), c.values),
      );
      const file = yield* labeled(`${c.name}, read again`, Frontmatter.read(answer, Base.S1));
      const expected = { ...Support.dataRead(c.typed), ...c.values };

      // The message is made only on a failure: cut to JSON for every case, it was a tenth of the law's time.
      if (!Equal.equals(file.data, expected)) {
        expect.unreachable(`${c.name}: ${short(file.data)} is not ${short(expected)}`);
      }

      strictEqual(file.body, c.body, `${c.name}: body`);

      for (const form of c.forms) {
        seen.add(form);
      }
    }

    deepStrictEqual(Support.unreached(seen, classes), [], "classes never checked in this run");
  });
