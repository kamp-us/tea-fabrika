import { expectTypeOf, it } from "@effect/vitest";
// U3: the types of the two errors. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest by path: the helper
// holds the law's lines and the `it` only names it.
import type { Failure } from "@kalfa/ledger";
import { Effect } from "effect";
import type { Denied, PermissionsUnavailable } from "./index.ts";

// U3. Plant: type the reason as `unknown`: the reason line fails, red; type it as a plain tag text: the `catchReason` line fails, red; add a `reason` field to
// `Denied`: the Denied line fails, red.
const errorTypes = (program: Effect.Effect<string, Denied | PermissionsUnavailable>) => {
  expectTypeOf<PermissionsUnavailable["reason"]>().toEqualTypeOf<Failure>();

  // A caller catches the reason by its tag, and the error that is not the one named stays in the channel.
  const caught = program.pipe(
    Effect.catchReason("PermissionsUnavailable", "BadRow", (reason) => Effect.succeed(reason._tag)),
  );

  expectTypeOf<Effect.Success<typeof caught>>().toEqualTypeOf<string>();
  expectTypeOf<Effect.Error<typeof caught>>().toEqualTypeOf<Denied | PermissionsUnavailable>();

  const nothing = () =>
    program.pipe(
      // @ts-expect-error a tag that is no reason of the Ledger's failures
      Effect.catchReason("PermissionsUnavailable", "Nothing", () => Effect.void),
    );

  // What a denial says is its three fields.
  expectTypeOf<Denied["subject"]>().toEqualTypeOf<string>();
  expectTypeOf<Denied["permission"]>().toEqualTypeOf<string>();
  expectTypeOf<Denied["object"]>().toEqualTypeOf<string>();
  expectTypeOf<"reason" extends keyof Denied ? true : false>().toEqualTypeOf<false>();
  expectTypeOf(nothing).toBeFunction();
};

it("U3 type: error types: the reason of PermissionsUnavailable is exactly the Ledger's Failure, catchReason with BadRow compiles, and Denied has the subject, the permission and the object", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(errorTypes).toBeFunction();
});
