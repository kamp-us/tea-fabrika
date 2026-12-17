// H1: what Membership holds is a pure value. `take` never changes the value it is called on, `find` finds every change `take` accepted and no other, and the
// revision is the count taken. It runs in memory on every pull request, on drawn histories and (r4), a kept value with one signature bit changed.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import {
  bookStep,
  bytesOf,
  emptyBook,
  flipped,
  kept,
  refusedThenValid,
  sceneTexture,
  signedMove,
  submittedFor,
} from "./History.test-support.ts";
import { Held } from "./internal/held.ts";
import { SEED } from "./Keys.test-support.ts";
import type { Signed } from "./Signed.ts";

// H1. Plant: push into the index in place; key the index by body only ((r4) is found); index a refused value too ((r6) is found before it is taken).
it.effect.prop(
  "H1 pure: take never changes the value it is called on, find finds every change take accepted at its revision and no other, a changed signature and a value refused before it was valid included, and revision is the count taken",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, items } = submittedFor(scene);
      const values: Array<Held> = [Held.empty];
      const accepted: Array<Signed> = [];
      const refused: Array<Signed> = [];
      let held = Held.empty;
      let book = emptyBook;

      for (const item of items) {
        const [answer, next] = bookStep(book, item);
        book = next;

        // A resend is the service's to answer, not `take`'s: `Held` sees each value once.
        if (answer._ === "resent") {
          continue;
        }

        const revisionBefore = held.revision;
        const projectBefore = held.project;
        const taken = held.take(kept(item.signed));

        expect(held.revision, "take leaves the revision").toBe(revisionBefore);
        expect(held.project, "and the project").toBe(projectBefore);
        expect(
          Option.isNone(held.find(item.signed)),
          "and the index: what was not taken is not found",
        ).toBe(true);
        expect(Result.isSuccess(taken), `take answers as the model: ${answer._}`).toBe(
          answer._ === "kept",
        );

        if (Result.isSuccess(taken)) {
          held = taken.success;
          values.push(held);
          accepted.push(item.signed);
        } else {
          refused.push(item.signed);
        }
      }

      expect(held.revision, "the revision is the count taken").toBe(accepted.length);

      for (const [index, signed] of accepted.entries()) {
        expect(held.find(signed), `the change taken at ${index + 1}`).toEqual(
          Option.some(index + 1),
        );

        // Every earlier value finds only what it had taken.
        for (const [at, earlier] of values.entries()) {
          expect(
            Option.isSome(earlier.find(signed)),
            `value at ${at} and the change taken at ${index + 1}`,
          ).toBe(index < at);
        }

        const bent = flipped(signed, scene.picks[index] ?? 0, index);

        expect(
          Option.isNone(held.find(bent)),
          `(r4) the change at ${index + 1} with a bit changed`,
        ).toBe(true);
      }

      // (r6): a value refused first is not found, nor once the change that makes it valid is taken; it is found only once it is taken itself.
      const model = book.model;

      if (model === undefined) {
        return expect.fail("a history keeps its created");
      }

      const { early, enabler } = refusedThenValid(model, scene.picks[0] ?? 0);
      const earlySigned = signedMove(ctx, early);

      expect(Result.isFailure(held.take(kept(earlySigned))), "(r6) refused first").toBe(true);
      expect(Option.isNone(held.find(earlySigned)), "(r6) not found once refused").toBe(true);

      const enabled =
        Result.getOrUndefined(held.take(kept(signedMove(ctx, enabler)))) ??
        expect.fail("the enabler is taken");

      expect(
        Option.isNone(enabled.find(earlySigned)),
        "(r6) not found once the change that makes it valid is taken",
      ).toBe(true);

      const late =
        Result.getOrUndefined(enabled.take(kept(earlySigned))) ??
        expect.fail("(r6) the same bytes are taken now");

      expect(late.find(earlySigned), "(r6) found at the next revision once taken").toEqual(
        Option.some(accepted.length + 2),
      );

      const keptBytes = new Set(accepted.map((signed) => bytesOf(signed)));

      for (const signed of refused.filter((each) => !keptBytes.has(bytesOf(each)))) {
        expect(Option.isNone(held.find(signed)), "a refused change is not found").toBe(true);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
