/**
 * The access machine stepped synchronously, so a fold runs inside a ledger transaction.
 *
 * **Details**
 *
 * It sends `fold` messages through `applyCell` and reads the reply. It never builds or edits a
 * Model itself.
 */
import { applyCell } from "@demlik/tea";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { LedgerError } from "../ledger/Ledger.ts";
import { type Entry, valueFor } from "../ledger/Log.ts";
import type { Access, Folded, Reason } from "./Access.ts";
import { access, Fold, MemberEvent, members } from "./Access.ts";

const known: ReadonlySet<string> = new Set(Rec.keys(MemberEvent.cases));

const decodeEvent = Schema.decodeUnknownResult(MemberEvent);

/** An unknown tag is not a membership event; a malformed known tag is a bad row.
 * @internal
 */
export const decodeMemberEntry = (entry: Entry): Result.Result<MemberEvent | null, LedgerError> =>
  known.has(entry._tag)
    ? Result.mapError(decodeEvent(valueFor(entry)), (cause) => LedgerError.make({ reason: "bad_row", cause }))
    : Result.succeed(null);

/**
 * The Model before any event: the machine's own init, which is `unfounded`.
 *
 * @category models
 */
export const EMPTY: Folded = access.init(null, {})[0];

const step = (model: Folded, event: MemberEvent): Folded => {
  const [next] = applyCell(access, model, Fold.make({ event }));

  return next;
};

/**
 * Returns the Model after an event, or the reason the event changes nothing.
 *
 * **Details**
 *
 * It is the one rule: `foldAccess` skips what it refuses, and `ClientManager.write` answers with
 * it, so the door and the view never drift.
 *
 * **Gotchas**
 *
 * An event whose id was already taken is accepted and leaves the Model as it was. Any event but
 * `founded` is refused with `not_member` on an unfounded Model.
 *
 * @category combinators
 */
export const allows = (model: Folded, event: MemberEvent): Result.Result<Folded, Reason> => {
  const next = step(model, event);

  return next.reply._tag === "accepted" ? Result.succeed(next) : Result.fail(next.reply.reason);
};

/**
 * Returns who belongs after every event in order, each one taken or refused by the machine.
 *
 * **Gotchas**
 *
 * A refused event is skipped without error, so a later event can still be taken.
 *
 * @category combinators
 */
export const foldAccess = (events: ReadonlyArray<MemberEvent>): Access => members(Arr.reduce(events, EMPTY, step));
