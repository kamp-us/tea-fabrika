/** What a laptop asks its project about approvals and passkeys, as messages on their verified connection. */
import { HumanId, PasskeyId, Presence, ProjectId } from "@kalfa/identity";
import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Schema } from "effect";

/** One more life that a member may give a service that ran out of restarts. It is read from the facts and never saved. */
export const Offer = Schema.Struct({
  project: ProjectId,
  computer: Process.Place,
  name: Process.Name,
  id: Process.Id,
  /** The life that failed last. An approval is for this failure alone. */
  failed: Process.Pid,
  /** When its restarts ran out, in milliseconds since 1970. */
  since: Schema.Int,
});
export type Offer = typeof Offer.Type;

const request = Program.DeliveryId;
export const operations = {
  /** This person's passkeys, and whether they may add one. */
  passkeys: {},
  addPasskey: { request },
  /** Trades the code the page shows for the passkey behind it, for the laptop to sign. */
  newPasskey: { request, code: Schema.String },
  grantPasskey: { signed: Schema.NonEmptyString },
  checkPasskey: { request },
  lookPasskey: { request },
  /** Every restart that waits for a member's approval. */
  restarts: {},
  /** Asks to restart the process that has this name, or the exact failure that a shown offer named. */
  restart: { request, name: Process.Name, offer: Schema.optionalKey(EntryId) },
};
export const Operation = Schema.TaggedUnion(operations);
export type Operation = typeof Operation.Type;

/** Whether a person may add a first passkey. `held` is said to one who has one, or had one. */
export const May = Schema.TaggedUnion({
  yes: {},
  no: { reason: Schema.Literals(["held", "notMember"]) },
});
export type May = typeof May.Type;
/** A time that a calendar can show. */
const Added = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8_640_000_000_000_000 }));
const keys = Schema.Array(Schema.Struct({ added: Added, in: Schema.Boolean }));
const page = { link: Schema.String, until: Schema.Int };
export const Reply = Schema.TaggedUnion({
  /** The host was given no address, so it approves nothing. */
  noPage: {},
  passkeys: { name: Schema.String, may: May, keys },
  addPage: page,
  /** The code goes to the page alone: a prompt that knew it could sign for whoever opened the link first. */
  registered: { key: PasskeyId, passkey: Presence.Registration },
  wrongCode: {},
  granted: { human: HumanId, added: Added },
  cannotAdd: { name: Schema.String, may: May.cases.no, keys },
  checkPage: {
    ...page,
    name: Schema.String,
    code: Schema.String,
    added: Schema.Array(Added),
  },
  noPasskey: {},
  restarts: { name: Schema.String, offers: Schema.Array(Offer) },
  restartPage: {
    ...page,
    name: Schema.String,
    code: Schema.String,
    added: Schema.Array(Added),
    offer: Offer,
  },
  /** The one attempt that is saved for this failure. `mine` when this very request was approved. */
  restarted: {
    name: Process.Name,
    human: HumanId,
    at: Schema.Int,
    next: Process.Pid,
    mine: Schema.Boolean,
  },
  /** `missing`: the version it ran is not installed on the project's computer now. */
  noRestart: { name: Process.Name, reason: Schema.Literals(["nothing", "missing"]) },
  waiting: {},
  over: { line: Schema.NonEmptyString, unknown: Schema.optionalKey(Schema.Literal(true)) },
  gone: {},
  busy: {},
});
export type Reply = typeof Reply.Type;
