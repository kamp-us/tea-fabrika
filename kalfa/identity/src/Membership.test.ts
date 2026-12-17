// K1, U3 and U4: what Membership does over a log that is not the plain memory log. K1 counts the reads a service makes, U3 holds a change a project refuses or
// answers the wrong revision, and U4 conflicts on every append. They run in memory on every pull request, on stand-ins over the memory log.
import { expect, it } from "@effect/vitest";
import { Effect, Exit, Stream } from "effect";

import * as Change from "./Change.ts";
import {
  bookStep,
  bytesOf,
  created,
  emptyBook,
  fixedAgents,
  flipped,
  sceneTexture,
  signedMove,
  signText,
  submittedFor,
  validGrants,
} from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  conflictingLog,
  counts,
  defectMessage,
  brokenLog,
  serviceOver,
  unavailability,
  wrongRevisionLog,
} from "./Log.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import type { Project } from "./Project.ts";
import type { Signed } from "./Signed.ts";

/** The revision `read` starts at to give every kept change. */
const MemoryLogHead = Revision.make(0);

/** A value a law needs and does not have. */
const fail = (): never => {
  throw new Error("a value the law needs is missing");
};

// K1. Plant: catch up from 0 on each call.
it.effect.prop(
  "K1 only new changes are read: across drawn calls of view and submit, every read's after is the revision the service holds, so after the first catch-up no call reads from 0",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const reads: Array<{ readonly after: number; readonly head: number }> = [];

      const { membership } = yield* serviceOver((inner) =>
        MembershipLog.of({
          ...inner,
          read: (after) =>
            inner.read(MemoryLogHead).pipe(
              Effect.tap((all) =>
                Effect.sync(() => {
                  reads.push({ after, head: all.length });
                }),
              ),
              Effect.flatMap(() => inner.read(after)),
            ),
        }),
      );

      const { items } = submittedFor(scene);
      let next = 0;

      for (let call = 0; call < 30; call++) {
        const pick = scene.picks[call] ?? 0;

        if (pick % 3 === 0 || next >= items.length) {
          yield* membership.view;
        } else {
          yield* Effect.exit(membership.submit(items[next]?.signed ?? fail()));
          next += 1;
        }
      }

      expect(reads.length, "every call reads").toBeGreaterThanOrEqual(30);
      expect(
        reads.filter((read) => read.after !== read.head),
        "every read starts at the head the service holds",
      ).toEqual([]);
      expect(
        reads.slice(1).some((read) => read.after > 0),
        "after the first catch-up, reads start past 0",
      ).toBe(true);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

/** The classes of (b1): a change a project refuses, kept after the good ones. */
const BROKEN = ["a forged signature", "a second created"] as const;

// U3. Plant: skip a change `take` refuses ((b1)); trust `append`'s answer ((b2)).
it.effect.prop(
  "U3 broken log: a kept change the project refuses makes view and submit fail IdentityUnavailable with reason BadRow, again on every retry, and changes gives the good projects before it fails; an append that answers the wrong revision dies naming both",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { ctx, items } = submittedFor(scene);
      let book = emptyBook;
      const good: Array<Signed> = [];

      for (const item of items) {
        const [answer, next] = bookStep(book, item);

        if (answer._ === "kept") {
          good.push(item.signed);
        }

        book = next;
      }

      const model = book.model ?? fail();
      const [grant] = validGrants(model, 1, scene.picks[0] ?? 0);
      const valid = signedMove(ctx, grant ?? fail());

      for (const cls of BROKEN) {
        const bad =
          cls === "a forged signature"
            ? flipped(valid, scene.picks[1] ?? 0, scene.picks[2] ?? 0)
            : signText(Change.text(created(ctx, 30, 31)), ctx.world(30));

        const log = yield* brokenLog(good, bad);
        const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

        for (let attempt = 0; attempt < 3; attempt++) {
          const viewed = yield* Effect.exit(membership.view);
          const submitted = yield* Effect.exit(membership.submit(valid));

          expect(unavailability(viewed)?.reason._tag, `${cls}: view, try ${attempt}`).toBe(
            "BadRow",
          );
          expect(unavailability(submitted)?.reason._tag, `${cls}: submit, try ${attempt}`).toBe(
            "BadRow",
          );
        }

        expect((yield* log.read(MemoryLogHead)).length, `${cls}: nothing more is kept`).toBe(
          good.length + 1,
        );

        // A new service, so its stream's own catch-up meets the broken change.
        const fresh = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));
        const seen: Array<Project> = [];
        const streamed = yield* fresh.changes.pipe(
          Stream.runForEach((project) =>
            Effect.sync(() => {
              seen.push(project);
            }),
          ),
          Effect.exit,
        );

        expect(unavailability(streamed)?.reason._tag, `${cls}: changes fails BadRow`).toBe(
          "BadRow",
        );
        expect(
          seen.map((project) => project.revision),
          `${cls}: changes gave every good project first`,
        ).toEqual(good.map((_, index) => index + 1));
      }

      // (b2): an append that answers one too many, or one too few.
      for (const off of [1, -1, 2 + ((scene.picks[3] ?? 0) % 5)]) {
        const { membership } = yield* serviceOver((inner) => wrongRevisionLog(inner, off));
        const exit = yield* Effect.exit(membership.submit(items[0]?.signed ?? fail()));
        const message = defectMessage(exit) ?? "";
        const right = 1;

        expect(message, `off by ${off}: it dies naming the right revision`).toContain(`${right}`);
        expect(message, `off by ${off}: and the one the log answered`).toContain(
          `${Math.max(0, right + off)}`,
        );
        expect(
          Exit.isFailure(exit) && unavailability(exit) === undefined,
          `off by ${off}: a defect`,
        ).toBe(true);
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// U4. Plant: retry with no bound (the law times out); retry 7 times (the clears-on-8th line is red).
it.effect(
  "U4 scenario: a log whose append conflicts every time makes submit die after 8 appends, keeping nothing, and one that clears on the 8th try lands",
  () =>
    // scenario: two stand-in logs; the count of 8 is the rule, not a drawn input.
    Effect.gen(function* () {
      const { items } = submittedFor({
        salt: new Uint8Array(32).fill(3),
        project: "u4",
        other: "u4",
        human: "u4",
        picks: [1],
        ...fixedAgents,
      });
      const signed = items[0]?.signed ?? fail();

      const always = counts();
      const { inner, membership } = yield* serviceOver((log) =>
        conflictingLog(log, Number.POSITIVE_INFINITY, always),
      );
      const exit = yield* Effect.exit(membership.submit(signed));

      expect(defectMessage(exit), "it dies").toBeDefined();
      expect(always.append, "after 8 appends").toBe(8);
      expect(yield* inner.read(MemoryLogHead), "keeping nothing").toEqual([]);

      const seven = counts();
      const cleared = yield* serviceOver((log) => conflictingLog(log, 7, seven));
      const landed = yield* Effect.exit(cleared.membership.submit(signed));

      expect(
        Exit.isSuccess(landed) && landed.value,
        "a conflict that clears on the 8th try lands",
      ).toBe(1);
      expect(seven.append, "on the 8th append").toBe(8);
      expect(
        (yield* cleared.inner.read(MemoryLogHead)).map((each) => bytesOf(each.signed)),
        "kept once",
      ).toEqual([bytesOf(signed)]);
    }),
);
