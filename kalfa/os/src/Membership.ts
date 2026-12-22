import {
  type Entry,
  EntryId,
  Position,
  type Prefix,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { Equal, Option, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { kept } from "./Kept.ts";
import {
  Change,
  ChangeResult,
  fingerprint,
  Membership,
  Owner,
  PostAttempt,
} from "./RoutingLedger.ts";
import { failure, keyOf } from "./Send.ts";
import { strict } from "./TreeLedger.ts";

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
/** The request and answer of this receipt, once the whole row is checked. */
const answered = (entry: Entry, scope: Owner) => {
  const { fingerprint: hash, ...saved } = decode(entry.body);
  const { request } = saved;
  if (
    !valid(request, scope) ||
    !stamped(entry, request) ||
    entry.type !== "membership" ||
    entry.id !== keyOf(request.change.send) ||
    hash !== fingerprint(saved)
  )
    throw new Error("bad membership receipt");
  return { saved, hash };
};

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

const membershipOf = kept(() => ({
  states: new Map<string, Membership>(),
  /** The fingerprint of each receipt. */
  seen: new Map<string, string>(),
}));

/** The receipt stream orders all requests. Only actual changes consume a room revision. */
export function membership(
  tx: Transaction,
  prefix: Prefix | undefined,
  scope: Owner,
  stream: string,
) {
  const currentIn =
    (states: ReadonlyMap<string, Membership>) =>
    (senders: Request["senders"]): Membership =>
      states.get(key(senders)) ?? { _tag: "away", revision: zero };
  const id = JSON.stringify([scope.project, scope.root, stream]);
  const { states, seen } = membershipOf(tx, prefix, id, [stream, receipts], (state, next) => {
    const pending = next(stream).filter((e) => e.type === "joined" || e.type === "left");
    let index = 0;
    for (const entry of next(receipts)) {
      const { saved, hash } = answered(entry, scope);
      const { request, ...answer } = saved;
      const { change, senders } = request;
      if (state.seen.has(entry.id)) throw new Error("repeated membership receipt");
      state.seen.set(entry.id, hash);
      if (stream !== "os/rooms/" + change.read.room) continue;
      const expected = decide(currentIn(state.states)(senders), change, () => {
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
      state.states.set(key(senders), answer.result.state);
    }
    if (index !== pending.length) throw new Error("unlinked membership change");
  });
  const current = currentIn(states);
  const apply = (request: Request) => {
    const { change, senders } = request;
    const id = keyOf(change.send);
    if (!valid(request, scope) || stream !== "os/rooms/" + change.read.room)
      return Result.fail(failure("invalid"));
    const kept = seen.get(id);
    if (kept !== undefined) {
      const { saved, hash } = answered(Option.getOrThrow(tx.get(receipts, id)), scope);
      if (hash !== kept) throw new Error("changed membership receipt");
      return Equal.equals(saved.request, request)
        ? Result.succeed(saved.result)
        : Result.fail(failure("conflict"));
    }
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
