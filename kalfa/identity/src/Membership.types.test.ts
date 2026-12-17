// Y3, Membership's types: what view, changes and submit answer and fail with, what the layers need, the three reasons of IdentityUnavailable and the one way
// a caller reaches them. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the
// plan names, and it must stay a compile error. The helper holds the law's lines and takes its values as parameters, and its `it` only names it, so the file
// also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type { BadRow, StorageFailed, Unreachable } from "@kalfa/ledger";
import { Effect, type Layer, type Option, type Stream } from "effect";

import type { ChangeRefused, IdentityUnavailable } from "./Errors.ts";
import type { Revision } from "./Ids.ts";
import { Membership } from "./Membership.ts";
import type { MembershipLog, RevisionConflict } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import type { Project } from "./Project.ts";
import type { Signed } from "./Signed.ts";

type Answers<T> = T extends Effect.Effect<infer A, infer E, infer R> ? [A, E, R] : never;

// Y3. Plant: let `RevisionConflict` out of `submit` (the submit line fails); type `view` as `Project` (the view line fails); widen the reason to `unknown`
// (the `catchReason` line with `"Nothing"` compiles, so its `@ts-expect-error` fails).
const membershipTypes = (membership: Membership["Service"], signed: Signed) => {
  expectTypeOf<Answers<ReturnType<Membership["Service"]["submit"]>>>().toEqualTypeOf<
    [Revision, ChangeRefused | IdentityUnavailable, never]
  >();
  expectTypeOf<Answers<Membership["Service"]["view"]>>().toEqualTypeOf<
    [Option.Option<Project>, IdentityUnavailable, never]
  >();
  expectTypeOf(membership.changes).toEqualTypeOf<Stream.Stream<Project, IdentityUnavailable>>();
  expectTypeOf(Membership.layer).toEqualTypeOf<Layer.Layer<Membership, never, MembershipLog>>();
  expectTypeOf(Membership.make).toEqualTypeOf<
    Effect.Effect<Membership["Service"], never, MembershipLog>
  >();
  expectTypeOf(MemoryLog.layer).toEqualTypeOf<Layer.Layer<MembershipLog>>();
  expectTypeOf<IdentityUnavailable["reason"]>().toEqualTypeOf<
    Unreachable | StorageFailed | BadRow
  >();

  // A caller reaches a reason by its tag.
  const stopped = membership
    .submit(signed)
    .pipe(
      Effect.catchReason("IdentityUnavailable", "BadRow", () => Effect.succeed("stopped" as const)),
    );
  expectTypeOf<Answers<typeof stopped>>().toEqualTypeOf<
    [Revision | "stopped", ChangeRefused | IdentityUnavailable, never]
  >();

  const nothing = membership.view.pipe(
    // @ts-expect-error no reason is named Nothing
    Effect.catchReason("IdentityUnavailable", "Nothing", () => Effect.void),
  );
  expectTypeOf(nothing).not.toBeNever();

  // No caller of Membership meets a lost race.
  expectTypeOf<
    Answers<ReturnType<Membership["Service"]["submit"]>>[1]
  >().not.toExtend<RevisionConflict>();
  expectTypeOf<RevisionConflict>().not.toExtend<
    Answers<ReturnType<Membership["Service"]["submit"]>>[1]
  >();
  expectTypeOf<RevisionConflict>().not.toExtend<Answers<Membership["Service"]["view"]>[1]>();
  expectTypeOf<RevisionConflict>().not.toExtend<Stream.Error<Membership["Service"]["changes"]>>();
};

it("Y3 type: Membership's answers, its layers, the three reasons and the way a caller reaches them, as the compiler checks them", () => {
  // type: the compiler is the generator; this only names the law under vitest.
  expectTypeOf(membershipTypes).toBeFunction();
});
