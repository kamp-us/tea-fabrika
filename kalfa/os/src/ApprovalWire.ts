/** What a laptop asks its project about approvals and passkeys, as messages on their verified connection. */
import { HumanId, PasskeyId, Presence } from "@kalfa/identity";
import { Program } from "@kalfa/program";
import { Schema } from "effect";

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
  waiting: {},
  over: { line: Schema.NonEmptyString, unknown: Schema.optionalKey(Schema.Literal(true)) },
  gone: {},
  busy: {},
});
export type Reply = typeof Reply.Type;
