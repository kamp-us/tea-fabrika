/**
 * A signed change with the time the membership log kept it at, and the sender the gateway stamped on it, when one was handed over.
 *
 * **Details**
 *
 * `Membership` reads its `Clock` once per try, decides with that time and keeps it with the change, so `project.apply` never reads a clock and a replay a week
 * later decides as the first one did. The time is plain milliseconds since 1970, as the Ledger's `arrivedAt`. No rule asks that times rise: two services on one
 * log may have clocks a little apart. The stamp is kept the same way: a `rotated` needs it, and a replay must see it as the first try did. A kept change with
 * no stamp writes no `sentBy` key, so its text is the one it was before stamps were kept.
 */
import { Schema } from "effect";

import { KeyId, HumanId } from "./Ids.ts";
import { Sender } from "./Sender.ts";
import { Signed } from "./Signed.ts";

/**
 * One kept change: the signed change, the membership log's time when it was decided and kept, and the sender the gateway stamped, if any.
 *
 * @category models
 */
export class Kept extends Schema.Class<Kept, { readonly brand: unique symbol }>(
  "@kalfa/identity/Kept",
)({
  signed: Signed,
  /** The membership log's time when the change was decided and kept, in whole milliseconds since 1970. */
  keptAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The sender the gateway stamped on the input that carried this change, when one was handed over. Never a sender the input claimed. */
  sentBy: Schema.optionalKey(
    Schema.Union([Sender, Schema.TaggedStruct("hands", { key: KeyId, actsFor: HumanId })]),
  ),
}) {}

/**
 * The one text a log keeps a kept change as: JSON of the signed change, as `Signed.Json` writes it, the time, and the stamp when there is one.
 *
 * @category codecs
 */
export const Json = Schema.fromJsonString(Kept);
