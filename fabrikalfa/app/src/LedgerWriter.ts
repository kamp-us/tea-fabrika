/** The Ledger writer that a Worker starts once in Init. */
import { LedgerMiddleware, type RemoteLedger } from "@kalfa/ledger";
import { BuildStamp, buildLayer } from "@kalfa/telemetry/ledger";
import { Config, Effect, Layer } from "effect";

import { Commit } from "./Health.ts";

export const start = Effect.fnUntraced(function* (manifest: { readonly version: string }) {
  const commit = yield* Config.schema(Commit, "FABRIKALFA_COMMIT");
  const stamp = buildLayer({ revision: commit, version: manifest.version });

  return {
    commit,
    wrap: (inner: Layer.Layer<RemoteLedger>) =>
      LedgerMiddleware.wrapRemote(BuildStamp).pipe(Layer.provide([inner, stamp])),
  };
});
