// T4 and T5, the service's types: what `request` and `get` fail with, what `CI.layer` needs, and what `watch`, `endings` and `verdict` give. They are checked by the compiler (`tsc`, and the root
// `typecheck`), not by a test run: each line below is an exact type the plan names, so a wider or narrower one is a compile error. The helper holds the
// law's lines and takes its values as parameters, and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import { type Ledger, LedgerMiddleware, type RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { type Effect, Layer, type Option, type Stream } from "effect";

import type * as Build from "./Build.ts";
import type { BuildHost } from "./BuildHost.ts";
import * as CI from "./CI.ts";
import type * as Errors from "./Errors.ts";
import { Read } from "./Read.ts";
import type * as Settings from "./Settings.ts";
import type { Slots } from "./Slots.ts";

// T4. Plant: leave `NothingCounts` out of `request`'s error: the first line fails. Plant: add `IdReused` to `request`'s error: the first line fails; require `Ledger` in place of `RemoteLedger`, or `MemoryBuildHost`, of `CI.layer`:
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
      | Errors.UnknownClass
      | Errors.UnknownJob
      | Errors.NothingCounts
      | Errors.NoSuchCommit
      | Errors.NoBranch
      | Errors.CiRefused
      | Errors.CiUnavailable,
      CI.CI
    >
  >();
  expectTypeOf(CI.CI.use((ci) => ci.get(Read.build(build)))).toEqualTypeOf<
    Effect.Effect<Build.Build, Errors.NoSuchBuild | Errors.CiUnavailable, CI.CI>
  >();
  expectTypeOf(CI.layer(values, repository)).toEqualTypeOf<
    Layer.Layer<CI.CI, never, BuildHost | RemoteLedger>
  >();
  expectTypeOf(
    CI.layer(values, repository).pipe(Layer.provide(MemoryLedger.layer())),
  ).toEqualTypeOf<Layer.Layer<CI.CI, never, BuildHost>>();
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

it("T4 type: request fails with exactly CI's six errors, get of a build with NoSuchBuild or CiUnavailable, and CI.layer needs only a build host and a RemoteLedger, which the memory Ledger gives and so does wrapRemote over it, and a layer of the Ledger's key alone does not", () => {
  // type: the compiler checks the lines of `service`; this only names the law.
  expectTypeOf(service).toBeFunction();
});

// T5. Plant: let `NoSuchBuild` into `verdict`'s error: red; type `endings`' `after` as `number`: red.
const calls = (
  ask: Build.BuildRequest,
  id: Build.RequestId,
  build: Build.BuildId,
  after: Option.Option<Build.EndingNumber>,
  count: number,
) => {
  expectTypeOf(CI.CI.useSync((ci) => ci.watch(Read.build(build)))).toEqualTypeOf<
    Effect.Effect<
      Stream.Stream<Build.Build, Errors.NoSuchBuild | Errors.CiUnavailable>,
      never,
      CI.CI
    >
  >();
  expectTypeOf(CI.CI.useSync((ci) => ci.watch(Read.slots))).toEqualTypeOf<
    Effect.Effect<Stream.Stream<Slots, Errors.CiUnavailable>, never, CI.CI>
  >();
  expectTypeOf(CI.CI.useSync((ci) => ci.endings(after))).toEqualTypeOf<
    Effect.Effect<Stream.Stream<Build.Numbered, Errors.CiUnavailable>, never, CI.CI>
  >();
  expectTypeOf(CI.verdict(ask, id)).toEqualTypeOf<
    Effect.Effect<
      Build.Verdict,
      | Errors.BuildCanceled
      | Errors.UnknownClass
      | Errors.UnknownJob
      | Errors.NothingCounts
      | Errors.NoSuchCommit
      | Errors.NoBranch
      | Errors.CiRefused
      | Errors.CiUnavailable,
      CI.CI
    >
  >();

  const refused = [
    // @ts-expect-error a plain number is no ending number to resume after
    CI.CI.useSync((ci) => ci.endings(count)),
  ];

  expectTypeOf(refused).toBeArray();
};

it("T5 type: watch of Read.build is a Stream of Build failing NoSuchBuild or CiUnavailable, watch of Read.slots a Stream of Slots failing CiUnavailable, endings takes an Option of EndingNumber and is a Stream of Numbered, and CI.verdict is exactly a Verdict with request's errors, NothingCounts among them, and BuildCanceled, needing CI", () => {
  // type: the compiler checks the lines of `calls`; this only names the law.
  expectTypeOf(calls).toBeFunction();
});
