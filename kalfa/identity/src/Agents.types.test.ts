// Y8, the agent's types: what `agentsFor` and `agent` answer, the agent's two cases and the fields each holds, and Membership's calls, which gain none. They
// are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must
// stay a compile error. The helper holds the law's lines and takes its values as parameters, and its `it` only names it, so the file also runs under vitest
// by path.
import { expectTypeOf, it } from "@effect/vitest";
import { type Effect, Option } from "effect";

import type * as Ids from "./Ids.ts";
import type { Agent } from "./Key.ts";
import type { Membership } from "./Membership.ts";
import type { Project } from "./Project.ts";
import type { Sender } from "./Sender.ts";

// Y8. Plant: add `agents` to `Membership` (the keys line fails); type the summoned case's `key` as `Option<KeyId>` (the no-key line compiles, so its
// `@ts-expect-error` fails); answer `agentsFor` as an Effect (its line fails).
const agentTypes = (
  project: Project,
  human: Ids.HumanId,
  name: Ids.AgentName,
  id: Ids.AgentId,
  key: Ids.KeyId,
) => {
  expectTypeOf(project.agentsFor(human)).toEqualTypeOf<ReadonlyArray<Agent>>();
  expectTypeOf(project.agent(human, name)).toEqualTypeOf<Option.Option<Sender>>();
  expectTypeOf(project.agentsFor(human)).not.toExtend<Effect.Effect<unknown, unknown, unknown>>();
  expectTypeOf(project.agent(human, name)).not.toExtend<Effect.Effect<unknown, unknown, unknown>>();
  expectTypeOf<Agent["_tag"]>().toEqualTypeOf<"keyed" | "summoned">();
  expectTypeOf<keyof Membership["Service"]>().toEqualTypeOf<"view" | "changes" | "submit">();

  type Summoned = Extract<Agent, { readonly _tag: "summoned" }>;
  type Keyed = Extract<Agent, { readonly _tag: "keyed" }>;

  expectTypeOf<Summoned["leftBy"]>().toEqualTypeOf<Option.Option<Ids.KeyId>>();
  expectTypeOf<Summoned["summonedBy"]>().toEqualTypeOf<Ids.KeyId>();
  expectTypeOf<Keyed["key"]>().toEqualTypeOf<Option.Option<Ids.KeyId>>();
  expectTypeOf<"summonedBy" extends keyof Keyed ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<"leftBy" extends keyof Keyed ? true : false>().toEqualTypeOf<false>();

  const fields = { id, name, human, summonedBy: key, leftBy: Option.none() };
  const summoned: Agent = { _tag: "summoned", ...fields, key: Option.none() };
  // @ts-expect-error a summoned agent holds no key
  const withKey: Agent = { _tag: "summoned", ...fields, key: Option.some(key) };
  const keyedSummoner: Agent = {
    _tag: "keyed",
    id,
    name,
    human,
    key: Option.some(key),
    // @ts-expect-error a keyed agent has no summoner
    summonedBy: key,
  };

  return [summoned, withKey, keyedSummoner];
};

it("Y8 type: agentsFor answers a ReadonlyArray of Agent and agent an Option of a Sender, neither an Effect; an agent is keyed or summoned, a summoned agent holds no key, a keyed agent has no summoner, and Membership's calls are exactly view, changes and submit", () => {
  // type: the compiler is the generator; this only names the law under vitest.
  expectTypeOf(agentTypes).toBeFunction();
});
