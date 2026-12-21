// LK1, LK2, LK3 and LK9, a human's link to an outside account: a `linked` lands as a link of the signer's human, links that meet a link here by account or
// by site are refused or land as the plan lists, the gates every signed change meets, and every value a link makes is frozen. They run in memory on every
// pull request, on the link scene (the invite fixture with a link of h1 and one of h2 here), so every class is reached in every run; the draw varies the
// keys, the sites, the ids and the times.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import { holdings } from "./Frozen.test-support.ts";
import { answer, humanId, kept, N, sceneTexture } from "./History.test-support.ts";
import { H } from "./Invite.test-support.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  accountOf,
  accountsExpected,
  accountsHeld,
  behindExpected,
  gateProbes,
  HUMANS,
  type LFixture,
  type LMove,
  type LProbe,
  linkProbes,
  linkScene,
  linksExpected,
  linksWhole,
  linkTexture,
  judgeL,
  signedL,
  tryL,
  validLinks,
  verdictOf,
} from "./Links.test-support.ts";
import type { Project } from "./Project.ts";

const runs = (count: number) => ({ arbitrary: { runs: count, seed: SEED } });

/** The project a move lands at, and the state the model then holds, or a failure of the law. */
const landed = (l: LFixture, move: LMove, note: string): LFixture => {
  const applied = l.project.apply(kept(signedL(l.ctx, move), l.at));
  const verdict = judgeL(l.state, move, l.at);

  if (Result.isFailure(applied) || verdict._ !== "ok") {
    return expect.fail(
      `${note}: the project gave ${answer(applied)} and the model ${verdictOf(verdict)}`,
    );
  }

  return { ...l, project: applied.success, state: verdict.state };
};

/** The four lists a link never touches are the very values they were. */
const sameLists = (before: Project, after: Project, note: string): void => {
  expect(after.keys, `${note}: keys is the very same list`).toBe(before.keys);
  expect(after.humans, `${note}: humans is the very same list`).toBe(before.humans);
  expect(after.invites, `${note}: invites is the very same list`).toBe(before.invites);
  expect(after.agents, `${note}: agents is the very same list`).toBe(before.agents);
};

/** A move refused or landing as its probe says, the model agreeing; a refused move leaves the project it was tried on as it was. */
const checkProbe = (l: LFixture, probe: LProbe): void => {
  const label = `${probe.cls} ${probe.note}`;
  const before = linksWhole(l.project);

  expect(tryL(l, probe.move), label).toBe(probe.reason);
  expect(verdictOf(judgeL(l.state, probe.move, l.at)), `${label}: the model agrees`).toBe(
    probe.reason,
  );
  expect(linksWhole(l.project), `${label}: the project tried on is as it was`).toEqual(before);
};

// LK1. Plant: take the human from the project's first human, not the signer's (L2's line); match `behind` by `id` alone (D's slack-a Y line, the id of h2's
// link on another site).
it.effect.prop(
  "LK1 a link lands: a linked signed by D, by L and by h2's device L2 lands at the next revision, the link is last on links with the account, the signer's human and linkedBy the signer, keys, humans, invites and agents are the very values they were, behind answers the signer's human, accounts holds it last, and the other human's accounts are unchanged",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      const s = linkScene(scene, draw);
      const { ctx } = s;

      for (const { note, move, human: h } of validLinks(s)) {
        const after = landed(s, move, note);
        const project = after.project;
        const human = humanId(ctx, h);
        const account = accountOf(move.site, move.id);
        const other = h === H.h1 ? H.h2 : H.h1;

        expect(project.revision, `${note}: the next revision`).toBe(s.project.revision + 1);
        expect(linksWhole(project).at(-1), `${note}: the link is last`).toEqual({
          account,
          human,
          linkedBy: ctx.world(move.signer).key,
        });
        expect(linksWhole(project), `${note}: the links are the model's`).toEqual(
          linksExpected(ctx, after.state),
        );
        expect(project.links.length, `${note}: one link more`).toBe(s.project.links.length + 1);

        for (const [index, each] of s.project.links.entries()) {
          expect(project.links[index], `${note}: link ${index} is the very value it was`).toBe(
            each,
          );
        }

        sameLists(s.project, project, note);
        expect(project.behind(account), `${note}: behind is the signer's human`).toEqual(
          Option.some(human),
        );
        expect(accountsHeld(project, human).at(-1), `${note}: accounts holds it last`).toEqual(
          account,
        );
        expect(accountsHeld(project, human), `${note}: accounts are the model's`).toEqual(
          accountsExpected(after.state, h),
        );
        expect(
          accountsHeld(project, humanId(ctx, other)),
          `${note}: the other human's accounts are unchanged`,
        ).toEqual(accountsHeld(s.project, humanId(ctx, other)));
      }
    }),
  runs(10),
);

// LK2. Plant: check only the signer's human for the account (the other-human lines land); check the site across every human (h2's same-site line is
// SiteLinked); check the site before the account (the lines that hit both are SiteLinked).
it.effect.prop(
  "LK2 links refused: a linked of an account in a link here is AccountKnown, by the key that linked it, another key of that human or a key of the other human, and when it also hits a site the signer's human linked; a linked on a site the signer's human linked is SiteLinked, by the same key or another; another site of the same human and the same site of the other human land; a refused project is the very value it was",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      const s = linkScene(scene, draw);
      const probes = linkProbes(s);

      expect(new Set(probes.map((probe) => probe.cls)), "every class").toEqual(
        new Set(["(l2)", "(l3)"]),
      );

      for (const probe of probes) {
        checkProbe(s, probe);
      }
    }),
  runs(10),
);

// LK3. Plant: handle `linked` right after `read`, before the kind check (the agent and command lines land).
it.effect.prop(
  "LK3 the gates: a linked signed by a key of kind window, agent, computer, command or recovery is NotHuman, by a key that is out KeyOut, by a key never had UnknownKey, for the other project OtherProject, and signed over other bytes BadSignature, and the project is as it was",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      const s = linkScene(scene, draw);

      for (const probe of gateProbes(s)) {
        checkProbe(s, probe);
      }

      for (const h of HUMANS) {
        expect(
          accountsHeld(s.project, humanId(s.ctx, h)),
          `${h}: accounts are the model's`,
        ).toEqual(accountsExpected(s.state, h));
      }

      for (const site of s.drawn.sites) {
        for (const id of s.drawn.ids) {
          expect(s.project.behind(accountOf(site, id)), `behind ${site} ${id}`).toEqual(
            behindExpected(s.ctx, s.state, site, id),
          );
        }
      }
    }),
  runs(5),
);

// LK9. Plant: freeze the link but not its `account` (the account line is not frozen).
it.effect.prop(
  "LK9 frozen: after each link that lands, and after a revoke that takes a link out, links, each link and each link's account are frozen, with every other value a project holds",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.sync(() => {
      const s = linkScene(scene, draw);
      const projects: Array<readonly [string, Project]> = validLinks(s).map(
        ({ note, move }) => [note, landed(s, move, note).project] as const,
      );
      const [first] = validLinks(s);
      const linked = landed(s, first?.move ?? expect.fail("a link"), "the link");
      const revoked = landed(linked, { _: "revoke", signer: N.L, target: N.D }, "L revokes D");

      projects.push(["after a revoke of D", revoked.project]);

      for (const [note, project] of projects) {
        const held = holdings(project);

        expect(
          held.filter(([name]) => name.startsWith("link")).length,
          `${note}: the links, each link and each account are held`,
        ).toBe(1 + 2 * project.links.length);

        for (const [name, value] of held) {
          expect(Object.isFrozen(value), `${note}: ${name} is frozen`).toBe(true);
        }
      }
    }),
  runs(5),
);
