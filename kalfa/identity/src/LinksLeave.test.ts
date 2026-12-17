// LK5 and LK6, a link goes with its key and never moves one: every way the key that signed a `linked` goes out takes that link away and frees its account
// and its site, while the links of other keys stay; and a link leaves every key, every sender, every sign-in answer and an `added`'s `seen` as they were.
// They run in memory on every pull request, on the link scene and the recovery scene; the draw varies the keys, the sites, the ids and the times.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import { answer, type Ctx, humanId, kept, N, sceneTexture } from "./History.test-support.ts";
import { H, V } from "./Invite.test-support.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  accountOf,
  accountsExpected,
  accountsHeld,
  foldL,
  HUMANS,
  link,
  linkFixture,
  linkScene,
  linksExpected,
  linksWhole,
  linkTexture,
  recovered,
  SITES,
  signedL,
  startedOver,
  validLinks,
} from "./Links.test-support.ts";
import type { Project } from "./Project.ts";
import { added, R, recoveryScene, RH, signedR } from "./Recovery.test-support.ts";
import { validProof } from "./SignIn.test-support.ts";
import * as SignIn from "./SignIn.ts";

const runs = (count: number) => ({ arbitrary: { runs: count, seed: SEED } });

/**
 * A link gone: behind is none, the human's accounts drop it, `links` still holds it, and its account and its site link again by `signer`, a key of kind human
 * of `h` that is in, with behind then answering `h`.
 */
const gone = (
  project: Project,
  ctx: Ctx,
  at: number,
  was: { readonly site: string; readonly id: number; readonly h: number },
  relink: { readonly signer: number; readonly h: number },
  note: string,
): void => {
  const account = accountOf(was.site, was.id);

  expect(project.behind(account), `${note}: behind is none`).toEqual(Option.none());
  expect(
    accountsHeld(project, humanId(ctx, was.h)).some(
      (each) => each.site === was.site && each.id === was.id,
    ),
    `${note}: accounts drops it`,
  ).toBe(false);
  expect(
    linksWhole(project).some(
      (each) => each.account.site === was.site && each.account.id === was.id,
    ),
    `${note}: links still holds it`,
  ).toBe(true);

  const again = project.apply(kept(signedL(ctx, link(relink.signer, was.site, was.id)), at));

  expect(answer(again), `${note}: the account and its site link again`).toBe("ok");

  if (Result.isSuccess(again)) {
    expect(
      again.success.behind(account),
      `${note}: behind is the human that linked it again`,
    ).toEqual(Option.some(humanId(ctx, relink.h)));
  }
};

// LK5. Plant: store presence on the link and never derive it from the key (every (l4) line is red); free a link when its human has no key in, not when its
// key goes (the revoke-one-device lines are red).
it.effect.prop(
  "LK5 links go with their key: after the key that linked is revoked by its own human or by the other, its human starts over, or recovers with the sheet, behind is none, accounts drops the link, links still holds it, and the account and its site link again; the links of other keys of the same human, and of the other human, stay",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      const s = linkScene(scene, draw);
      const { ctx } = s;
      // L links slack-a Y for h1 too, so a revoke of D leaves a link of another key of h1.
      const both = foldL(s, [link(N.L, SITES.slack, s.Y)]);
      const github = { site: SITES.github, id: s.X, h: H.h1 };
      const h1 = humanId(ctx, H.h1);

      for (const [note, signer] of [
        ["(l4) D revoked by L, its own human", N.L],
        ["(l4) D revoked by L2, the other human", V.L2],
      ] as const) {
        const out = foldL(both, [{ _: "revoke", signer, target: N.D }]);

        expect(linksWhole(out.project), `${note}: the links are the model's`).toEqual(
          linksExpected(ctx, out.state),
        );
        gone(out.project, ctx, out.at, github, { signer: N.L, h: H.h1 }, note);
        expect(accountsHeld(out.project, h1), `${note}: L's link stays`).toEqual([
          accountOf(SITES.slack, s.Y),
        ]);
        expect(
          out.project.behind(accountOf(s.drawn.long, s.Y)),
          `${note}: h2's link stays`,
        ).toEqual(Option.some(humanId(ctx, H.h2)));

        for (const h of HUMANS) {
          expect(accountsHeld(out.project, humanId(ctx, h)), `${note}: accounts ${h}`).toEqual(
            accountsExpected(out.state, h),
          );
        }
      }

      const over = startedOver(s);

      gone(
        over.project,
        ctx,
        s.at,
        { site: s.drawn.long, id: s.Y, h: H.h2 },
        { signer: over.key, h: H.h2 },
        "(l4) h2 started over",
      );
      expect(
        over.project.behind(accountOf(SITES.github, s.X)),
        "(l4) h2's start-over leaves h1's link",
      ).toEqual(Option.some(h1));

      const back = recovered(scene, draw.t0, s.X, s.Y);

      expect(
        back.linked.behind(accountOf(SITES.github, s.X)),
        "(l4) before the recovery, h1's link is here",
      ).toEqual(Option.some(back.ctx.human));
      gone(
        back.project,
        back.ctx,
        draw.t0,
        { site: SITES.github, id: s.X, h: RH.h1 },
        { signer: back.device, h: RH.h1 },
        "(l4) h1 recovered",
      );
      expect(
        back.project.behind(accountOf(SITES.slack, s.Y)),
        "(l4) h1's recovery leaves h2's link",
      ).toEqual(Option.some(humanId(back.ctx, RH.h2)));
    }),
  runs(5),
);

/** Each key of the world a project's model holds, with what `sender` and `SignIn.check` answer for it. */
const keyAnswers = (project: Project, ctx: Ctx, numbers: ReadonlyArray<number>) => {
  const challenge = SignIn.fromBytes(new Uint8Array(32).fill(9));

  return numbers.map((n) => {
    const pair = ctx.world(n);

    return {
      n,
      sender: project.sender(pair.key),
      check: SignIn.check(project, validProof(pair, ctx.project, challenge), challenge),
    };
  });
};

// LK6. Plant: stamp `#keysAt` on a link (the added lines are KeysChanged); give a linked human's key a sender change (the sender lines are red).
it.effect.prop(
  "LK6 a link never moves a key: after each link that lands, keys is the very same list, sender and SignIn.check answer the same for every key, and on the recovery scene a recovery and a new sheet whose seen is the revision before a linked of their own human still land",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      // The (l1) links of the link scene, each tried on the invite fixture with no link yet, so no human here has linked before.
      const base = linkFixture(scene, draw.t0);
      const numbers = base.state.model.rows.map((row) => row.n);
      const before = keyAnswers(base.project, base.ctx, numbers);

      for (const { note, move } of validLinks(linkScene(scene, draw))) {
        const applied = base.project.apply(kept(signedL(base.ctx, move), base.at));

        if (Result.isFailure(applied)) {
          return expect.fail(`${note}: ${answer(applied)}`);
        }

        expect(applied.success.keys, `${note}: keys is the very same list`).toBe(base.project.keys);
        expect(
          keyAnswers(applied.success, base.ctx, numbers),
          `${note}: every sender and sign-in answer`,
        ).toEqual(before);
      }

      const r = recoveryScene(scene, draw.t0);
      const seen = r.project.revision;

      for (const [signer, h] of [
        [R.D, "h1's device D"],
        [R.L2, "h2's device L2"],
      ] as const) {
        const linked = r.project.apply(
          kept(signedL(r.ctx, link(signer, SITES.github, signer + 1)), r.at),
        );

        if (Result.isFailure(linked)) {
          return expect.fail(`the link by ${h}: ${answer(linked)}`);
        }

        const sheet = signer === R.D ? R.S : R.S2;

        for (const [note, move] of [
          ["a recovery", added(sheet, R.FRESH, R.FRESH + 1, seen)],
          ["a new sheet", added(signer, undefined, R.FRESH + 1, seen)],
        ] as const) {
          expect(
            answer(linked.success.apply(kept(signedR(r.ctx, move), r.at))),
            `${note} seen before a link by ${h}`,
          ).toBe("ok");
        }
      }
    }),
  runs(5),
);
