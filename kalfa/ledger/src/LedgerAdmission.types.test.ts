// R1 and R2, the shapes of an admission: what `admit` takes and answers, what an incoming entry holds, what the memory ledger's layer needs, and that a missing
// admission's layer shows in the types. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below
// is a mistake the plan names, and it must stay a compile error. The helpers hold the laws' lines and take their values as parameters, so no value is declared
// out of thin air, and each `it` only names its helper, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Layer, Result } from "effect";

import type { Placed, Revision } from "./Entry.ts";
import type { BadEntry, IdReused, TooBig } from "./Errors.ts";
import { defaults, type Settings } from "./index.ts";
import { Ledger, type RemoteLedger, type Transaction } from "./Ledger.ts";
import type * as LedgerAdmission from "./LedgerAdmission.ts";
import * as MemoryLedger from "./MemoryLedger.ts";

// The Effect language service reports the same mistakes as the compiler on the lines below that must not compile. Its next-line switch, set between a
// `@ts-expect-error` and its line, also hides the compiler's unused-directive error, so a refusal that starts to compile would pass unseen. So the two
// checks are off for this file, where every such line is a law and each still has its `@ts-expect-error`.
// @effect-diagnostics missingEffectContext:off
// @effect-diagnostics missingEffectError:off

class Quota extends Context.Service<Quota, LedgerAdmission.LedgerAdmission>()("test/types/Quota") {}

class Identity extends Context.Service<Identity, LedgerAdmission.LedgerAdmission>()(
  "test/types/Identity",
) {}

/** An admission's layer, as a package gives it with plain Effect. */
const quota = Layer.succeed(Quota, Quota.of({ admit: () => Result.void }));

// R1. Plant: type `admit`'s answer as `Result<void, Refusal>` (the exact Admit line fails); give `Incoming` a `revision` (the exact keys line fails); type the
// layer's requirement as `never` (the exact layer line fails); add `AdmissionRefused` to `tx.append`'s error (the exact append line fails).
const shapes = (settings: Settings) => {
  // `admit` is exactly a plain function of an incoming entry and the handle to a Result with text for its reason.
  expectTypeOf<LedgerAdmission.Admit>().toEqualTypeOf<
    (
      entry: LedgerAdmission.Incoming,
      tx: Transaction,
      prefix?: (stream: string) => { readonly ledger: object; readonly committed: Revision },
    ) => Result.Result<void, string>
  >();

  // An incoming entry has the five parts it will be kept with, and no place.
  expectTypeOf<keyof LedgerAdmission.Incoming>().toEqualTypeOf<
    "stream" | "id" | "type" | "body" | "metadata"
  >();

  // A tag's service has exactly `admit`.
  expectTypeOf<keyof LedgerAdmission.LedgerAdmission>().toEqualTypeOf<"admit">();
  expectTypeOf<Quota["Service"]>().toEqualTypeOf<LedgerAdmission.LedgerAdmission>();

  // An admit that answers an Effect or a Promise is no admission.
  // @ts-expect-error admit is synchronous: it answers a Result, not an Effect
  const effectful = Quota.of({ admit: () => Effect.succeed(Result.void) });
  // @ts-expect-error admit is synchronous: it answers a Result, not a Promise
  const promised = Quota.of({ admit: () => Promise.resolve(Result.void) });

  // The memory ledger's layer gives the Ledger and the RemoteLedger, needs each admission it is handed, and nothing else, and cannot fail.
  expectTypeOf(MemoryLedger.layer(settings, [Quota, Identity])).toEqualTypeOf<
    Layer.Layer<Ledger | RemoteLedger, never, Quota | Identity>
  >();
  expectTypeOf(MemoryLedger.layer(settings, [])).toEqualTypeOf<
    Layer.Layer<Ledger | RemoteLedger>
  >();
  expectTypeOf(MemoryLedger.layer(settings)).toEqualTypeOf<Layer.Layer<Ledger | RemoteLedger>>();
  expectTypeOf(MemoryLedger.layer()).toEqualTypeOf<Layer.Layer<Ledger | RemoteLedger>>();

  // A step's append still answers the three refusals only: an admission's refusal is thrown out of it, never handed back as a value.
  expectTypeOf<ReturnType<Transaction["append"]>>().toEqualTypeOf<
    Result.Result<Placed, BadEntry | TooBig | IdReused>
  >();

  return [effectful, promised];
};

it("R1 type: admit is exactly (entry: Incoming, tx: Transaction, prefix?: Prefix) => Result<void, string>, an incoming entry has exactly stream, id, type, body and metadata, a tag's service is exactly admit, an admit that answers an Effect or a Promise is no admission, layer(settings, [A, B]) is Layer<Ledger | RemoteLedger, never, A | B> while layer(), layer(settings) and layer(settings, []) are Layer<Ledger | RemoteLedger>, and tx.append's error is still BadEntry | TooBig | IdReused", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(shapes).toBeFunction();
});

// R2. Plant: type `hold`'s requirement as `never`, and so the layer's (the program without Quota's layer compiles, and its `@ts-expect-error` is unused).
const missing = () => {
  const program = Effect.flatMap(Effect.service(Ledger), (ledger) => ledger.transaction(() => 1));
  const ledger = MemoryLedger.layer(defaults, [Quota]);

  // Without the admission's layer, the program still needs it.
  // @ts-expect-error the program needs Quota's layer
  const noQuota = Effect.runSync(Effect.provide(program, ledger));

  // With it, it needs nothing.
  const withQuota = Effect.provide(program, ledger.pipe(Layer.provide(quota)));

  expectTypeOf(withQuota).toEqualTypeOf<Effect.Effect<number, Effect.Error<typeof program>>>();

  return [noQuota];
};

it("R2 type: a missing admission does not compile: a program on layer(defaults, [Quota]) without Quota's layer is no Effect that needs nothing, and with it it is", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(missing).toBeFunction();
});
