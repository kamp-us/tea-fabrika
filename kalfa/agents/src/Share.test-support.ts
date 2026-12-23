import { Effect } from "effect";
import { McpProtocol, McpTest } from "effect/ai";

import type { makeTurns } from "./program.ts";

/** Workspace peers for a consumer exercising its registered private worker. */
export { computer, image } from "./Containers.test-support.ts";
export { handshake, hold, peer } from "./Peer.test-support.ts";

export const client = (server: Parameters<Parameters<typeof makeTurns>[1]["transport"]>[0]) =>
  McpTest.makeClient(server.registrations, {
    name: server.name,
    protocols: [McpProtocol.v2025_11_25],
  }).pipe(Effect.orDie);
