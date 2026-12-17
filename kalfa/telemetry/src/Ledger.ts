/** The caller's build stamp for Ledger appends. */
import { LedgerMiddleware } from "@kalfa/ledger";
import { Effect, Option, Schema } from "effect";

const Build = Schema.Struct({
  "vcs.ref.head.revision": Schema.String,
  "service.version": Schema.String,
});

export class BuildStamp extends LedgerMiddleware.Service<BuildStamp>()(
  "@kalfa/telemetry/ledger/BuildStamp",
  {
    slot: "build",
  },
) {}

/** Capture the writer's build before any Layer is built, so rebuilding a Ledger cannot reread its source. */
export const buildLayer = (source: { readonly revision: string; readonly version: string }) => {
  const build = Option.some({
    "vcs.ref.head.revision": source.revision,
    "service.version": source.version,
  } satisfies typeof Build.Type);

  return LedgerMiddleware.layer(
    BuildStamp,
    Effect.succeed(() => build),
  );
};
