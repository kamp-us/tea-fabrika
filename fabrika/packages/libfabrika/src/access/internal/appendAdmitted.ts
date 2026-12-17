/**
 * Checks that a key belongs, then writes, in one synchronous ledger transaction.
 */
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import * as Match from "effect/Match";
import * as Result from "effect/Result";

import type { LedgerError } from "../../ledger/Ledger.ts";
import { LedgerTransaction, type LedgerTurn } from "../../ledger/LedgerTransaction.ts";
import { Appended, type Line } from "../../ledger/Log.ts";
import type { Rev } from "../../Rev.ts";
import { short } from "../../telemetry/Trace.ts";
import { type Access, type Folded, admitted, members } from "../Access.ts";
import { allows, EMPTY } from "../AccessFold.ts";
import { NotGranted } from "../SessionManager.ts";
import { decodeMemberEntry } from "./decodeMemberEntry.ts";

type Write = { readonly stream: string; readonly id: string; readonly line: Line };

type Confirmed = { readonly rev: Rev; readonly folded: Folded; readonly access: Access };

const empty: Confirmed = { rev: 0, folded: EMPTY, access: members(EMPTY) };

const appendInTurn = (
  turn: LedgerTurn,
  before: Confirmed,
  key: string,
  write: Write,
): {
  readonly confirmed: Confirmed;
  readonly result: Result.Result<Appended, LedgerError | NotGranted>;
} => {
  let rev = before.rev;
  let folded = before.folded;

  for (const entry of turn.read("gateway/access", rev)) {
    const event = decodeMemberEntry(entry);

    if (Result.isFailure(event)) {
      return { confirmed: before, result: Result.fail(event.failure) };
    }

    if (event.success !== null) {
      folded = Result.getOrElse(allows(folded, event.success), () => folded);
    }

    rev = entry.rev;
  }

  const access = folded === before.folded ? before.access : members(folded);
  const confirmed = { rev, folded, access };
  const result =
    "reason" in admitted(access, key)
      ? Result.fail(NotGranted.make({}))
      : Result.succeed(Appended.cases.placed.make(turn.append(write.stream, write.id, write.line)));

  return { confirmed, result };
};

const append = Effect.fn("authorization.appendAdmitted")(
  function* (
    transaction: LedgerTransaction["Service"],
    start: () => Confirmed,
    publish: (confirmed: Confirmed) => void,
    key: string,
    write: Write,
  ) {
    yield* Effect.annotateCurrentSpan(
      short({ "fab.authorization.id": write.id, "fab.authorization.stream": write.stream }),
    );

    const { confirmed, result } = yield* transaction.transact((turn) =>
      appendInTurn(turn, start(), key, write),
    );
    publish(confirmed);
    const appended = yield* Effect.fromResult(result);
    yield* Effect.annotateCurrentSpan("fab.authorization.outcome", "placed");

    return appended;
  },
  Effect.tapError((error) =>
    Effect.annotateCurrentSpan(
      "fab.authorization.outcome",
      Match.valueTags(error, {
        NotGranted: () => "not_granted",
        LedgerError: ({ reason }) => reason,
      }),
    ),
  ),
);

/**
 * Appends a line to a stream only if the key is admitted by the membership as it stands now.
 *
 * **Details**
 *
 * Inside one transaction it reads every row of `gateway/access` from the start, skips rows whose
 * tag is not a membership event, folds the rest, and asks `admitted` about the key. If the key may
 * dial, it appends the line and returns it as `placed`. The check and the write share the
 * transaction, so membership cannot change between them. It needs `LedgerTransaction`, and adds
 * span fields for the id, the stream and the outcome (`placed`, `not_granted` or the ledger
 * error's reason).
 *
 * **Gotchas**
 *
 * A membership row that does not decode fails the write with a `LedgerError` of reason `bad_row`.
 * A key that is not admitted fails with `NotGranted` and nothing is written.
 *
 * @category combinators
 */
export const appendAdmitted = Effect.fnUntraced(function* (key: string, write: Write) {
  const transaction = yield* LedgerTransaction;

  return yield* append(transaction, () => empty, Function.constVoid, key, write);
});

/** One confirmed membership prefix for the Gateway that owns this transaction service.
 * @internal
 */
export const makeAppendAdmitted = (transaction: LedgerTransaction["Service"]) => {
  let kept = empty;

  const publish = (confirmed: Confirmed) => {
    // A turn can finish ringing after a later turn has already published.
    if (confirmed.rev > kept.rev) {
      kept = confirmed;
    }
  };

  return (key: string, write: Write) => append(transaction, () => kept, publish, key, write);
};
