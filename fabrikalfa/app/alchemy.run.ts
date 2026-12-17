import { fileURLToPath } from "node:url";

import * as Cloudflare from "@alchemy.run/cloudflare";
// fabrikalfa's stack: the Worker of `src/worker.ts` and its Ledger object, deployed by `pnpm run deploy` here (runbook:
// .kalfa/runbooks/deploy-fabrikalfa.md). A deploy keeps state in the account's Alchemy state store (`Cloudflare.state()`), so it outlives the
// container. A dev run, such as the laws in `src/worker.integration.test.ts`, keeps local state instead, so it never reads or writes the account.
//
// A Worker cannot read files, so the stack reads the settings file (`.fabrikalfa/fabrikalfa.toml` in this folder) here, on Node, takes the
// group's snapshot, and hands its JSON to the Worker's Init as `FABRIKALFA_SETTINGS`, which Alchemy binds on the Worker. A settings file that
// does not start stops the deploy before anything is built.
import { NodeServices } from "@effect/platform-node";
import { SettingGroup } from "@kalfa/config";
import * as Alchemy from "alchemy";
import { ConfigProvider, Effect, Layer } from "effect";
import * as Digest from "effect/crypto/Digest";

import packageJson from "./package.json" with { type: "json" };
import * as Settings from "./src/Settings.ts";
import Worker, { Fabrikalfa } from "./src/worker.ts";

const state = Layer.unwrap(
  Effect.gen(function* () {
    const context = yield* Alchemy.AlchemyContext;

    return context.dev ? Alchemy.localState() : Cloudflare.state();
  }),
);

/** The settings snapshot of this folder's settings file, as JSON text. */
const snapshot = Settings.snapshot.pipe(
  Effect.provide(
    SettingGroup.layer(Settings.group, {
      version: packageJson.version,
      repo: fileURLToPath(new URL(".", import.meta.url)),
    }),
  ),
  Effect.mapError(Settings.asConfigError),
  Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
);

export default Alchemy.Stack(
  "fabrikalfa",
  { providers: Cloudflare.providers(), state },
  Effect.gen(function* () {
    const settings = yield* snapshot;
    const worker = yield* Fabrikalfa.pipe(
      Effect.provide(
        Worker.pipe(
          Layer.provideMerge(
            ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ FABRIKALFA_SETTINGS: settings }), {
              asPrimary: true,
            }),
          ),
        ),
      ),
    );

    return { url: worker.url };
  }),
);
