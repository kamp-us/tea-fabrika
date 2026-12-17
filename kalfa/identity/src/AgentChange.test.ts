// C3, the bytes of a joined and a left: the one text each has, pinned, drawn ones read back and written again byte for byte, and the bodies that are not
// it, refused by `read` and by `apply`. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";

import { agentScene, badBodies, joinedText, leftText } from "./Agents.test-support.ts";
import * as Change from "./Change.ts";
import { answer, contextFor, kept, N, sceneTexture, signText } from "./History.test-support.ts";
import * as Ids from "./Ids.ts";
import { inviteTexture } from "./Invite.test-support.ts";
import { SEED } from "./Keys.test-support.ts";

const JOINED = `{"_tag":"joined","project":"p1","agent":{"id":"a1","name":"lead"}}\n`;

const LEFT = `{"_tag":"left","project":"p1","agent":"a1"}\n`;

// C3 format. Plant: write `name` before `id` (the joined pin is red).
it("C3 format: a joined of project p1 and agent a1 named lead, and a left of a1, are exactly the pinned texts, and read back as those changes", () => {
  // format: decision 1911 fixes how a change is written; 1818's ruling names the two changes and their fields.
  const project = Schema.decodeSync(Ids.ProjectId)("p1");
  const id = Ids.AgentId.make("a1");
  const name = Ids.AgentName.make("lead");

  expect(Change.text(Change.Joined.make({ project, agent: { id, name } })), "the joined").toBe(
    JOINED,
  );
  expect(Change.text(Change.Left.make({ project, agent: id })), "the left").toBe(LEFT);
  expect(Result.getOrUndefined(Change.read(JOINED)), "the joined reads back").toEqual({
    _tag: "joined",
    project,
    agent: { id, name },
  });
  expect(Result.getOrUndefined(Change.read(LEFT)), "the left reads back").toEqual({
    _tag: "left",
    project,
    agent: id,
  });
});

// C3. Plant: read with `onExcessProperty: "ignore"` and no write-back compare (the extra-key lines land); make `parent` an optional key now (its line lands).
it.effect.prop(
  "C3 the bytes: a joined and a left of drawn ids and names read back and write the very same text, and each body that is no one text, a joined with no name, an extra key, a parent, spaces, its fields out of order or no line feed, or a left whose agent is a struct, out of order or with an extra key, is NotAChange from read",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const ctx = contextFor(scene);

      for (const [index, id] of ctx.agentIds.entries()) {
        const name = ctx.agentNames[index] ?? Ids.AgentName.make("x");

        for (const text of [joinedText(ctx.project, id, name), leftText(ctx.project, id)]) {
          const read = Change.read(text);

          expect(Result.isSuccess(read), `${text}: reads`).toBe(true);
          expect(Result.map(read, Change.text), `${text}: writes back`).toEqual(
            Result.succeed(text),
          );
        }

        for (const { note, body } of badBodies(ctx, id, name)) {
          expect(Result.isFailure(Change.read(body)), `${note}: read`).toBe(true);
        }
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// C3's apply half: the same bodies, each signed validly by D on the agent scene, are NotAChange from apply. Plant: as C3's.
it.effect.prop(
  "C3 the bytes through apply: each body that is no one text of a joined or a left, signed validly by D, is NotAChange from apply on the agent scene",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.sync(() => {
      const a = agentScene(scene, time.t0);

      for (const [index, id] of a.ctx.agentIds.entries()) {
        const name = a.ctx.agentNames[index] ?? Ids.AgentName.make("x");

        for (const { note, body } of badBodies(a.ctx, id, name)) {
          expect(
            answer(a.project.apply(kept(signText(body, a.ctx.world(N.D)), a.at))),
            `${note}: apply`,
          ).toBe("NotAChange");
        }
      }
    }),
  { arbitrary: { runs: 5, seed: SEED } },
);
