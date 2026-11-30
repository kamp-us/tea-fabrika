// H1: what Membership holds is a pure value. `take` never changes the value it is called on, `find` finds every change `take` accepted and no other, and the
// revision is the count taken. It runs in memory on every pull request, on drawn histories and (r4), a kept value with one signature bit changed.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";
import { bookStep, bytesOf, emptyBook, flipped, sceneTexture, submittedFor } from "./History.test-support.ts";
import { Held } from "./internal/held.ts";
import { SEED } from "./Keys.test-support.ts";
import type { Signed } from "./Signed.ts";

// H1. Plant: push into the index in place; key the index by body only ((r4) is found).
it.effect.prop(
  "H1 pure: take never changes the value it is called on, find finds every change take accepted at its revision and no other, a changed signature included, and revision is the count taken",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { items } = submittedFor(scene);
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
        const taken = held.take(item.signed);

        expect(held.revision, "take leaves the revision").toBe(revisionBefore);
        expect(held.project, "and the project").toBe(projectBefore);
        expect(Option.isNone(held.find(item.signed)), "and the index: what was not taken is not found").toBe(true);
        expect(Result.isSuccess(taken), `take answers as the model: ${answer._}`).toBe(answer._ === "kept");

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
        expect(held.find(signed), `the change taken at ${index + 1}`).toEqual(Option.some(index + 1));

        // Every earlier value finds only what it had taken.
        for (const [at, earlier] of values.entries()) {
          expect(Option.isSome(earlier.find(signed)), `value at ${at} and the change taken at ${index + 1}`).toBe(
            index < at,
          );
        }

        const bent = flipped(signed, scene.picks[index] ?? 0, index);

        expect(Option.isNone(held.find(bent)), `(r4) the change at ${index + 1} with a bit changed`).toBe(true);
      }

      const keptBytes = new Set(accepted.map((signed) => bytesOf(signed)));

      for (const signed of refused.filter((each) => !keptBytes.has(bytesOf(each)))) {
        expect(Option.isNone(held.find(signed)), "a refused change is not found").toBe(true);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
