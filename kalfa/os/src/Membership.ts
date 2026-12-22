import { EntryId, Position, Revision, type Entry, type Transaction } from "@kalfa/ledger";
import { Equal, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import {
  Change,
  ChangeResult,
  fingerprint,
  Membership,
  Owner,
  PostAttempt,
} from "./RoutingLedger.ts";
import { failure, keyOf } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";

const receipts = "os/room-membership";
const zero = Revision.make(0);
const Request = Schema.Struct({
  change: Change,
  origin: Owner,
  senders: PostAttempt.fields.senders,
});
type Request = typeof Request.Type;
const Receipt = Schema.Struct({
  request: Request,
  result: ChangeResult,
  position: Schema.optionalKey(Position),
  fingerprint: Schema.String,
});
const decode = Schema.decodeUnknownSync(Receipt, strict);
const idOf = ({ send }: Change) => EntryId.make("membership-" + fingerprint(send));
const key = (chain: Request["senders"]) => fingerprint(readersOf(chain)[0]);
const event = (request: Request) => ({
  type: Change.guards.join(request.change) ? "joined" : "left",
  body: request,
});
const valid = ({ origin, senders, change }: Request, scope: Owner) =>
  scope.project === origin.project &&
  scope.root === origin.root &&
  change.read.project === origin.project &&
  Equal.equals(change.read.readers, readersOf(senders)) &&
  Owner.match(origin, {
    project: ({ root }) => change.send.issuer === root,
    personal: ({ sender, issuer }) =>
      change.send.issuer === issuer && Equal.equals(senders.at(-1), sender),
  });
const stamped = (entry: Entry, request: Request) =>
  Equal.equals(entry.metadata.writer, { _tag: "runner" }) &&
  Equal.equals(entry.metadata.identity, { _tag: "stamped", senders: request.senders });

function decide(
  state: Membership,
  change: Change,
  append: () => { revision: Revision; position: Position },
) {
  if (state.revision !== change.expected) return { result: { _tag: "obsolete", state } } as const;
  const join = Change.guards.join(change);
  if (join === Membership.guards.joined(state)) return { result: { _tag: "kept", state } } as const;
  const { revision, position } = append();
  const next: Membership = join
    ? { _tag: "joined", revision, start: revision, join: idOf(change) }
    : { _tag: "away", revision };
  return { result: { _tag: "kept", state: next }, position } as const;
}

/** The receipt stream orders all requests. Only actual changes consume a room revision. */
export function membership(
  tx: Transaction,
  scope: Owner,
  stream: string,
  entries: readonly Entry[],
) {
  const states = new Map<string, Membership>();
  const current = (senders: Request["senders"]): Membership =>
    states.get(key(senders)) ?? { _tag: "away", revision: zero };
  const pending = entries.filter((e) => e.type === "joined" || e.type === "left");
  const seen = new Map<string, typeof Receipt.Type>();
  let index = 0;
  for (const entry of Result.getOrThrow(rows(tx, receipts))) {
    const { fingerprint: hash, ...saved } = decode(entry.body);
    const { request, ...answer } = saved;
    const { change, senders } = request;
    if (
      !valid(request, scope) ||
      !stamped(entry, request) ||
      entry.type !== "membership" ||
      entry.id !== keyOf(change.send) ||
      seen.has(entry.id) ||
      hash !== fingerprint(saved)
    )
      throw new Error("bad membership receipt");
    seen.set(entry.id, { ...saved, fingerprint: hash });
    if (stream !== "os/rooms/" + change.read.room) continue;
    const expected = decide(current(senders), change, () => {
      const row = pending[index++];
      const { type, body } = event(request);
      if (
        !row ||
        row.id !== idOf(change) ||
        row.position + 1 !== entry.position ||
        row.type !== type ||
        !stamped(row, request) ||
        !Equal.equals(row.body, body)
      )
        throw new Error("bad membership change");
      return row;
    });
    if (!Equal.equals(answer, expected)) throw new Error("incorrect membership result");
    states.set(key(senders), answer.result.state);
  }
  if (index !== pending.length) throw new Error("unlinked membership change");
  const apply = (request: Request) => {
    const { change, senders } = request;
    const id = keyOf(change.send);
    if (!valid(request, scope) || stream !== "os/rooms/" + change.read.room)
      return Result.fail(failure("invalid"));
    const prior = seen.get(id);
    if (prior)
      return Equal.equals(prior.request, request)
        ? Result.succeed(prior.result)
        : Result.fail(failure("conflict"));
    const answer = decide(current(senders), change, () =>
      Result.getOrThrow(tx.append(stream, idOf(change), event(request))),
    );
    const saved = { request, ...answer };
    Result.getOrThrow(
      tx.append(receipts, id, {
        type: "membership",
        body: { ...saved, fingerprint: fingerprint(saved) },
      }),
    );
    return Result.succeed(answer.result);
  };
  return { current, apply };
}
