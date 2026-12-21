import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeStdio from "@effect/platform-node/NodeStdio";
import { Effect, Exit, Redacted, Schema } from "effect";

import { pipe, Refused } from "./relay.ts";

const run = Effect.gen(function* () {
  const token = process.env.KALFA_MCP_TOKEN;
  delete process.env.KALFA_MCP_TOKEN;
  const path = process.env.KALFA_MCP_SOCKET;
  if (!path || !Schema.is(Schema.String.check(Schema.isUUID(4)))(token))
    return yield* new Refused();
  yield* pipe(yield* NodeSocket.makeNet({ path }), Redacted.make(token));
});

// A failed launch reports only its exit status. Stdout belongs to the protocol.
const result = await Effect.runPromiseExit(
  run.pipe(Effect.scoped, Effect.provide(NodeStdio.layer)),
);
if (Exit.isFailure(result)) process.exitCode = 1;
