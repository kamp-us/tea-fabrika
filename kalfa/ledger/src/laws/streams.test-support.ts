// The listing laws (N1 to N3, and N4 and N5 from `name-pages.test-support.ts`), through the RemoteLedger alone.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Inspectable } from "effect";

import { draw } from "../Draw.test-support.ts";
import { countBytes, defectText, answered, said, answerKind } from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import {
  BAD_PREFIXES,
  listRaw,
  LONE_PREFIXES,
  NAMES_LIMIT,
  namesTexture,
  prefixesOf,
  prefixesOfOne,
  refusedOnly,
  sorted,
  startingWith,
  writeNames,
} from "../Streams.test-support.ts";
import {
  type RemoteSubject,
  type SuiteOptions,
  onFreshRemote,
  upTo,
} from "./common.test-support.ts";
import { listPages } from "./name-pages.test-support.ts";

export const streams = <E>(
  name: string,
  subject: RemoteSubject<E>,
  options: SuiteOptions,
): void => {
  const run = draw(options.runs, options.timeout);
  const fresh = onFreshRemote(subject);

  describe(`${name}: the listing laws of a Ledger`, () => {
    // Plant: match with a LIKE pattern, `_` any one character and `%` any run (i); give a name once per entry (i); compare without letter case (i); match
    // with includes (i).
    it.effect.prop(
      "N1 streams(prefix) gives every name that holds an entry and starts with the prefix, each once, and no other name, compared as sets; the empty prefix gives every stream",
      { texture: namesTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const names = yield* writeNames(ledger, texture);

            expect(
              sorted(yield* listRaw(ledger, "")),
              "the empty prefix gives every stream, each once",
            ).toEqual(sorted(names));

            for (const prefix of prefixesOf(names)) {
              expect(
                sorted(yield* listRaw(ledger, prefix)),
                `(i) prefix ${JSON.stringify(prefix)}: the names that start with it, each once`,
              ).toEqual(startingWith(names, prefix));
            }
          }),
          NAMES_LIMIT,
        ),
      run,
    );

    // Plant: add the stream to the map before the decision, so a refused append leaves an empty stream (j).
    it.effect.prop(
      "N2 only kept streams exist: a stream whose every append was refused is never listed under any prefix that would match it, and a later kept append lists it once",
      { texture: namesTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const names = yield* writeNames(ledger, texture);
            const lonely = refusedOnly(said, (stream, id, body) =>
              countBytes(stream, id, "T", body, {}),
            );
            const asked = [...new Set(lonely.flatMap((each) => prefixesOfOne(each.stream)))];

            for (const each of lonely) {
              for (const at of upTo(texture.tries)) {
                expect(
                  answered(yield* Effect.exit(each.refused(ledger, at))),
                  `(j) ${each.stream}: refused`,
                ).toBe(each.answer);
              }
            }

            for (const prefix of asked) {
              expect(
                sorted(yield* listRaw(ledger, prefix)),
                `(j) prefix ${JSON.stringify(prefix)}: no stream whose every append was refused`,
              ).toEqual(startingWith(names, prefix));
            }

            for (const each of lonely) {
              yield* each.kept(ledger);
            }

            const now = [...names, ...lonely.map((each) => each.stream)];

            for (const prefix of asked) {
              expect(
                sorted(yield* listRaw(ledger, prefix)),
                `(j) prefix ${JSON.stringify(prefix)}: each stream once it kept an entry, once`,
              ).toEqual(startingWith(now, prefix));
            }
          }),
          NAMES_LIMIT,
        ),
      run,
    );

    // Plant: match by UTF-16 units with no lone-surrogate check, so `\uD83D` lists `😀x` (k); read a prefix that is no text as the empty one (l).
    it.effect.prop(
      "N3 a list's own guards: a string prefix that is not well-formed lists nothing, a prefix that is no text dies with a defect naming prefix, and neither changes what a later list gives",
      { texture: namesTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const names = yield* writeNames(ledger, texture);

            expect(names, "a stream whose first character is 4 bytes is written").toContain("😀x");

            for (const prefix of LONE_PREFIXES) {
              const exit = yield* Effect.exit(listRaw(ledger, prefix));

              expect(
                answerKind(exit),
                `(k) prefix ${JSON.stringify(prefix)}: an answer, no error`,
              ).toBe("ok");
              expect(
                Exit.isSuccess(exit) ? exit.value : "no answer",
                `(k) prefix ${JSON.stringify(prefix)}: no name`,
              ).toEqual([]);
            }

            for (const prefix of BAD_PREFIXES) {
              const exit = yield* Effect.exit(listRaw(ledger, prefix));
              const shown = Inspectable.toStringUnknown(prefix);

              expect(
                answerKind(exit),
                `(l) prefix ${shown}: a defect, no answer and no typed error`,
              ).toBe("defect");
              expect(defectText(exit), `(l) prefix ${shown}: the defect names prefix`).toContain(
                "prefix",
              );
            }

            expect(sorted(yield* listRaw(ledger, "")), "a later list gives every stream").toEqual(
              sorted(names),
            );
          }),
          NAMES_LIMIT,
        ),
      run,
    );

    listPages(subject, options);
  });
};
