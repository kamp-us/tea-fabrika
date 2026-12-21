// Y4, sign-in's types: what `check` and `prove` answer, the four kinds of a sender, and that a challenge and a key id never stand in for each other. They are
// checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a
// compile error. The helper holds the law's lines and takes its values as parameters, and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, type Effect, Effect as E, type Option, type Result, Schema } from "effect";

import type { SignInRefused, UnknownKey } from "./Errors.ts";
import type * as Ids from "./Ids.ts";
import type { Project } from "./Project.ts";
import { Sender } from "./Sender.ts";
import * as SignIn from "./SignIn.ts";

class SecretMissing extends Schema.TaggedError<SecretMissing, { readonly brand: unique symbol }>()(
  "SecretMissing",
  {},
) {}

class MaySignWith extends Context.Service<MaySignWith, { readonly name: string }>()(
  "MaySignWith",
) {}

// Y4. Plant: make `check` answer an Effect (the answer lines fail); type the failure `unknown`; make `window`'s key optional (the no-key window line compiles).
const signInTypes = (
  project: Project,
  proof: SignIn.Proof,
  challenge: SignIn.Challenge,
  id: Ids.ProjectId,
  key: Ids.KeyId,
  human: Ids.HumanId,
  agent: Ids.AgentId,
  name: Ids.AgentName,
  bytes: Uint8Array,
) => {
  // check is plain: a Result of a sender, or one of the two answers, and nothing that runs.
  expectTypeOf(SignIn.check(project, proof, challenge)).toEqualTypeOf<
    Result.Result<Sender, UnknownKey | SignInRefused>
  >();
  expectTypeOf(SignIn.check(project, proof, challenge)).not.toExtend<
    Effect.Effect<unknown, unknown, unknown>
  >();
  expectTypeOf(SignIn.check(project, proof, challenge)).not.toExtend<PromiseLike<unknown>>();
  expectTypeOf(project.sender(key)).toEqualTypeOf<Option.Option<Sender>>();

  // prove gives the signer's own error and needs.
  const plain = SignIn.prove(id, challenge, { key, sign: () => E.succeed(bytes) });
  expectTypeOf(plain).toEqualTypeOf<Effect.Effect<SignIn.Proof, never, never>>();

  const secrets = SignIn.prove<SecretMissing, MaySignWith>(id, challenge, {
    key,
    sign: () =>
      E.gen(function* () {
        yield* MaySignWith;

        return bytes;
      }),
  });
  expectTypeOf(secrets).toEqualTypeOf<Effect.Effect<SignIn.Proof, SecretMissing, MaySignWith>>();

  // The four kinds, and an agent with and without a key.
  expectTypeOf<Sender["_tag"]>().toEqualTypeOf<"window" | "computer" | "command" | "agent">();
  const keyed = Sender.cases.agent.make({ id: agent, name, actsFor: human, key });
  const keyless = Sender.cases.agent.make({ id: agent, name, actsFor: human });
  // @ts-expect-error a window sender always has its key
  const noKey = Sender.cases.window.make({ actsFor: human });
  // @ts-expect-error an agent sender names its agent
  const noName = Sender.cases.agent.make({ id: agent, actsFor: human, key });

  // A challenge and a key id do not stand in for each other.
  // @ts-expect-error a key id is no challenge
  const keyAsChallenge = SignIn.check(project, proof, key);
  // @ts-expect-error a challenge is no key id
  const challengeAsKey = project.sender(challenge);

  return [plain, secrets, keyed, keyless, noKey, noName, keyAsChallenge, challengeAsKey];
};

it("Y4 type: check answers a Result of a Sender or UnknownKey or SignInRefused with no Effect or Promise, prove gives the signer's error and needs, a sender is one of four kinds, an agent may have no key and a window may not, and a challenge and a key id never stand in for each other", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(signInTypes).toBeFunction();
});
