import { EntryId, type LedgerMiddleware, type RemoteLedger } from "@kalfa/ledger";
import { Effect, Option, Schema } from "effect";

import { type Process, type Program } from "../index.ts";
import { Addressed } from "../internal/addressed.ts";
import type { Cases } from "../internal/declaration.ts";
import { mint } from "../internal/delivery.ts";
import { processesOf, readFacts, unavailable } from "../internal/ledgerFacts.ts";
import { NoProcess } from "../internal/schemas.ts";
import { InboxLedger, ProcessLedger } from "../ledger.ts";

type Trace = Readonly<Partial<Record<"callId" | "claudecode/toolUseId", string>>>;
interface Destination<S> {
  readonly to: (typeof Addressed.Type)["to"];
  readonly issuer: typeof Process.Id.Type;
  readonly ledger: RemoteLedger["Service"];
  readonly stamp: (sender: S) => Effect.Effect<LedgerMiddleware.Stamp>;
}
const stamped = Schema.is(Schema.TaggedStruct("stamped", { senders: Addressed.fields.senders }));
const settings = Schema.decodeSync(ProcessLedger.Settings)(ProcessLedger.defaults);

/** While a policy decides, watch the same facts as an ordinary send. Admission checks the full address again. */
const answered = Effect.fnUntraced(
  function* (ledger: RemoteLedger["Service"], name: typeof Process.Name.Type) {
    for (;;) {
      const { life, head } = yield* readFacts(ledger, name);
      if (life.fate._tag !== "down") return;
      yield* unavailable(ledger.wait(processesOf(name), head)).pipe(
        Effect.timeoutOption(settings.recheck),
      );
    }
  },
  Effect.timeoutOption(settings.answer),
  Effect.orDie,
);

/** Build the send callback on the opening side. Its Ledger enforces liveness, declared inputs and permissions at append. */
export const inbox = <D extends Program.Declaration, S>(
  declaration: D,
  { to, issuer, ledger, stamp }: Destination<S>,
) =>
  Effect.fnUntraced(function* (
    sender: S,
    message: Cases<D["inputs"]>,
    trace: Trace,
  ): Effect.fn.Return<void, NoProcess | "not_allowed"> {
    const schema = declaration.inputs[message._tag]!;
    const data = yield* Schema.encodeEffect(Schema.toCodecJson(schema))(message.data).pipe(
      Effect.orDie,
    );
    const encoded = { _tag: message._tag, data };
    const { metadata } = (yield* stamp(sender))({ type: "addressed", body: encoded });
    const identity = metadata?.["identity"];
    if (!stamped(identity)) return yield* Effect.fail("not_allowed" as const);
    // A repeat is new mail. Only a retry of this pending write keeps its id.
    // https://github.com/kamp-us/tea-fabrika/issues/1864#issuecomment-7075107537
    const local = yield* mint;
    const id = EntryId.make(local);
    const body = Schema.encodeSync(Addressed)({
      to,
      send: { issuer, local },
      senders: identity.senders,
      message: encoded,
    });
    const { mcp: _old, ...stamps } = metadata ?? {};
    const mcp = {
      ...(typeof trace.callId === "string" ? { callId: trace.callId } : {}),
      ...(typeof trace["claudecode/toolUseId"] === "string"
        ? { "claudecode/toolUseId": trace["claudecode/toolUseId"] }
        : {}),
    };
    const entry = {
      type: "addressed",
      body,
      metadata: { ...stamps, ...(Object.keys(mcp).length ? { mcp } : {}) },
    };
    const gone = new NoProcess({ process: to.name });
    for (;;) {
      const failure = yield* Effect.result(ledger.append(InboxLedger.streamOf(to.name), id, entry));
      if (failure._tag === "Success") return;
      const error = failure.failure;
      if (error._tag !== "AdmissionRefused")
        return yield* unavailable(Effect.fail(error)).pipe(Effect.orDie);
      if (error.admission !== InboxLedger.LiveNameAdmission.key)
        return yield* Effect.fail("not_allowed" as const);
      if (error.reason !== "down" || Option.isNone(yield* answered(ledger, to.name)))
        return yield* gone;
    }
  });
