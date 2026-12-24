// S1 of ticket 4307: the project of an installed kalfa and the app's own host install the same programs, each from its own source of the pack.
import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import type { installChangeReads } from "./ChangeReads.ts";
import type { installChanges } from "./Changes.ts";
import type { installCI } from "./CI.ts";
import type { installDelivery } from "./Delivery.ts";
import type { inKalfa } from "./KalfaPack.ts";
import type { withoutReview } from "./LocalPrograms.ts";
import type { buildPacks, Source } from "./Packs.ts";

type Mounted = Effect.Success<ReturnType<typeof buildPacks>>;
type Installed = ReturnType<typeof inKalfa>;
type FoundBy<P> = P extends Source<infer F, infer _E, infer _R> ? F : never;
type NeedsOf<P> = P extends Source<infer _F, infer _E, infer R> ? R : never;
/** What the four programs need to be installed from this pack. */
type Needs<P> = Effect.Services<ReturnType<typeof withoutReview<FoundBy<P>, never, NeedsOf<P>>>>;

// Plant: ask for a mounted pack in one installer.
it("S1 type: a mounted pack and the one in an installed kalfa are both a source of programs, and each installer takes either", () => {
  expectTypeOf<Mounted>().toExtend<Source<FoundBy<Mounted>, unknown, unknown>>();
  type Its = FoundBy<Installed>;
  expectTypeOf<Installed>().toExtend<Parameters<typeof installCI<Its, unknown, unknown>>[0]>();
  expectTypeOf<Installed>().toExtend<Parameters<typeof installChanges<Its, unknown, unknown>>[0]>();
  expectTypeOf<Installed>().toExtend<
    Parameters<typeof installDelivery<Its, unknown, unknown>>[0]
  >();
  expectTypeOf<Installed>().toExtend<
    Parameters<typeof installChangeReads<Its, unknown, unknown>>[0]
  >();
  expectTypeOf<Installed>().toExtend<Parameters<typeof withoutReview<Its, unknown, unknown>>[0]>();
});

// Plant: ask for the mounted pack's `Tree` in `Source`.
it("S1 type: an installed kalfa has its programs at hand, so installing them needs nothing that a project tree gives", () => {
  expectTypeOf<NeedsOf<Installed>>().toEqualTypeOf<never>();
  // The tree that a mounted pack reads its programs from. Without it this law would hold for anything.
  expectTypeOf<NeedsOf<Mounted>>().not.toBeNever();
  expectTypeOf<Extract<Needs<Installed>, NeedsOf<Mounted>>>().toEqualTypeOf<never>();
});
