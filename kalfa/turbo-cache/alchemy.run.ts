// The cache's stack: the bucket and the Worker of `src/cloudflare/Worker.ts`, deployed by `pnpm deploy` in this folder (the runbook is README.md).
// State is local: a deploy from a fresh box has none, so the deploy script passes `--adopt` and takes over the bucket and the Worker by their names.
// Cloudflare's own state store would keep state between boxes, but it needs Secrets Store access the deploy token does not have.
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";
import Worker from "./src/cloudflare/Worker.ts";

export default Alchemy.Stack(
  "turbo-cache",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const worker = yield* Worker;

    return { url: worker.url };
  }),
);
