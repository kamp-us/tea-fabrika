// fabrikalfa's stack: the Worker of `src/worker.ts`, deployed by `pnpm run deploy` here (runbook: .kalfa/runbooks/deploy-fabrikalfa.md).
// State is local: a deploy from a fresh container has none, so the deploy script passes `--adopt` and takes over the Worker by its name.
// Cloudflare's own state store would keep state between containers, but it needs Secrets Store access the deploy token does not have.
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";
import { Worker } from "./src/worker.ts";

export default Alchemy.Stack(
  "fabrikalfa",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const worker = yield* Worker;

    return { url: worker.url };
  }),
);
