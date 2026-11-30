/**
 * What a project answers with when it does not take a change: the reason and nothing else.
 *
 * **Details**
 *
 * A refusal goes to whoever sent the change, so it says nothing the sender did not already know: no body, no signature, no key text.
 */
import { Schema } from "effect";

/**
 * The twelve reasons a change is refused.
 *
 * @category models
 */
export const Reason = Schema.Literals([
  "NotAChange",
  "NotCreated",
  "AlreadyCreated",
  "OtherProject",
  "UnknownKey",
  "KeyOut",
  "BadSignature",
  "NotHuman",
  "KeyKnown",
  "NotIn",
  "SelfRevoke",
  "SheetNotRevoked",
]);

export type Reason = typeof Reason.Type;

/**
 * A change the project does not take, and why.
 *
 * @category refusals
 */
export class ChangeRefused extends Schema.TaggedError<ChangeRefused, { readonly brand: unique symbol }>()(
  "ChangeRefused",
  { reason: Reason },
) {}
