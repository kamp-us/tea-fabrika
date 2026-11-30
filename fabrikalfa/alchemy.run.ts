// fabrikalfa's stack: the Worker of `src/worker.ts`, deployed by `pnpm run deploy` here (runbook: .kalfa/runbooks/deploy-fabrikalfa.md).
// A deploy keeps state in the account's Alchemy state store (`Cloudflare.state()`), so it outlives the container. A dev run, such as the laws
// in `src/worker.integration.test.ts`, keeps local state instead, so it never reads or writes the account.
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect, Layer } from "effect";
import { Worker } from "./src/worker.ts";

const state = Layer.unwrap(
  Effect.gen(function* () {
    const context = yield* Alchemy.AlchemyContext;

    return context.dev ? Alchemy.localState() : Cloudflare.state();
  }),
);

export default Alchemy.Stack(
  "fabrikalfa",
  { providers: Cloudflare.providers(), state },
  Effect.gen(function* () {
    const worker = yield* Worker;

    return { url: worker.url };
  }),
);
