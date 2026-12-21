// U1 and U2: a store that cannot answer fails `PermissionsUnavailable` with the Ledger's own error as its reason, and a caller tells `BadRow` from the other two.
// They run in memory on every pull request. The stores are stand-ins that fail on every read and count the reads; a cause is a drawn text that is never shown.
import { expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

import {
  causeTexts,
  FAILURE_IDS,
  failures,
  MESSAGES,
  shown,
  unavailability,
} from "./Errors.test-support.ts";
import { SEED } from "./Generators.test-support.ts";
import { Model, Permission, Relation } from "./index.ts";
import { failingStore, type Reads } from "./Store.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

const library = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: { editor: Relation.many(["reader"]) },
    permissions: { edit: (r) => r.union("editor") },
  });

class Editing extends Permission<Editing>()("t2092/errors/Editing", {
  model: library,
  on: "book",
  permission: "edit",
}) {}

// U1. Plant: drop `cause = this.reason`: the cause line is red; die on every failure but `Unreachable`: (q) and (r) are red; fail `Unreachable` as a defect:
// (p) is red; map `BadRow` to `StorageFailed` in the check: (r) is red.
it.effect.prop(
  "U1 unavailable: a store that cannot answer fails PermissionsUnavailable with the Ledger's own error as its reason, its cause and a message naming the tag, for a check and a guard",
  { text: causeTexts },
  ({ text }) =>
    Effect.gen(function* () {
      const each = failures(text);

      expect(
        each.map((one) => one.id),
        "the generator reaches every class of failure",
      ).toEqual(FAILURE_IDS);

      for (const { id, tag, failure } of each) {
        const ran = { count: 0 };

        const checked = yield* Editing.check("reader:ann", "book:dune").pipe(
          Effect.provide(failingStore(failure)),
          Effect.exit,
        );

        const guarded = yield* Effect.sync(() => {
          ran.count += 1;
        }).pipe(
          Editing.guard("reader:ann", "book:dune"),
          Effect.provide(failingStore(failure)),
          Effect.exit,
        );

        for (const [route, exit] of [
          ["check", checked],
          ["guard", guarded],
        ] as const) {
          const error = unavailability(exit);

          expect(error?._tag, `${id}: ${route} fails PermissionsUnavailable`).toBe(
            "PermissionsUnavailable",
          );
          expect(error?.reason, `${id}: ${route}'s reason is the Ledger's own error`).toBe(failure);
          expect(error?.cause, `${id}: ${route}'s cause is that same value`).toBe(failure);
          expect(error?.message, `${id}: ${route}'s message`).toBe(MESSAGES.unavailable(tag));
          expect(shown(exit), `${id}: ${route} shows the tag`).toContain(tag);
        }

        expect(ran.count, `${id}: the step never ran`).toBe(0);
      }
    }),
  check(30),
);

// U2. Plant: leave the reason a plain tag text, so no reason is found: `BadRow` is retried too, and (r) is red; fail with no reason on (p) and (q): they are not
// retried, and both are red.
it.effect.prop(
  "U2 retry: a caller who catches the BadRow reason retries a store that was unreachable or failed and stops at once on a bad row",
  { text: causeTexts },
  ({ text }) =>
    Effect.gen(function* () {
      const retries = 2;

      for (const { id, tag, failure } of failures(text)) {
        const reads: Reads = { count: 0 };

        // A bad row cannot be helped by asking again: it is caught, and the retry sees a success. The other two reasons stay failures and are retried.
        const exit = yield* Editing.check("reader:ann", "book:dune").pipe(
          Effect.as("held"),
          Effect.catchReason("PermissionsUnavailable", "BadRow", () => Effect.succeed("stopped")),
          Effect.retry({ times: retries }),
          Effect.provide(failingStore(failure, reads)),
          Effect.exit,
        );

        const bad = tag === "BadRow";

        expect(
          Exit.isSuccess(exit) && exit.value,
          `${id}: a bad row is caught and stops the retry`,
        ).toBe(bad ? "stopped" : false);
        expect(unavailability(exit)?.reason, `${id}: the others give up with the reason`).toBe(
          bad ? undefined : failure,
        );
        expect(reads.count, `${id}: a bad row is read once, the others again and again`).toBe(
          bad ? 1 : retries + 1,
        );
      }
    }),
  check(30),
);
