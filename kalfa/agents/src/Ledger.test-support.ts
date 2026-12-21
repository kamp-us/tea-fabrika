import { Ledger, type RemoteLedger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Context, Effect, Layer, Stream } from "effect";

import { type Harness, type SessionId, NoSession, TurnId } from "./index.ts";
import { type Check, makeHistory } from "./ledger.ts";
import { draw, layer } from "./Peer.test-support.ts";

export const inputs = { ...draw, id: TurnId };
export const now = { startImmediately: true };
export const normal = { stopReason: "end_turn" };
export const zero = Revision.make(0);
export const read = (book: RemoteLedger["Service"], id: SessionId) =>
  Stream.runCollect(book.read("session/" + id, zero));

export const memory = (provider: Layer.Layer<Ledger> = Memory.layer()) =>
  Effect.map(Layer.build(provider), Context.get(Ledger));

export const identity = { caller: "private-caller", job: "private-job" };
export const permit: Check = () => Effect.succeed(identity);
export const lookup: Check = (request) =>
  request.operation === "start" ? new NoSession() : Effect.succeed(identity);

// A new core, scope and adapter over the same store. No hidden connection survives a restart.
export const service = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  row: Harness,
  check: Check = permit,
) {
  const context = yield* Layer.build(layer({ first: row }));
  return yield* Effect.provide(makeHistory(book, check), context);
});
