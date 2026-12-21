// P1, `Project.checkLink` agrees with `apply`: for every key of the link fixture and of the link scene, a key the project never had among them, on each of
// three sites, the check refuses with a reason exactly when a signed `linked` of an account no link names, on that site, by that key, is refused with it, and
// answers the key's human exactly when that `linked` lands. The link scene holds a link of each human, so (c5) and (c6) are reached on every site. It runs
// in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import { answer, kept, N, sceneTexture } from "./History.test-support.ts";
import { AccountId, Site } from "./Ids.ts";
import { V } from "./Invite.test-support.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  type LFixture,
  link,
  linkFixture,
  linkScene,
  linkTexture,
  signedL,
  SITES,
} from "./Links.test-support.ts";

/** Every key number a law tries: each key of the fixture, in or out, of every kind, and one the project never had. */
const KEYS = [...Object.values(N), V.L2, V.S2, V.W2, V.A2, V.K1, V.KS];

// P1. Plant: have `checkLink` ask only that the key is known, not that it is in: (c3) passes the check and is refused at apply.
it.effect.prop(
  "P1 checkLink agrees with apply: for every key of the link fixture and the link scene, and one the project never had, on github, slack-a and a 32-character site, checkLink(key, site) refuses with reason r exactly when a signed linked of an account no link names, by that key, on that site, is refused with r, for r among UnknownKey, KeyOut, NotHuman and SiteLinked, and answers the key's human exactly when that linked lands",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      const s = linkScene(scene, draw);
      const fresh = s.drawn.ids[2];
      const fixtures: ReadonlyArray<readonly [string, LFixture]> = [
        ["the link fixture", linkFixture(scene, draw.t0)],
        ["the link scene", s],
      ];
      const seen = new Set<string>();

      for (const [where, fixture] of fixtures) {
        for (const site of [SITES.github, SITES.slack, s.drawn.long]) {
          for (const n of KEYS) {
            const key = fixture.ctx.world(n).key;
            const label = `${where}, key ${n}, ${site}`;
            const checked = fixture.project.checkLink(key, Site.make(site));
            const applied = fixture.project.apply(
              kept(signedL(fixture.ctx, link(n, site, fresh)), fixture.at),
            );

            expect(
              Result.isSuccess(checked) ? "ok" : checked.failure.reason,
              `${label}: the check answers as apply`,
            ).toBe(answer(applied));

            if (Result.isSuccess(checked) && Result.isSuccess(applied)) {
              expect(
                applied.success.behind({ site: Site.make(site), id: AccountId.make(fresh) }),
                `${label}: the human the check answers is the one behind the link`,
              ).toEqual(Option.some(checked.success));
            }

            seen.add(answer(applied));
          }
        }
      }

      expect([...seen].toSorted(), "every answer is reached").toEqual([
        "KeyOut",
        "NotHuman",
        "SiteLinked",
        "UnknownKey",
        "ok",
      ]);
    }),
  { arbitrary: { runs: 5, seed: SEED } },
);
