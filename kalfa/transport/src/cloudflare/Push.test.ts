// The push laws U1 to U8 (the suite of `PushLaws.test-support.ts`, ticket 3223) on the stand-in (`@kalfa/transport/cloudflare/memory`), which
// every pull request runs. The same suite runs on real workerd in `GatewayLaws.integration.test.ts`, so the stand-in keeps what the platform
// does. Each draw runs on a world of its own, a fresh stand-in holding the fixture app on `serve`. A law that waits for a frame runs on the real
// clock (`it.live`), so a frame that never comes fails after a short wait instead of never ending.
import { it } from "@effect/vitest";

import { memoryWorld } from "./GatewayWorld.test-support.ts";
import { pushLaws } from "./PushLaws.test-support.ts";

pushLaws(it.live, memoryWorld, { runs: 100, draws: 1, concurrency: 1 });
