# Read a deliberate failure detail

Run this from the repo root with Node 26.13.0 and the pinned dependencies installed. It uses only synthetic data and
an in-memory store. The fixture's contract says a claim that hits `LeaseBusy` may be retried. The other error declares
the same class name, but makes no such promise.

```sh
node --input-type=module <<'JS'
import { Cause, Effect, Exit, Redacted, Schema } from "effect";
import { tracer } from "./kalfa/telemetry/src/index.ts";
import { make } from "./kalfa/telemetry/src/MemoryStore.ts";

class LeaseBusy extends Schema.TaggedError()("LeaseBusy", { worker: Schema.String }) {}
class OtherLeaseBusy extends Schema.TaggedError()("LeaseBusy", {}) {}
const failures = [
  Object.assign(LeaseBusy.make({ worker: "synthetic-worker" }), { token: Redacted.make("synthetic-token") }),
  OtherLeaseBusy.make({}),
];
const memory = make();
const active = tracer(memory.store, [{
  span: "fixture.claim",
  prototype: LeaseBusy.prototype,
  detail: { reason: "lease_busy", explanation: "Another worker holds the lease.", retryable: true },
}]);

const exits = Effect.runSync(Effect.forEach(failures, (failure) =>
  Effect.fail(failure).pipe(Effect.withSpan("fixture.claim"), Effect.exit),
).pipe(Effect.withSpan("fixture.reconcile"), Effect.withTracer(active)));

for (const { name, traceId, spanId, parent, attributes, outcome } of Effect.runSync(memory.read)) {
  console.log(JSON.stringify({ name, traceId, spanId, parent: parent?.spanId ?? null, ...attributes, outcome }));
}
const unchanged = exits.every((exit, index) => {
  if (!Exit.isFailure(exit) || exit.cause.reasons.length !== 1) return false;
  const [reason] = exit.cause.reasons;
  return Cause.isFailReason(reason) && reason.error === failures[index];
});
console.log(`Caller failures unchanged: ${unchanged}`);
JS
```

One run printed the following (span and trace IDs vary):

```text
{"name":"fixture.claim","traceId":"ea1e1fdaeaa2ece2057e7dea97b60106","spanId":"2d74a746e5c59f20","parent":"43a80112cd49331e","error.type":"LeaseBusy","outcome":{"_tag":"failure","detail":{"reason":"lease_busy","explanation":"Another worker holds the lease.","retryable":true}}}
{"name":"fixture.claim","traceId":"ea1e1fdaeaa2ece2057e7dea97b60106","spanId":"15d269d690b8c090","parent":"43a80112cd49331e","error.type":"LeaseBusy","outcome":{"_tag":"failure"}}
{"name":"fixture.reconcile","traceId":"ea1e1fdaeaa2ece2057e7dea97b60106","spanId":"43a80112cd49331e","parent":null,"outcome":{"_tag":"success"}}
Caller failures unchanged: true
```

Follow `(traceId, parent)` to find the step that made either claim. Only the first failure gives a reason to check the
retry path. The second failure's missing detail does not mean it cannot be retried. Neither record tells you who
holds the lease or when it clears.

Keep the rule next to test composition. Review its text and facts against the source contract. Use static text only,
never text interpolated or loaded from runtime data. Schema checks the shape, not where the text came from. Capture
trusts code-declared prototypes in the same process; it is not a sandbox for code that can replace or forge them.
