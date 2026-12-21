import { expect, it } from "@effect/vitest";
import { Permission } from "@kalfa/permissions";
import * as Permissions from "@kalfa/permissions/ledger";
import { Effect, Result } from "effect";

import { model } from "./index.ts";
import { depth, draws, fixture, refused } from "./Tree.test-support.ts";

class Read extends Permission<Read>()("test/tree/read", {
  model,
  on: "room",
  permission: "read",
}) {}
class Write extends Permission<Write>()("test/tree/write", {
  model,
  on: "room",
  permission: "write",
}) {}
class Use extends Permission<Use>()("test/tree/use", { model, on: "room", permission: "use" }) {}

const actions = [
  [Read, "read", "reader", "agentReader", "readRole"],
  [Write, "write", "writer", "agentWriter", "writeRole"],
  [Use, "use", "user", "agentUser", "useRole"],
] as const;

it.effect.prop(
  "T13 each model permission requires both the agent and its linked human",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { room, name, add, browser, summon, grant, them, owner } = yield* fixture(draw);
      const agent = yield* summon;
      const subject = `agent:${encodeURIComponent(agent.id)}` as const;
      const human = `human:${agent.actsFor}` as const;
      const object = `room:${room}` as const;
      const link = { object: human, relation: "agent", subject } as const;
      const role = "role:team" + draw.id;
      const tree = yield* browser([agent]);
      yield* add("public", room, name, "own");
      const { empty, step } = Permissions.replay(model);
      for (const [check, action, direct, own, via] of actions) {
        for (const humanRole of [false, true]) {
          for (const agentRole of [false, true]) {
            let state = empty;
            const put = (object: string, relation: string, subject: string) => {
              state = Result.getOrThrow(
                step(state, { type: "Write", body: { object, relation, subject } }),
              );
            };
            if (humanRole || agentRole) put(object, via, role);
            const addHuman = () =>
              humanRole ? put(role, "member", human) : put(object, direct, human);
            const addAgent = () =>
              agentRole ? put(role, "agentMember", subject) : put(object, own, subject);
            const pass = (contextual: readonly (typeof link)[]) =>
              check.checkIn(state, subject, object, { contextual })._tag === "Success";
            const [first, second] = draw.order
              ? ([addAgent, addHuman] as const)
              : ([addHuman, addAgent] as const);
            first();
            expect(pass([link])).toBe(false);
            second();
            expect(pass([])).toBe(false);
            expect(pass([{ ...link, object: `human:${owner}` }])).toBe(false);
            expect(pass([link])).toBe(true);
            expect(check.checkIn(state, human, object)._tag).toBe("Success");
          }
        }
        yield* grant(room, own, subject);
        yield* refused(tree.check(room, action), "denied");
        yield* grant(room, direct, them);
        yield* tree.check(room, action);
        yield* grant(room, direct, them, "Delete");
        yield* refused(tree.check(room, action), "denied");
      }
    }),
  depth,
);
