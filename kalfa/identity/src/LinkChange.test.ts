// LK4, the bytes of a linked: the one text it has, pinned, drawn ones read back and written again byte for byte, and the bodies that are not it, refused by
// `read` and, signed validly by D, by `apply`. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";

import * as Change from "./Change.ts";
import { answer, contextFor, kept, N, sceneTexture, signText } from "./History.test-support.ts";
import * as Ids from "./Ids.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  accountOf,
  badBodies,
  drawnOf,
  linkedText,
  linkScene,
  linkTexture,
} from "./Links.test-support.ts";

const LINKED = `{"_tag":"linked","project":"p1","account":{"site":"github","id":583231}}\n`;

// LK4 format. Plant: write `id` before `site` (the pin is red).
it("LK4 format: a linked of project p1 and the github account 583231 is exactly the pinned text, and reads back as that change", () => {
  // format: the plan's "One value traced" step 2 fixes the text; decision 1911 fixes how a change is written.
  const project = Schema.decodeSync(Ids.ProjectId)("p1");
  const account = accountOf("github", 583231);

  expect(Change.text(Change.Linked.make({ project, account })), "the linked").toBe(LINKED);
  expect(Result.getOrUndefined(Change.read(LINKED)), "the linked reads back").toEqual({
    _tag: "linked",
    project,
    account,
  });
});

// LK4. Plant: read with `onExcessProperty: "ignore"` and no write-back compare (the login, human, agent and token lines land); type `id` as `Schema.Number`
// (the 1.5 line lands).
it.effect.prop(
  "LK4 the bytes: a linked of every drawn site and id reads back and writes the very same text, and each body that is no one text, a login beside or in place of the id, the id as text, 0, -1, 1.5, 2^53 or 1e3, a site with a capital, of 33 characters or a digit first, an extra human, agent or token, a token in the account, fields out of order, spaces, no line feed or no account, is NotAChange from read",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      const ctx = contextFor(scene);
      const drawn = drawnOf(draw);

      for (const site of drawn.sites) {
        for (const id of drawn.ids) {
          const text = linkedText(ctx.project, site, id);
          const read = Change.read(text);

          expect(Result.isSuccess(read), `${text}: reads`).toBe(true);
          expect(Result.map(read, Change.text), `${text}: writes back`).toEqual(
            Result.succeed(text),
          );
          expect(Result.getOrUndefined(read), `${text}: the change`).toEqual({
            _tag: "linked",
            project: ctx.project,
            account: accountOf(site, id),
          });

          for (const { note, body } of badBodies(ctx.project, site, id)) {
            expect(Result.isFailure(Change.read(body)), `${note}: read`).toBe(true);
          }
        }
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// LK4's apply half: the same bodies, each signed validly by D on the link scene, are NotAChange from apply. Plant: as LK4's.
it.effect.prop(
  "LK4 the bytes through apply: each body that is no one text of a linked, signed validly by D, is NotAChange from apply on the link scene",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      const s = linkScene(scene, draw);

      for (const site of s.drawn.sites) {
        for (const { note, body } of badBodies(s.ctx.project, site, s.drawn.ids[2])) {
          expect(
            answer(s.project.apply(kept(signText(body, s.ctx.world(N.D)), s.at))),
            `${note}: apply`,
          ).toBe("NotAChange");
        }
      }
    }),
  { arbitrary: { runs: 5, seed: SEED } },
);
