// Y7, the rotate's types: what `submit` takes and answers, the stamp a kept change may hold, and the fields of a `rotated`. They are checked by the compiler
// (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error. The helper
// holds the law's lines and takes its values as parameters, and its `it` only names it.
import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import * as Change from "./Change.ts";
import type { ChangeRefused, IdentityUnavailable } from "./Errors.ts";
import type * as Ids from "./Ids.ts";
import { Kept } from "./Kept.ts";
import type { Membership } from "./Membership.ts";
import type { Sender } from "./Sender.ts";
import type { Signed } from "./Signed.ts";

// Y7. Plant: add a new error class to `submit` (the submit line fails); make `sentBy` required (the kept-without-a-stamp line fails to compile).
const rotateTypes = (project: Ids.ProjectId, key: Ids.KeyId, signed: Signed) => {
  expectTypeOf<Membership["Service"]["submit"]>().toEqualTypeOf<
    (
      signed: Signed,
      sentBy?: Sender,
    ) => Effect.Effect<Ids.Revision, ChangeRefused | IdentityUnavailable>
  >();
  expectTypeOf<Kept["sentBy"]>().toEqualTypeOf<
    | Sender
    | { readonly _tag: "hands"; readonly key: Ids.KeyId; readonly actsFor: Ids.HumanId }
    | undefined
  >();
  expectTypeOf<keyof typeof Change.Rotated.Type>().toEqualTypeOf<
    "_tag" | "project" | "key" | "next"
  >();

  // A kept change with no stamp is still a kept change.
  const unstamped = new Kept({ signed, keptAt: 0 });
  // @ts-expect-error a rotate names the next key
  const noNext = Change.Rotated.make({ project, key });
  // @ts-expect-error a stamp is a Sender, never a key id
  const keyStamp = new Kept({ signed, keptAt: 0, sentBy: key });

  return [unstamped, noNext, keyStamp];
};

it("Y7 type: submit takes a signed change and an optional Sender and answers a Revision or ChangeRefused or IdentityUnavailable, a kept change's stamp is a Sender, a historical hands stamp or nothing, and a rotated has exactly its tag, project, key and next", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(rotateTypes).toBeFunction();
});
