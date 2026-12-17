// U1, U2 and E1: a log that cannot answer makes view, submit and changes fail IdentityUnavailable with the Ledger's own error as its reason, a caller tells
// BadRow from the other two, and the error crosses a wire with its reason's tag and a hidden cause. They run in memory on every pull request, on stand-ins
// over the memory log that fail on one call; a cause is a drawn text that is never shown.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Redacted, Schema, Stream } from "effect";

import { IdentityUnavailable } from "./Errors.ts";
import { sceneTexture, submittedFor } from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { between, idText, SEED } from "./Keys.test-support.ts";
import {
  CALLS,
  counts,
  FAILURE_TAGS,
  failingLog,
  failures,
  serviceOver,
  unavailability,
} from "./Log.test-support.ts";

const ZERO = Revision.make(0);

/** Which calls of the service a failing port call reaches: a read is every call's catch-up, an append only a submit's, a wait only a stream's. */
const REACHES = {
  read: ["view", "submit", "changes"],
  append: ["submit"],
  wait: ["changes"],
} as const;

// U1. Plant: drop `cause = this.reason`; map `BadRow` to `StorageFailed`; die on `wait`'s failure.
it.effect.prop(
  "U1 unavailable: for each failure of the Ledger on each of read, append and wait, the calls it reaches fail IdentityUnavailable whose reason and cause are that same value and whose message names its tag, and a failed submit keeps nothing",
  { scene: sceneTexture, text: idText(1, 30) },
  ({ scene, text }) =>
    Effect.gen(function* () {
      const created = submittedFor(scene).items[0]?.signed;

      if (created === undefined) {
        return expect.fail("a history has a created change");
      }

      const seen = new Set<string>();

      for (const { tag, failure } of failures(text)) {
        for (const call of CALLS) {
          for (const route of REACHES[call]) {
            const { inner, membership } = yield* serviceOver((log) =>
              failingLog(log, call, failure, counts()),
            );
            const exit = yield* Effect.exit(
              route === "view"
                ? membership.view
                : route === "submit"
                  ? membership.submit(created)
                  : Stream.runDrain(membership.changes),
            );
            const error = unavailability(exit);
            const where = `${tag} on ${call}, through ${route}`;

            expect(error?.reason, `${where}: the reason is the Ledger's own error`).toBe(failure);
            expect(error?.cause, `${where}: the cause is that same value`).toBe(failure);
            expect(error?.message, `${where}: the message names the tag`).toBe(
              `identity could not be read: ${tag}`,
            );
            expect(yield* inner.read(ZERO), `${where}: nothing is kept`).toEqual([]);
            seen.add(`${tag} ${call}`);
          }
        }
      }

      expect(seen.size, "every class on every call").toBe(FAILURE_TAGS.length * CALLS.length);
    }),
  { arbitrary: { runs: 30, seed: SEED } },
);

// U2. Plant: make the reason plain tag text, so no reason is found and BadRow is retried.
it.effect.prop(
  "U2 retry: a caller that retries on Unreachable and StorageFailed and stops on BadRow lands a log that failed 1 to 3 times on a later try, and never retries a bad row",
  { text: idText(1, 30), times: between(1, 3) },
  ({ text, times }) =>
    Effect.gen(function* () {
      for (const { tag, failure } of failures(text)) {
        const reads = counts();
        const bad = tag === "BadRow";
        const { membership } = yield* serviceOver((log) =>
          failingLog(log, "read", failure, reads, (count) => bad || count <= times),
        );

        const exit = yield* membership.view.pipe(
          Effect.as("answered"),
          Effect.catchReason("IdentityUnavailable", "BadRow", () => Effect.succeed("stopped")),
          Effect.retry({ times: 3 }),
          Effect.exit,
        );

        expect(Exit.isSuccess(exit) && exit.value, `${tag}: how the caller ends`).toBe(
          bad ? "stopped" : "answered",
        );
        expect(reads.read, `${tag}: a bad row is read once, the others until they answer`).toBe(
          bad ? 1 : times + 1,
        );
      }
    }),
  { arbitrary: { runs: 30, seed: SEED } },
);

const Json = Schema.toCodecJson(IdentityUnavailable);

// E1. Plant: type the reason as `Schema.Unknown`.
it.effect.prop(
  "E1 wire: IdentityUnavailable encodes with its reason's tag and the hidden cause written as <redacted>, never its text, and decodes back to the same tag",
  { text: idText(8, 30) },
  ({ text }) =>
    Effect.sync(() => {
      for (const { tag, failure } of failures(text)) {
        const error = new IdentityUnavailable({ reason: failure });
        const written = JSON.stringify(Schema.encodeUnknownSync(Json)(error));
        const back = Schema.decodeUnknownSync(Json)(JSON.parse(written));

        expect(
          JSON.parse(written),
          `${tag}: the tag, the reason's tag and the placeholder`,
        ).toEqual({
          _tag: "IdentityUnavailable",
          reason: { _tag: tag, cause: "<redacted>" },
        });
        expect(written.includes(text), `${tag}: the cause's text is not written`).toBe(false);
        expect(back._tag, `${tag}: read back`).toBe("IdentityUnavailable");
        expect(back.reason._tag, `${tag}: with its reason`).toBe(tag);
        expect(Redacted.isRedacted(back.reason.cause), `${tag}: and a hidden cause`).toBe(true);
        expect(
          Cause.pretty(Cause.fail(error)).includes(text),
          `${tag}: no rendering shows it`,
        ).toBe(false);
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
