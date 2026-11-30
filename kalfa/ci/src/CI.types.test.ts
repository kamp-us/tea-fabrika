// T4, the service's types: what `request` and `get` fail with, and what `CI.layer` needs. They are checked by the compiler (`tsc`, and the root
// `typecheck`), not by a test run: each line below is an exact type the plan names, so a wider or narrower one is a compile error. The helper holds the
// law's lines and takes its values as parameters, and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import { type Ledger, LedgerMiddleware, type RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { type Effect, Layer } from "effect";
import type * as Build from "./Build.ts";
import type { BuildHost } from "./BuildHost.ts";
import * as CI from "./CI.ts";
import type * as Errors from "./Errors.ts";
import { Read } from "./Read.ts";
import type * as Settings from "./Settings.ts";

// T4. Plant: add `IdReused` to `request`'s error: the first line fails; require `Ledger` in place of `RemoteLedger`, or `MemoryBuildHost`, of `CI.layer`:
// the layer line fails; let `get` drop `CiUnavailable`: the get line fails.
const service = (
  values: Settings.Values,
  repository: Build.Repository,
  ask: Build.BuildRequest,
  id: Build.RequestId,
  build: Build.BuildId,
  ledgerOnly: Layer.Layer<Ledger>,
) => {
  expectTypeOf(CI.CI.use((ci) => ci.request(ask, id))).toEqualTypeOf<
    Effect.Effect<
      Build.BuildId,
      Errors.UnknownClass | Errors.UnknownJob | Errors.NoSuchCommit | Errors.CiRefused | Errors.CiUnavailable,
      CI.CI
    >
  >();
  expectTypeOf(CI.CI.use((ci) => ci.get(Read.build(build)))).toEqualTypeOf<
    Effect.Effect<Build.Build, Errors.NoSuchBuild | Errors.CiUnavailable, CI.CI>
  >();
  expectTypeOf(CI.layer(values, repository)).toEqualTypeOf<Layer.Layer<CI.CI, never, BuildHost | RemoteLedger>>();
  expectTypeOf(CI.layer(values, repository).pipe(Layer.provide(MemoryLedger.layer()))).toEqualTypeOf<
    Layer.Layer<CI.CI, never, BuildHost>
  >();
  expectTypeOf(
    CI.layer(values, repository).pipe(
      Layer.provide(LedgerMiddleware.wrapRemote().pipe(Layer.provide(MemoryLedger.layer()))),
    ),
  ).toEqualTypeOf<Layer.Layer<CI.CI, never, BuildHost>>();
  // A layer that gives only the Ledger's key leaves the RemoteLedger still asked for.
  expectTypeOf(CI.layer(values, repository).pipe(Layer.provide(ledgerOnly))).toEqualTypeOf<
    Layer.Layer<CI.CI, never, BuildHost | RemoteLedger>
  >();
};

it("T4 type: request fails with exactly CI's five errors, get of a build with NoSuchBuild or CiUnavailable, and CI.layer needs only a build host and a RemoteLedger, which the memory Ledger gives and so does wrapRemote over it, and a layer of the Ledger's key alone does not", () => {
  // type: the compiler checks the lines of `service`; this only names the law.
  expectTypeOf(service).toBeFunction();
});
