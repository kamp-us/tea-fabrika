import { expect } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import { Effect, Layer, Option, Schema } from "effect";

import { Process, type Program } from "./index.ts";
import { entriesOf } from "./JournalLedger.test-support.ts";
import { InboxLedger, JournalLedger, ProcessLedger, SupervisorLedger } from "./ledger.ts";
import { between, goodNames } from "./Process.test-support.ts";

export const draw = { drawn: goodNames, n: between(2, 25) };
export const place = Process.Place.make("host");
export const ready = Schema.decodeUnknownSync(
  Schema.TaggedStruct("started", { id: Process.Id, pid: Process.Pid }),
);

export const on = <A, E, R>(ledger: RemoteLedger["Service"], use: Effect.Effect<A, E, R>) =>
  use.pipe(
    Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
    Effect.provideService(RemoteLedger, ledger),
    Effect.scoped,
  );

export const recover = <const P extends readonly Program.Any[]>(...programs: P) =>
  ProcessLedger.recover({ place, programs });

export const current = (p: Process["Service"], name: typeof Process.Name.Type) =>
  Effect.map(p.whereis(name), Option.getOrThrow);

export const rows = (ledger: RemoteLedger["Service"], name: typeof Process.Name.Type) =>
  entriesOf(ledger, ProcessLedger.streamOf(name));

export const mail = (
  ledger: RemoteLedger["Service"],
  name: typeof Process.Name.Type,
  id: string,
  body: Schema.Json,
) => ledger.append(InboxLedger.streamOf(name), EntryId.make(id), { type: "message", body });

export const lost = Effect.fnUntraced(function* (
  ledger: RemoteLedger["Service"],
  name: typeof Process.Name.Type,
) {
  const facts = yield* rows(ledger, name);
  expect(facts.map((f) => f.type)).toEqual(["starting", "started"]);
  return facts;
});
