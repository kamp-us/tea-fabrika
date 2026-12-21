/**
 * Identity's slot on a Ledger entry. The gateway or computer supplies every sender, or the command signs for itself.
 */
import { Option, Schema } from "effect";

import { Sender } from "./Sender.ts";
import { Signed } from "./Signed.ts";

// The saved name is computer. Sign-in and the membership log still call this client hands.
const SavedSender = Schema.Union([
  Sender.cases.window,
  Schema.Struct({
    ...Sender.cases.hands.fields,
    _tag: Schema.Literal("computer").transform("hands"),
  }),
  Sender.cases.command,
  Sender.cases.agent,
]);

const Sent = Schema.TaggedUnion({
  stamped: { senders: Schema.NonEmptyArray(SavedSender) },
  direct: { sender: Sender.cases.command, signature: Signed.fields.signature },
});

const strict = { onExcessProperty: "error" } as const;

/** Encode just this slot and keep no reference to a caller's list. */
export const encode = Schema.encodeOption(Sent, strict);

export const decode = Schema.decodeUnknownOption(Sent, strict);

/**
 * Which path wrote a complete slot, or none for an absent, malformed or mixed slot. This does not verify a signature.
 *
 * @category destructors
 */
export const readOrigin = (slot: unknown): Option.Option<"stamped" | "direct"> =>
  Option.map(decode(slot), (sent) => sent._tag);
