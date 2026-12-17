// Y5, the invite's types: what `Signed.accept` answers, the three things an invite brings, the kinds an own invite may bring, a human's joins and a key's seven
// states. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and
// it must stay a compile error. The helper holds the law's lines and takes its values as parameters, and its `it` only names it.
import { expectTypeOf, it } from "@effect/vitest";
import type { Array as Arr, Effect } from "effect";

import type * as Ids from "./Ids.ts";
import { Brings, type Human, type Join, type State } from "./Key.ts";
import * as Signed from "./Signed.ts";

class DeviceError {
  readonly _tag = "DeviceError";
}

class InviteError {
  readonly _tag = "InviteError";
}

interface DeviceNeeds {
  readonly device: true;
}

interface InviteNeeds {
  readonly invite: true;
}

// Y5. Plant: let `OwnKind` take `agent` (the agent line compiles); type `joins` as a plain array (the non-empty line fails).
const inviteTypes = (
  project: Ids.ProjectId,
  device: Signed.Signer<DeviceError, DeviceNeeds>,
  invite: Signed.Signer<InviteError, InviteNeeds>,
) => {
  // Both signers' errors and needs, and nothing else.
  expectTypeOf(Signed.accept({ project, kind: "human" }, device, invite)).toEqualTypeOf<
    Effect.Effect<Signed.Signed, DeviceError | InviteError, DeviceNeeds | InviteNeeds>
  >();

  expectTypeOf<Brings["_tag"]>().toEqualTypeOf<"newHuman" | "sameHuman" | "ownKey">();
  expectTypeOf<State["_tag"]>().toEqualTypeOf<
    "in" | "out" | "startedOver" | "recovered" | "spent" | "replaced" | "rotated"
  >();
  expectTypeOf<Human["joins"]>().toEqualTypeOf<Arr.NonEmptyReadonlyArray<Join>>();

  // @ts-expect-error an own invite never brings a key of kind agent
  const agent = Brings.cases.ownKey.make({ kind: "agent" });
  // @ts-expect-error an accept never answers with a key of kind agent
  const accepted = Signed.accept({ project, kind: "agent" }, device, invite);

  return [agent, accepted];
};

it("Y5 type: Signed.accept answers an Effect of a Signed with both signers' errors and needs, an invite brings exactly a new human, the same human or a key of one's own, never of kind agent, a human's joins are never empty, and a key is in, out, started over, recovered, spent, replaced or rotated", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(inviteTypes).toBeFunction();
});
