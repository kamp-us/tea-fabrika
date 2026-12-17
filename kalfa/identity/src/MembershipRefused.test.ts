// LG12, Membership on a log that refuses: a log with admissions may refuse a change NotAdmitted, and Membership answers that refusal as it is, keeping
// nothing, its view the very value, no project published and no retry. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Predicate, Result, Stream } from "effect";

import { ChangeRefused } from "./Errors.ts";
import { bookStep, emptyBook, sceneTexture, submittedFor } from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { SEED } from "./Keys.test-support.ts";
import { serviceOver } from "./Log.test-support.ts";
import { MembershipLog } from "./MembershipLog.ts";
import type { Project } from "./Project.ts";

// LG12. Plant: set the held project before the append answers; retry a refusal.
it.effect.prop(
  "LG12 a log that refuses: for every value the model keeps that the log refuses NotAdmitted, the submit answers ChangeRefused NotAdmitted after one append, the log holds nothing new, view is the very value and a subscriber gets no project for it; the other values answer as the model says",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { items } = submittedFor(scene);
      let refuseNext = false;
      let appends = 0;
      const { inner, membership } = yield* serviceOver((log) =>
        MembershipLog.of({
          ...log,
          append: (kept, expected) =>
            Effect.suspend(() => {
              appends += 1;

              return refuseNext
                ? Effect.fail(new ChangeRefused({ reason: "NotAdmitted" }))
                : log.append(kept, expected);
            }),
        }),
      );
      const seen: Array<Project> = [];
      yield* membership.changes.pipe(
        Stream.runForEach((project) => Effect.sync(() => seen.push(project))),
        Effect.forkChild({ startImmediately: true }),
      );
      let book = emptyBook;
      let refused = 0;
      let keptCount = 0;

      for (const [index, item] of items.entries()) {
        const [answer, next] = bookStep(book, item);
        const refuse = answer._ === "kept" && keptCount % 3 === 1;

        keptCount += answer._ === "kept" ? 1 : 0;
        const before = Option.getOrUndefined(yield* membership.view);
        const kept = (yield* inner.read(Revision.make(0))).length;
        const count = appends;

        refuseNext = refuse;
        const exit = yield* Effect.exit(membership.submit(item.signed));
        refuseNext = false;

        if (!refuse) {
          book = next;
          continue;
        }

        refused += 1;
        const failure = Exit.isFailure(exit)
          ? Result.getOrUndefined(Cause.findError(exit.cause))
          : undefined;

        expect(
          Predicate.isTagged(failure, "ChangeRefused") && failure.reason,
          `value ${index}: NotAdmitted`,
        ).toBe("NotAdmitted");
        expect(appends - count, `value ${index}: one append, no retry`).toBe(1);
        expect((yield* inner.read(Revision.make(0))).length, `value ${index}: nothing kept`).toBe(
          kept,
        );
        expect(
          Option.getOrUndefined(yield* membership.view),
          `value ${index}: view is the very value`,
        ).toBe(before);
      }

      for (let turn = 0; turn < 50; turn++) {
        yield* Effect.yieldNow;
      }

      expect(
        seen.map((project) => project.revision),
        "a subscriber got one project per kept change",
      ).toEqual(Array.from({ length: book.head }, (_, at) => at + 1));
      expect(
        refused > 0 || keptCount < 2,
        "a refused append is reached whenever two values are kept",
      ).toBe(true);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 50, seed: SEED }, timeout: 120_000 },
);
