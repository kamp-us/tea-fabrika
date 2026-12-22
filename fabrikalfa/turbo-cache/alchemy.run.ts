// This repo's cache stack: the Worker of `src/worker.ts` and the bucket its Layer brings, deployed by `pnpm run deploy` here (runbook: kalfa/turbo-cache/README.md).
// State lives in the account's Alchemy state store (`Cloudflare.state()`), so it outlives the box that deployed.
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

import { Worker } from "./src/worker.ts";

export default Alchemy.Stack(
  "turbo-cache",
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function* () {
    const worker = yield* Worker;

    return { url: worker.url };
  }),
);
