/** Who sent the message the current program step handles. */
import { Program } from "@kalfa/program";
import { type Array as Arr, Effect, Option, Schema } from "effect";

import type { Sender } from "./Sender.ts";
import * as Sent from "./Sent.ts";

/**
 * The step has no valid stamp. A signed direct entry has no stamp either.
 *
 * @category errors
 */
export class NoSender extends Schema.TaggedError<NoSender, { readonly brand: unique symbol }>()(
  "NoSender",
  {},
) {}

/**
 * Everyone behind this message in stamped order, each with the human they act for.
 *
 * @category accessors
 */
export const sender: Effect.Effect<
  Arr.NonEmptyReadonlyArray<Sender>,
  NoSender,
  Program.Step
> = Effect.gen(function* () {
  const { metadata } = yield* Program.Step;
  const slot = Sent.decode(metadata["identity"]);

  if (Option.isNone(slot) || slot.value._tag !== "stamped") {
    return yield* new NoSender({});
  }

  return slot.value.senders;
}).pipe(Effect.withSpan("identity.sender"));
