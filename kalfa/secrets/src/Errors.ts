/**
 * The failures of a secret's use and of an app's start. A store that cannot answer and a recorder that cannot write come first, as the
 * store's side has them. A caller then meets a secret that is missing, a secret that is unavailable, a use the ledger refused, a generate
 * whose item is taken, a store that will not make a key, and a route that stops the start.
 *
 * **Details**
 *
 * A cause may quote a value, as a store's own client does when it reports what it read. So each failure holds its cause as a
 * `Hidden.Cause`, a `Redacted` that no rendering shows and that every codec writes as `<redacted>`, `Schema.toCodecJson` included: a
 * caller makes it with `Redacted.make(cause)`, and code that needs the cause reads it on purpose, with `Redacted.value(error.cause)`. A
 * cause that is not hidden does not compile.
 */
import * as Hidden from "@kalfa/diagnostics/Hidden";
// The Ledger's error classes, and nothing else of it: a slot on a ledger fails with them as they are (decision 2775).
import {
  AdmissionRefused,
  BadRow,
  IdReused,
  StorageFailed,
  TooBig,
  Unreachable,
} from "@kalfa/ledger";
import { Schema } from "effect";

import * as Name from "./Name.ts";

/**
 * A secret store could not answer, such as a store whose backend was unreachable. It says nothing of any value, and its cause is
 * hidden.
 *
 * @category errors
 */
export class StoreFailed extends Schema.TaggedError<
  StoreFailed,
  { readonly brand: unique symbol }
>()("StoreFailed", {
  cause: Hidden.Cause,
  hint: Schema.optionalKey(
    Schema.Literals([
      "Use a folder you own with mode 700 and files you own with mode 600. Remove extra access grants.",
      "Give only your Windows user access to this folder and file. Check inherited permissions.",
      "Owner-only access could not be verified on this system.",
    ]),
  ),
}) {
  override get message() {
    return this.hint ?? super.message;
  }
}

/**
 * A recorder could not write a fact. It says nothing of any value, and its cause is hidden.
 *
 * @category errors
 */
export class RecordFailed extends Schema.TaggedError<
  RecordFailed,
  { readonly brand: unique symbol }
>()("RecordFailed", { cause: Hidden.Cause }) {}

/**
 * A secret's store answered, and there is nothing to give: nothing is held at the item, or what is held is the other kind. It names the
 * secret, the store and the item, which are public, and says why. It holds no value.
 *
 * @category errors
 */
export class SecretMissing extends Schema.TaggedError<
  SecretMissing,
  { readonly brand: unique symbol }
>()("SecretMissing", {
  secret: Name.SecretName,
  store: Name.StoreId,
  item: Schema.String,
  reason: Schema.Literals(["absent", "kind", "algorithm"]),
}) {}

/**
 * A generate found the routed item holding something already: a value, a key a person put there, or a key made before. It names the
 * secret, the store and the item, which are public, and holds no value. Nothing was made.
 *
 * @category errors
 */
export class NameTaken extends Schema.TaggedError<NameTaken, { readonly brand: unique symbol }>()(
  "NameTaken",
  {
    secret: Name.SecretName,
    store: Name.StoreId,
    item: Schema.String,
  },
) {}

/**
 * The store answered a generate or a rotate and will not do it, and a retry will not help: its own login does not allow it (`login`), or
 * it cannot make a key of the algorithm (`algorithm`). Nothing was made.
 *
 * @category errors
 */
export class StoreCannot extends Schema.TaggedError<
  StoreCannot,
  { readonly brand: unique symbol }
>()("StoreCannot", {
  secret: Name.SecretName,
  store: Name.StoreId,
  reason: Schema.Literals(["login", "algorithm"]),
}) {}

/**
 * What a slot fails with when it cannot write or read: its own failure, or the Ledger's.
 *
 * @category errors
 */
export type SlotFailure = RecordFailed | Unreachable | StorageFailed | BadRow;

/**
 * What a slot fails with when the Ledger will not keep what it wrote.
 *
 * @category errors
 */
export type SlotRefusal = AdmissionRefused | TooBig | IdReused;

/**
 * A secret could not be used now: its store could not answer, or the use could not be recorded, by a slot of its own or by the Ledger,
 * which could not be reached, could not store it, or holds a row it cannot read back. The reason is that failure, whose cause is hidden,
 * and no value is given. A caller tells the broken row, which a retry cannot help, from the rest with
 * `Effect.catchReason("SecretsUnavailable", "BadRow", ...)`.
 *
 * **Details**
 *
 * The reason is also the error's JavaScript `cause`, so a printed error and a failed span's exception name the failure and end at the
 * placeholder of its hidden cause. The wire holds the reason alone.
 *
 * @category errors
 */
export class SecretsUnavailable extends Schema.TaggedError<
  SecretsUnavailable,
  { readonly brand: unique symbol }
>()("SecretsUnavailable", {
  secret: Name.SecretName,
  store: Name.StoreId,
  reason: Schema.Union([StoreFailed, RecordFailed, Unreachable, StorageFailed, BadRow]),
}) {
  override readonly cause = this.reason;
}

/**
 * The Ledger will not keep a use's entry: an admission said no, the entry is over the size limit, or its id is kept already with another
 * body. The use gives no value and no signature. The reason is the Ledger's refusal, and also the error's JavaScript `cause`.
 *
 * **Details**
 *
 * `IdReused` on a key's life means the name met one version from two stores, or a forged entry sits under that version's id. A retry
 * does not help: the refusal stands until the stream or the route changes.
 *
 * @category errors
 */
export class SecretsRefused extends Schema.TaggedError<
  SecretsRefused,
  { readonly brand: unique symbol }
>()("SecretsRefused", {
  secret: Name.SecretName,
  store: Name.StoreId,
  reason: Schema.Union([AdmissionRefused, TooBig, IdReused]),
}) {
  override readonly cause = this.reason;
}

/**
 * The app declares a secret that no route points anywhere. It stops the start, naming the secret.
 *
 * @category errors
 */
export class RouteMissing extends Schema.TaggedError<
  RouteMissing,
  { readonly brand: unique symbol }
>()("RouteMissing", { secret: Name.SecretName }) {}

/**
 * A route that cannot work, found when the app starts. The reason says what is wrong: `store` for a store no one listed, `item` for an
 * item the store does not read, `port` for a store that cannot do what the secret needs, which the `port` names (`generates` for a
 * generated key whose store cannot make keys), and `place` for a signing key whose store sits in a place looser than the key accepts,
 * which the `place` names. A store in the wrong table is `scope`. A name in both tables is `duplicate`.
 *
 * @category errors
 */
export class RouteRefused extends Schema.TaggedError<
  RouteRefused,
  { readonly brand: unique symbol }
>()("RouteRefused", {
  secret: Name.SecretName,
  store: Name.StoreId,
  reason: Schema.Literals(["store", "item", "port", "place", "scope", "duplicate"]),
  port: Schema.optional(Schema.Literals(["holds", "signs", "generates"])),
  place: Schema.optional(Schema.Literals(["store", "runtime", "memory"])),
}) {}
