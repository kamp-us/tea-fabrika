import { HumanId } from "@kalfa/identity";
import { EntryId, type Ledger, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Option, Result, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";

import { write } from "../ledger/history.ts";
import { Work } from "../program/agent.ts";
import { key, type Origin, type PreparedIssue, putIssue } from "../program/work.ts";
import { NoSession, Session } from "../values.ts";

/** Whose home one name is. The name is made from the job, so two jobs never ask for the same one. */
const Allocation = Schema.Struct({
  start: Process.Id,
  work: Work,
  caller: Schema.NonEmptyString,
  owner: HumanId,
  harness: Schema.NonEmptyString,
  permissions: Session.fields.permissions,
});
type Allocation = typeof Allocation.Type;
const decode = Schema.decodeUnknownOption(Allocation, { onExcessProperty: "error" });
const same = Schema.toEquivalence(Allocation);
const stream = "agents/allocations";

/** SHA-256 of a job's key, as 64 hex characters. A home's row, folder, container and volume are all named by it. */
export const digestOf = Effect.fnUntraced(function* (origin: Origin) {
  const digest = yield* Digest.Digest;
  return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(key(origin)));
}, Effect.provide(Digest.layerWebCrypto));

/** The saved allocation is this one. With `issue` a new job gets one, in the same step as its request. */
export const bind = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  digest: string,
  allocation: Allocation,
  issue?: PreparedIssue,
) {
  if (!Schema.is(Allocation)(allocation)) return yield* new NoSession();
  const id = EntryId.make(digest);
  const ok = yield* write(
    book.transaction((tx) => {
      const saved = tx.get(stream, id);
      if (Option.isSome(saved)) {
        const { type, body } = saved.value;
        if (type !== "allocated" || !Option.exists(decode(body), (old) => same(allocation, old)))
          return false;
      } else {
        if (!issue) return false;
        const allocated = tx.append(stream, id, {
          type: "allocated",
          body: Schema.encodeSync(Allocation)(allocation),
        });
        if (Result.isFailure(allocated)) throw allocated.failure;
      }
      // The Ledger rolls back the whole step on a thrown refusal.
      if (issue) {
        const issued = putIssue(tx, issue);
        if (Result.isFailure(issued)) throw issued.failure;
        return issued.success;
      }
      return true;
    }),
  );
  if (!ok) return yield* new NoSession();
}, Effect.withTracerEnabled(false));

/** The harness that this home's sessions run in. */
export const harnessOf = Effect.fnUntraced(function* (book: Ledger["Service"], digest: string) {
  const saved = yield* write(book.transaction((tx) => tx.get(stream, EntryId.make(digest))));
  return Option.getOrUndefined(
    Option.map(
      Option.flatMap(saved, ({ body }) => decode(body)),
      ({ harness }) => harness,
    ),
  );
}, Effect.withTracerEnabled(false));

/** Whose home this is. */
export const originOf = (tx: Transaction, id: EntryId): Option.Option<Origin> =>
  Option.map(
    Option.flatMap(tx.get(stream, id), ({ body }) => decode(body)),
    ({ start, work, caller }) => ({ start, work, caller }),
  );

/** Whether the saved allocation belongs to this start, work and caller. */
export const owns = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  digest: string,
  { start, work, caller }: Origin,
) {
  const saved = yield* write(book.transaction((tx) => tx.get(stream, EntryId.make(digest))));
  return Option.exists(
    Option.flatMap(saved, ({ body }) => decode(body)),
    (old) => same(old, { ...old, start, work, caller }),
  );
}, Effect.withTracerEnabled(false));
