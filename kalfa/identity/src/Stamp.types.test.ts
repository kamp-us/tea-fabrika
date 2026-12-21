// ST8 runs under tsc. The helper names the two calls that must never type-check.
import { expectTypeOf, it } from "@effect/vitest";
import type { EntryId, NewEntry } from "@kalfa/ledger";
import { type Array as Arr, Effect, type Layer, type Option, type Schema } from "effect";

import { type ProjectId, readOrigin, type Sender, type Signer } from "./index.ts";
import { Senders, Stamp, signDirect, stamp } from "./MembershipLedger.ts";

const types = (
  project: ProjectId,
  command: Extract<Sender, { _tag: "command" }>,
  signer: Signer<"failure", "keys">,
  id: EntryId,
  entry: NewEntry,
) => {
  expectTypeOf(stamp).toEqualTypeOf<Layer.Layer<Stamp, never, Senders>>();
  expectTypeOf(Stamp.slot).toEqualTypeOf<"identity">();
  expectTypeOf<Senders["Service"]>().toEqualTypeOf<
    Effect.Effect<Arr.NonEmptyReadonlyArray<Sender>>
  >();
  expectTypeOf<Effect.Success<Stamp["Service"]["fill"]>>().toEqualTypeOf<
    (entry: NewEntry) => Option.Option<Schema.Json>
  >();
  expectTypeOf(readOrigin).toEqualTypeOf<(slot: unknown) => Option.Option<"stamped" | "direct">>();
  expectTypeOf(signDirect(project, command, signer, "s", id, entry)).toEqualTypeOf<
    Effect.Effect<NewEntry, "failure", "keys">
  >();
  // @ts-expect-error the host must supply at least one sender
  const empty = Senders.of(Effect.succeed([]));
  // @ts-expect-error only a command can sign a direct entry
  const wrong = signDirect(project, { ...command, _tag: "window" }, signer, "s", id, entry);
  return [empty, wrong];
};

it("ST8 type: the stamp requires senders and direct signing preserves the signer's error and services", () => {
  expectTypeOf(types).toBeFunction();
});
