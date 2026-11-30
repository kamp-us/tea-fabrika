/**
 * A signed change with the time the membership log kept it at.
 *
 * **Details**
 *
 * `Membership` reads its `Clock` once per try, decides with that time and keeps it with the change, so `project.apply` never reads a clock and a replay a week
 * later decides as the first one did. The time is plain milliseconds since 1970, as the Ledger's `arrivedAt`. No rule asks that times rise: two services on one
 * log may have clocks a little apart.
 */
import { Schema } from "effect";
import { Signed } from "./Signed.ts";

/**
 * One kept change: the signed change, and the membership log's time when it was decided and kept.
 *
 * @category models
 */
export class Kept extends Schema.Class<Kept, { readonly brand: unique symbol }>("@kalfa/identity/Kept")({
  signed: Signed,
  /** The membership log's time when the change was decided and kept, in whole milliseconds since 1970. */
  keptAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}) {}

/**
 * The one text a log keeps a kept change as: JSON of the signed change, as `Signed.Json` writes it, and the time.
 *
 * @category codecs
 */
export const Json = Schema.fromJsonString(Kept);
