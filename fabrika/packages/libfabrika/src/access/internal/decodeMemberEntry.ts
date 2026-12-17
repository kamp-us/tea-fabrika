import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { LedgerError } from "../../ledger/Ledger.ts";
import { type Entry, valueFor } from "../../ledger/Log.ts";
import { MemberEvent } from "../Access.ts";

const known: ReadonlySet<string> = new Set(Rec.keys(MemberEvent.cases));

const decodeEvent = Schema.decodeUnknownResult(MemberEvent);

/** An unknown tag is not a membership event; a malformed known tag is a bad row.
 * @internal
 */
export const decodeMemberEntry = (entry: Entry): Result.Result<MemberEvent | null, LedgerError> =>
  known.has(entry._tag)
    ? Result.mapError(decodeEvent(valueFor(entry)), (cause) =>
        LedgerError.make({ reason: "bad_row", cause }),
      )
    : Result.succeed(null);
