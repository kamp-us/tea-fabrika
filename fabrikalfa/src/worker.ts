/**
 * fabrikalfa's own Worker. Its Init reads the commit it runs from `FABRIKALFA_COMMIT`: at deploy, Alchemy reads that name from the deploying
 * shell and binds it on the Worker, and the package's `deploy` script sets it from `git rev-parse HEAD`. A missing or malformed commit fails the
 * deploy before any upload. The runbook is `.kalfa/runbooks/deploy-fabrikalfa.md`.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Config, Effect } from "effect";
import { Commit, serve } from "./Health.ts";

/**
 * The Worker that answers fabrikalfa's routes.
 *
 * @category resources
 */
export const Worker = Cloudflare.Worker(
  "Fabrikalfa",
  { name: "fabrikalfa", main: import.meta.url, compatibility: { date: "2026-10-12" } },
  Effect.gen(function* () {
    const commit = yield* Config.schema(Commit, "FABRIKALFA_COMMIT");

    return { fetch: serve(commit) };
  }),
);

// oxlint-disable-next-line import/no-default-export -- edge: Alchemy's generated Worker entry imports `main`'s default export (makeEffectVirtualEntry in @alchemy.run/cloudflare's Workers/Sources/Rolldown.ts)
export default Worker;
