// G1 and G2: what a grant makes and when a key, agent id or name can be granted.
import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import {
  agentFor,
  agentsFor,
  agentsHeld,
  answer,
  GRANT_KINDS,
  judge,
  kept,
  keysHeld,
  livesIn,
  misnamed,
  type Move,
  N,
  sceneTexture,
  signedMove,
  signText,
  succeeded,
} from "./History.test-support.ts";
import * as Ids from "./Ids.ts";
import { Origin, State } from "./Key.ts";
import { between, SEED } from "./Keys.test-support.ts";
import { grant, revoke, world } from "./Project.test-support.ts";

// G1. Plant: check only keys that are in ((n) is taken); delete the known check ((m) is taken); record the granted key as granted by the first device (the origin of a grant by L); give a granted key the
// kind of its granter; add the new key at the front of the list; let a grant of a kind change the humans.
it.effect.prop(
  "G1 grants: a key of kind human lets in a new key of each of the five kinds, with its human, granted by it and in, last in the list, and a grant of a key that is in or of a key that is out is KeyKnown",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { fixture, ctx, pair, project } = world(scene);

      for (const signer of [N.D, N.L]) {
        for (const [index, kind] of GRANT_KINDS.entries()) {
          const target = 200 + index;
          const next = project.apply(kept(signedMove(ctx, grant(signer, target, kind))));

          const key = {
            id: pair(target).key,
            kind,
            human: ctx.human,
            origin: Origin.cases.granted.make({ grantedBy: pair(signer).key }),
            state: State.cases.in.make({}),
          };

          expect(answer(next), `key ${signer} grants a key of kind ${kind}`).toBe("ok");
          expect(
            keysHeld(succeeded(next)),
            `${signer} grants ${kind}: the new key is last, the others are as they were`,
          ).toEqual([...keysHeld(project), key]);
          expect(succeeded(next).humans, "and the humans are as they were").toEqual(project.humans);
        }
      }

      // Each of the five kinds, through the model that says what the grant makes.
      for (const [index, kind] of GRANT_KINDS.entries()) {
        const move: Move = { _: "grant", signer: N.D, target: 400 + index, kind };
        const verdict = judge(fixture.model, move);
        const next = project.apply(kept(signedMove(ctx, move)));

        expect(answer(next), `a grant of kind ${kind}`).toBe("ok");
        expect(verdict._, `the model takes it`).toBe("ok");
        expect(keysHeld(succeeded(next)).at(-1)?.kind, `the kind is ${kind}`).toBe(kind);
      }

      // (m): a key that is in. (n): a key that is out.
      for (const n of livesIn(fixture.model)) {
        expect(
          answer(project.apply(kept(signedMove(ctx, grant(N.D, n))))),
          `(m) key ${n} is in: KeyKnown`,
        ).toBe("KeyKnown");
      }

      for (const n of fixture.model.rows
        .filter((row) => row.out !== undefined)
        .map((row) => row.n)) {
        expect(
          answer(project.apply(kept(signedMove(ctx, grant(N.L, n))))),
          `(n) key ${n} is out: KeyKnown`,
        ).toBe("KeyKnown");
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// G2. Plant: check only ids of agents whose key is in ((n1)'s out line is red); count an out agent's name as taken ((n3) is red); drop the name check ((n2) is red);
// drop the struct check ((n4) is taken).
it.effect.prop(
  "G2 agent grants: a key of kind human lets in an agent's key, and the agent comes onto the project's agents last, with its id, its name, the signer's human and its key; an id an agent had, its key in or out, is AgentKnown; a name an agent of the human holds while its key is in is NameTaken; a name whose agent's key is out is free; and an agent field that does not fit the kind is NotAChange",
  { scene: sceneTexture, at: between(0, 1_000_000) },
  ({ scene, at }) =>
    Effect.sync(() => {
      const { fixture, ctx, pair, project } = world(scene);
      const id = (text: string) => Ids.AgentId.make(`${text}${at}`);
      const name = (text: string) => Ids.AgentName.make(`${text}${at}`);
      const agentGrant = (
        signer: number,
        target: number,
        agent: { readonly id: Ids.AgentId; readonly name: Ids.AgentName },
      ): Extract<Move, { readonly _: "grant" }> => ({
        _: "grant",
        signer,
        target,
        kind: "agent",
        agent,
      });
      const lands = (move: Extract<Move, { readonly _: "grant" }>, label: string) => {
        const next = project.apply(kept(signedMove(ctx, move)));
        const agent = move.agent ?? agentFor(move.target);

        expect(answer(next), `${label}: taken`).toBe("ok");
        expect(
          agentsHeld(succeeded(next)),
          `${label}: the agent is last, the others as they were`,
        ).toEqual([
          ...agentsHeld(project),
          {
            id: agent.id,
            name: agent.name,
            human: ctx.human,
            key: Option.some(pair(move.target).key),
          },
        ]);
        expect(keysHeld(succeeded(next)).at(-1)?.id, `${label}: and its key is in`).toBe(
          pair(move.target).key,
        );
      };

      expect(agentsHeld(project), "the fixture's agents: A, in, and R2, out").toEqual(
        agentsFor(ctx, fixture.model),
      );
      expect(agentsHeld(project).length, "two agents").toBe(2);

      // A fresh agent, granted by the device and by a second human key, with the scene's drawn id and name, and with a fresh one.
      for (const signer of [N.D, N.L]) {
        const drawn = {
          id: scene.agentIds[at % scene.agentIds.length] ?? id("d"),
          name: scene.agentNames[at % scene.agentNames.length] ?? name("d"),
        };
        const move = agentGrant(signer, 600 + signer, drawn);
        const verdict = judge(fixture.model, move);

        if (verdict._ === "ok") {
          lands(move, `key ${signer} grants a drawn agent`);
        } else {
          expect(
            answer(project.apply(kept(signedMove(ctx, move)))),
            `key ${signer}, a drawn agent the model refuses`,
          ).toBe(verdict.reason);
        }

        lands(
          agentGrant(signer, 610 + signer, { id: id("f"), name: name("f") }),
          `key ${signer} grants a fresh agent`,
        );
      }

      // (n1): A's id, A in; R2's id, R2 out.
      for (const [label, n] of [
        ["in", N.A],
        ["out", N.R2],
      ] as const) {
        expect(
          answer(
            project.apply(
              kept(signedMove(ctx, agentGrant(N.D, 620, { id: agentFor(n).id, name: name("n1") }))),
            ),
          ),
          `(n1) the id of an agent whose key is ${label}`,
        ).toBe("AgentKnown");
      }

      // (n2): A's name, A in.
      expect(
        answer(
          project.apply(
            kept(signedMove(ctx, agentGrant(N.L, 621, { id: id("n2"), name: agentFor(N.A).name }))),
          ),
        ),
        "(n2) the name of an agent whose key is in",
      ).toBe("NameTaken");

      // (n3): R2's name, R2 out.
      lands(
        agentGrant(N.D, 622, { id: id("n3"), name: agentFor(N.R2).name }),
        "(n3) the name of an agent whose key is out",
      );

      // (n4): an agent field that does not fit the kind, signed validly by the device.
      for (const { id: label, body } of misnamed(ctx, 623)) {
        expect(answer(project.apply(kept(signText(body, pair(N.D))))), `(n4) ${label}`).toBe(
          "NotAChange",
        );
      }

      // A revoke of A frees its name, and never its id.
      const freed = succeeded(project.apply(kept(signedMove(ctx, revoke(N.D, N.A)))));

      expect(
        answer(
          freed.apply(
            kept(signedMove(ctx, agentGrant(N.D, 624, { id: id("n5"), name: agentFor(N.A).name }))),
          ),
        ),
        "A's name, once A is out",
      ).toBe("ok");
      expect(
        answer(
          freed.apply(
            kept(signedMove(ctx, agentGrant(N.D, 625, { id: agentFor(N.A).id, name: name("n5") }))),
          ),
        ),
        "A's id, once A is out",
      ).toBe("AgentKnown");
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
