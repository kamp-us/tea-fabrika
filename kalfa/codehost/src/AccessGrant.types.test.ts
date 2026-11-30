// T7, the types of an access grant: what a grant gives and needs, that a program with no guard does not run, and the mistakes the plan names. They are
// checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake, and it must stay a compile
// error. The helper holds the law's lines and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect } from "effect";
import { proven, StandInProof } from "./AccessGrant.test-support.ts";
import * as AccessGrant from "./AccessGrant.ts";
import type * as CodeHost from "./CodeHost.ts";
import type * as Errors from "./Errors.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";

/** A key whose proof has no `object`: not a proof a grant can read. */
class NoObject extends Context.Service<NoObject, { readonly subject: string }>()("@kalfa/codehost/test/NoObject") {}

/** A key whose proof names its object and no actions: not a proof a grant can read either. */
class NoActions extends Context.Service<NoActions, { readonly object: string }>()("@kalfa/codehost/test/NoActions") {}

// T7. Plant: give `grant` `R = never` (take the proof with `Effect.orDie` or as a plain argument); make `Ask`'s constructor public; add `TooMany`
// to `GrantError`; make `Proof.actions` optional (the no-actions line compiles); give `make` a default `gives` (the no-gives line compiles).
const grantTypes = (
  repository: RepositoryPath,
  grants: AccessGrant.AccessGrants["Service"],
  give: AccessGrant.Give,
  settings: Settings.GrantValues,
) => {
  const ask = AccessGrant.ask(repository, ["read", "comment"], { proof: StandInProof });

  expectTypeOf(ask).toEqualTypeOf<AccessGrant.Ask<StandInProof>>();
  expectTypeOf(grants.grant(ask)).toEqualTypeOf<
    Effect.Effect<AccessGrant.AccessGrant, Errors.GrantError, StandInProof>
  >();

  const program = AccessGrant.AccessGrants.use((service) => service.grant(ask));

  expectTypeOf(program).toEqualTypeOf<
    Effect.Effect<AccessGrant.AccessGrant, Errors.GrantError, AccessGrant.AccessGrants | StandInProof>
  >();

  const given = program.pipe(
    proven(ask.object, grants.gives(ask.actions)),
    Effect.provideService(AccessGrant.AccessGrants, grants),
  );

  // What the host gives is known from the service, before it is asked, as actions.
  expectTypeOf(grants.gives(ask.actions)).toEqualTypeOf<AccessGrant.Actions>();
  expectTypeOf(AccessGrant.make({ give, gives: AccessGrant.exactly }, settings)).toEqualTypeOf<
    AccessGrant.AccessGrants["Service"]
  >();

  expectTypeOf(given).toEqualTypeOf<Effect.Effect<AccessGrant.AccessGrant, Errors.GrantError>>();

  // The grant is its own service: neither the reading one nor a writing one can ask for it.
  expectTypeOf<keyof CodeHost.CodeHost["Service"]>().toEqualTypeOf<"get">();
  expectTypeOf<keyof CodeHost.CommitWriter["Service"]>().toEqualTypeOf<"write">();
  expectTypeOf<keyof CodeHost.CommentWriter["Service"]>().toEqualTypeOf<"write">();
  expectTypeOf<keyof AccessGrant.AccessGrants["Service"]>().toEqualTypeOf<"gives" | "grant">();

  // The failures of a grant: a refusal and the three host failures, no list's TooMany and no write's WriteMayHaveApplied.
  expectTypeOf<Errors.GrantError>().toEqualTypeOf<
    Errors.GrantRefused | Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable
  >();
  expectTypeOf<Extract<Errors.GrantError, { readonly _tag: "TooMany" }>>().toEqualTypeOf<never>();
  expectTypeOf<Extract<Errors.GrantError, { readonly _tag: "WriteMayHaveApplied" }>>().toEqualTypeOf<never>();

  // An object made first and passed after, so no check of an object literal's extra keys hides the real one.
  const forged = {
    repository,
    actions: ask.actions,
    object: ask.object,
    attributes: ask.attributes,
    proof: StandInProof,
  };

  const refused = [
    // @ts-expect-error a program with no guard keeps the proof key in its needs, so it does not run
    // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
    Effect.runPromise(program.pipe(Effect.provideService(AccessGrant.AccessGrants, grants))),
    // @ts-expect-error an object with every public key of an ask is no ask: only `ask` makes one
    grants.grant(forged),
    // @ts-expect-error the constructor is private: a caller cannot make an ask with `new`
    new AccessGrant.Ask(repository, ask.actions, StandInProof),
    // @ts-expect-error an ask names at least one action
    AccessGrant.ask(repository, [], { proof: StandInProof }),
    // @ts-expect-error a key whose proof has no object is no proof a grant can read
    AccessGrant.ask(repository, ["read"], { proof: NoObject }),
    // @ts-expect-error a key whose proof names no actions is no proof a grant can read
    AccessGrant.ask(repository, ["read"], { proof: NoActions }),
    // @ts-expect-error an adapter states what its host gives: `make` has no default
    AccessGrant.make({ give }, settings),
    // @ts-expect-error an action is one of the glossary's eight
    AccessGrant.ask(repository, ["merge"], { proof: StandInProof }),
  ];

  return [given, refused];
};

it("T7 type: a grant gives an AccessGrant, fails GrantError and needs the proof key, what the host gives is actions known from the service, a program with no guard does not run, the grant is on neither CodeHost nor a writer, and a forged ask, no action, a key with no object or no actions, make with no gives and TooMany do not compile", () => {
  // type: checked by tsc; the helper holds the lines.
  expectTypeOf(grantTypes).toBeFunction();
});
