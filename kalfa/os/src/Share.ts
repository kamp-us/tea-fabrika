import { HumanId, ProjectId, Sender } from "@kalfa/identity";
import { RoomId } from "@kalfa/kernel";
import { Position } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Schema } from "effect";

const word = Schema.NonEmptyString;
export const Recipient = Schema.Struct({
  project: ProjectId,
  issuer: Process.Id,
  senders: Schema.NonEmptyArray(Sender),
  requester: HumanId,
  agent: Sender.cases.agent,
  room: RoomId,
  start: Process.Id,
  role: word,
  job: word,
  session: word,
  turn: word,
  reference: word,
  delivery: Program.DeliveryId,
  caller: word,
  name: word,
});
export type Recipient = typeof Recipient.Type;
export const Offer = Schema.Struct({ offer: word, recipient: Recipient, since: Position });
export const Outcome = Schema.TaggedUnion({ waiting: {}, ended: {}, delivered: { receipt: word } });
export type Outcome = typeof Outcome.Type;
const check = { offer: word, comparison: word };
export const operations = {
  pendingShares: { room: RoomId },
  openShare: { reference: word },
  verifyShare: check,
  transferShare: { ...check, file: Schema.Json, text: Schema.String },
  settleShare: check,
};
export const Operation = Schema.TaggedUnion(operations);
export type Operation = typeof Operation.Type;
export const Reply = Schema.TaggedUnion({
  pendingShares: { requests: Schema.Array(Recipient) },
  shareOffer: Offer.fields,
  shareResult: { result: Outcome },
  verifiedShare: {},
});
export type Reply = typeof Reply.Type;
