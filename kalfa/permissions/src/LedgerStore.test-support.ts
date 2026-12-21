import { defaults, type LedgerAdmission, LedgerMiddleware, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Admission, admission, layer } from "@kalfa/permissions/ledger";
import { Context, Effect, Layer, Option, Schema } from "effect";

import { RelationshipStore } from "./index.ts";
import { model } from "./Relationships.test-support.ts";

const Caller = Context.Reference<string | undefined>("permissions/test/Caller", {
  defaultValue: () => undefined,
});
class Stamp extends LedgerMiddleware.Service<Stamp>()("permissions/test/Stamp", {
  slot: "caller",
}) {}
const stamp = LedgerMiddleware.layer(
  Stamp,
  Effect.map(Caller, (who) => () => Option.fromNullishOr(who)),
);

export const actingAs = <A, E, R>(subject: string, change: Effect.Effect<A, E, R>) =>
  Effect.provideService(change, Caller, subject);

const reader = Schema.is(Schema.TemplateLiteral(["reader:", Schema.String]));
export const identify = ({ metadata }: LedgerAdmission.Incoming) => {
  const subject = metadata[Stamp.slot];
  return reader(subject) ? { subject, contextual: [] } : undefined;
};

export const guardedStore = (library = model, rule = admission(library, identify)) => {
  const ledger = MemoryLedger.layer(defaults, [Admission]).pipe(Layer.provide(rule));
  const remote = LedgerMiddleware.wrapRemote(Stamp).pipe(Layer.provide([ledger, stamp]));
  return Layer.merge(ledger, layer(library).pipe(Layer.provide(remote)));
};

export const storeOn = (remote: RemoteLedger["Service"]) =>
  RelationshipStore.pipe(Effect.provide(layer(model)), Effect.provideService(RemoteLedger, remote));
