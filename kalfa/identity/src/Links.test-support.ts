// What the link laws of `@kalfa/identity` share: the `linked` move and the exact text it signs, written here by hand so no law leans on the product's own
// writer, a small link model beside the invite model, written from the plan's check order and not from the product, what a project must hold and answer for
// it, the link scene the class laws probe, the classes of the plan on it, the bodies that are no one text, and the walker.
//
// The model keeps every link in the order it came: the account, the human's number and the number of the key that signed its `linked`. Whether a link is
// here is worked out from the key rows each time, never stored: a link is here while the key that signed it is in.
import { Arbitrary, Option, Result } from "effect";

import type { OutsideAccount } from "./Accounts.ts";
import type { Reason } from "./Errors.ts";
import {
  answer,
  type Ctx,
  humanId,
  kept,
  type Model,
  N,
  nth,
  numbers,
  type Scene,
  signText,
} from "./History.test-support.ts";
import { AccountId, type HumanId, Site } from "./Ids.ts";
import {
  accept,
  type AnyMove,
  H,
  inviteFixture,
  inviteGrant,
  invite,
  judgeAny,
  SAME,
  signedAny,
  startOverScene,
  V,
} from "./Invite.test-support.ts";
import type { Link } from "./Key.ts";
import { between } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import { added, R, recoveryScene, signedR } from "./Recovery.test-support.ts";
import * as Signed from "./Signed.ts";

// ---- the accounts a law draws

/** The largest account id: 2^53 - 1, the largest whole number a JSON reader keeps exactly. */
const MAX_ID = Number.MAX_SAFE_INTEGER;

/** The two short site names every law uses: GitHub's, and a chat app's with a `-`. */
export const SITES = { github: "github", slack: "slack-a" } as const;

const SITE_FIRST = [..."abcdefghijklmnopqrstuvwxyz"];

const SITE_REST = [..."abcdefghijklmnopqrstuvwxyz0123456789-"];

/** A site name of exactly 32 characters, the longest a site may be: a letter, then 31 letters, digits or `-`. */
const longSite: Arbitrary.Arbitrary<string> = Arbitrary.all({
  first: between(0, SITE_FIRST.length - 1),
  rest: Arbitrary.array(between(0, SITE_REST.length - 1), { minLength: 31, maxLength: 31 }),
}).pipe(
  Arbitrary.map(
    ({ first, rest }) =>
      `${SITE_FIRST[first] ?? "a"}${rest.map((index) => SITE_REST[index]).join("")}`,
  ),
);

/**
 * (a): what a link law draws beside the scene: the time the invite fixture starts at, a 32-character site, and three ids, 1, 2^53 - 1 and one between, of
 * which `pick` names the first; the other two follow in turn, so `X` and `Y` are never one id.
 */
export const linkTexture = Arbitrary.all({
  t0: between(0, 1_000_000_000_000),
  long: longSite,
  pick: between(0, 2),
  mid: between(2, MAX_ID - 1),
});

type LinkDraw = typeof linkTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The accounts of a draw: the three sites, and the three ids in the order `pick` gives. */
interface Drawn {
  readonly sites: readonly [string, string, string];
  readonly ids: readonly [number, number, number];
  /** The long site. */
  readonly long: string;
}

export const drawnOf = (draw: LinkDraw): Drawn => {
  const all = [1, MAX_ID, draw.mid] as const;
  const at = (offset: number): number => all[(draw.pick + offset) % 3] ?? 1;

  return {
    sites: [SITES.github, SITES.slack, draw.long],
    ids: [at(0), at(1), at(2)],
    long: draw.long,
  };
};

/** An account as the project takes it. */
export const accountOf = (site: string, id: number): OutsideAccount => ({
  site: Site.make(site),
  id: AccountId.make(id),
});

// ---- the texts

/** The one text of a `linked`, written by hand in the plan's field order: tag, project, then the account's site and id, and one line feed. */
export const linkedText = (project: string, site: string, id: number): string =>
  `${JSON.stringify({ _tag: "linked", project, account: { site, id } })}\n`;

// ---- the moves

/** How a `linked` is bent: it names the other project, or its signature is over other bytes. */
type LinkBent = "other project" | "other bytes";

/** A `linked`, signed by a key of the world, maybe bent. */
interface LinkMove {
  readonly _: "link";
  readonly signer: number;
  readonly site: string;
  readonly id: number;
  readonly bent?: LinkBent;
}

/** Any move of a link history: one of the invite file's, or a `linked`. */
export type LMove = AnyMove | LinkMove;

const isLinkMove = (move: LMove): move is LinkMove => move._ === "link";

export const link = (signer: number, site: string, id: number, bent?: LinkBent): LinkMove =>
  bent === undefined ? { _: "link", signer, site, id } : { _: "link", signer, site, id, bent };

/** The signed value of any move. A move bent to other bytes is signed over its text with a space added, under its own text. */
export const signedL = (ctx: Ctx, move: LMove): Signed.Signed => {
  if (!isLinkMove(move)) {
    return signedAny(ctx, move);
  }

  const body = linkedText(
    move.bent === "other project" ? ctx.other : ctx.project,
    move.site,
    move.id,
  );
  const signer = ctx.world(move.signer);

  if (move.bent === "other bytes") {
    return new Signed.Signed({
      key: signer.key,
      body,
      signature: signText(`${body} `, signer).signature,
    });
  }

  return signText(body, signer);
};

// ---- the model

/** A link of the model: the account, the human's number and the number of the key that signed its `linked`. */
interface LinkRow {
  readonly site: string;
  readonly id: number;
  readonly human: number;
  readonly by: number;
}

/** What a link law folds: the invite model, and every link in the order it came. */
interface LState {
  readonly model: Model;
  readonly links: ReadonlyArray<LinkRow>;
}

const isInRow = (model: Model, n: number): boolean =>
  model.rows.some((row) => row.n === n && row.out === undefined);

/** Whether a link of the model is here: while the key that signed it is in. */
const hereIn = (state: LState, row: LinkRow): boolean => isInRow(state.model, row.by);

/** The links of the model that are here, in the order they came. */
const hereLinks = (state: LState): ReadonlyArray<LinkRow> =>
  state.links.filter((row) => hereIn(state, row));

type Verdict =
  | { readonly _: "ok"; readonly state: LState }
  | { readonly _: "refused"; readonly reason: Reason };

const refused = (reason: Reason): Verdict => ({ _: "refused", reason });

export const verdictOf = (verdict: Verdict): string => (verdict._ === "ok" ? "ok" : verdict.reason);

/** The checks every change signed by a key of the project meets, in the plan's order, then the kind: the signer's human, or the reason it is refused. */
const gate = (model: Model, move: LinkMove): number | Reason => {
  const signer = model.rows.find((row) => row.n === move.signer);

  if (signer === undefined) {
    return "UnknownKey";
  }

  if (signer.out !== undefined) {
    return "KeyOut";
  }

  if (move.bent === "other bytes") {
    return "BadSignature";
  }

  if (move.bent === "other project") {
    return "OtherProject";
  }

  return signer.kind === "human" ? signer.human : "NotHuman";
};

/** A `linked`: the gates, then the account is in no link here (`AccountKnown`), then the signer's human has no link here on its site (`SiteLinked`). */
const judgeLink = (state: LState, move: LinkMove): Verdict => {
  const human = gate(state.model, move);

  if (typeof human === "string") {
    return refused(human);
  }

  const here = hereLinks(state);

  if (here.some((row) => row.site === move.site && row.id === move.id)) {
    return refused("AccountKnown");
  }

  if (here.some((row) => row.human === human && row.site === move.site)) {
    return refused("SiteLinked");
  }

  return {
    _: "ok",
    state: {
      ...state,
      links: [...state.links, { site: move.site, id: move.id, human, by: move.signer }],
    },
  };
};

/** What a project must answer to any move at a time, and the state after it. The invite model judges every move of its own; no such move touches a link. */
export const judgeL = (state: LState, move: LMove, at: number): Verdict => {
  if (isLinkMove(move)) {
    return judgeLink(state, move);
  }

  const verdict = judgeAny(state.model, move, at);

  return verdict._ === "ok" ? { _: "ok", state: { ...state, model: verdict.model } } : verdict;
};

// ---- what a project must hold and answer for a state

/** Every link a project must hold for a state, in the order they came. */
export const linksExpected = (ctx: Ctx, state: LState): ReadonlyArray<Link> =>
  state.links.map((row) => ({
    account: accountOf(row.site, row.id),
    human: humanId(ctx, row.human),
    linkedBy: ctx.world(row.by).key,
  }));

/** The links a project holds, as plain data with every field: what a law compares with `linksExpected`. */
export const linksWhole = (project: Project): ReadonlyArray<Link> =>
  project.links.map((each) => ({ ...each, account: { ...each.account } }));

/** The human behind an account: the human of the link here that names it, or none. */
export const behindExpected = (
  ctx: Ctx,
  state: LState,
  site: string,
  id: number,
): Option.Option<HumanId> => {
  const found = hereLinks(state).find((row) => row.site === site && row.id === id);

  return found === undefined ? Option.none() : Option.some(humanId(ctx, found.human));
};

/** The accounts a human linked that are here, in the order they came. */
export const accountsExpected = (state: LState, human: number): ReadonlyArray<OutsideAccount> =>
  hereLinks(state)
    .filter((row) => row.human === human)
    .map((row) => accountOf(row.site, row.id));

/** The accounts a project answers for a human, as plain data. */
export const accountsHeld = (project: Project, human: HumanId): ReadonlyArray<OutsideAccount> =>
  project.accounts(human).map((account) => ({ ...account }));

// ---- folding

/** A link fixture: the project, the state it must match, the time its moves are kept at, and every value kept on the way. */
export interface LFixture {
  readonly ctx: Ctx;
  readonly project: Project;
  readonly state: LState;
  readonly at: number;
  readonly signed: ReadonlyArray<Signed.Signed>;
}

/** Folds moves into a fixture, and fails the law at once if the project or the model does not take one. */
export const foldL = (from: LFixture, moves: ReadonlyArray<LMove>): LFixture =>
  moves.reduce((fixture, move): LFixture => {
    const verdict = judgeL(fixture.state, move, fixture.at);
    const signed = signedL(fixture.ctx, move);
    const applied = fixture.project.apply(kept(signed, fixture.at));

    if (verdict._ !== "ok" || Result.isFailure(applied)) {
      throw new Error(
        `a fixture move was not taken: ${JSON.stringify(move)} gave ${answer(applied)} and the model ${verdictOf(verdict)}`,
      );
    }

    return {
      ...fixture,
      project: applied.success,
      state: verdict.state,
      signed: [...fixture.signed, signed],
    };
  }, from);

/** The answer a project gives to any move at a time. */
const tryOn = (project: Project, ctx: Ctx, move: LMove, at: number): string =>
  answer(project.apply(kept(signedL(ctx, move), at)));

/** The answer a fixture's project gives to a move at the fixture's time. */
export const tryL = (fixture: LFixture, move: LMove): string =>
  tryOn(fixture.project, fixture.ctx, move, fixture.at);

/** The link fixture of the invite fixture at a time: h1 with D and L in and P out, h2 with L2, keyed agent A of h1, and no link. */
export const linkFixture = (scene: Scene, t0: number): LFixture => {
  const fx = inviteFixture(scene, t0);

  return {
    ctx: fx.ctx,
    project: fx.project,
    state: { model: fx.model, links: [] },
    at: t0 + 10_000,
    signed: fx.signed,
  };
};

/** The humans of the invite fixture that hold keys: h1 and h2. */
export const HUMANS = [H.h1, H.h2] as const;

// ---- the link scene: the invite fixture with two links here

/** The link scene: the invite fixture, then D links github `X` for h1 and L2 links the long site `Y` for h2. */
interface LinkScene extends LFixture {
  readonly drawn: Drawn;
  /** The two ids the scene's links use: never one id. */
  readonly X: number;
  readonly Y: number;
}

export const linkScene = (scene: Scene, draw: LinkDraw): LinkScene => {
  const drawn = drawnOf(draw);
  const [X, Y] = drawn.ids;
  const built = foldL(linkFixture(scene, draw.t0), [
    link(N.D, SITES.github, X),
    link(V.L2, drawn.long, Y),
  ]);

  return { ...built, drawn, X, Y };
};

// ---- the classes of the plan, on the link scene

/** One value of a class: its class and note, the move, and the answer it must get. */
export interface LProbe {
  readonly cls: string;
  readonly note: string;
  readonly move: LMove;
  readonly reason: string;
}

const probe = (cls: string, note: string, move: LMove, reason: string): LProbe => ({
  cls,
  note,
  move,
  reason,
});

/** (l1): links that land on the link scene, each tried on the scene alone, with the number of the signer's human. */
export const validLinks = (
  s: LinkScene,
): ReadonlyArray<{ readonly note: string; readonly move: LinkMove; readonly human: number }> => [
  // Y is h2's id on the long site: an answer that matched the id alone would give h2.
  {
    note: "by D, slack-a Y, the id of h2's link on another site",
    move: link(N.D, SITES.slack, s.Y),
    human: H.h1,
  },
  { note: "by L, the long site X", move: link(N.L, s.drawn.long, s.X), human: H.h1 },
  { note: "by L2, of h2, github Y", move: link(V.L2, SITES.github, s.Y), human: H.h2 },
];

/** (l2) and (l3) on the link scene: links that meet a link here, by account or by site, and the answer each must get. */
export const linkProbes = (s: LinkScene): ReadonlyArray<LProbe> => {
  const Z = s.drawn.ids[2];
  const long = s.drawn.long;

  return [
    probe(
      "(l2)",
      "github X again, by D, the key that linked it (its site too)",
      link(N.D, SITES.github, s.X),
      "AccountKnown",
    ),
    probe(
      "(l2)",
      "github X, by L, another key of h1 (its site too)",
      link(N.L, SITES.github, s.X),
      "AccountKnown",
    ),
    probe(
      "(l2)",
      "github X, by L2, a key of the other human",
      link(V.L2, SITES.github, s.X),
      "AccountKnown",
    ),
    probe(
      "(l2)",
      "h2's long Y, by L2, which linked it (its site too)",
      link(V.L2, long, s.Y),
      "AccountKnown",
    ),
    probe("(l2)", "h2's long Y, by D, of the other human", link(N.D, long, s.Y), "AccountKnown"),
    probe(
      "(l3)",
      "github Z, by D, the key that linked github",
      link(N.D, SITES.github, Z),
      "SiteLinked",
    ),
    probe("(l3)", "github Z, by L, another key of h1", link(N.L, SITES.github, Z), "SiteLinked"),
    probe("(l3)", "long Z, by L2, h2's own site", link(V.L2, long, Z), "SiteLinked"),
    probe(
      "(l3)",
      "slack-a X, by D, another site of the same human",
      link(N.D, SITES.slack, s.X),
      "ok",
    ),
    probe(
      "(l3)",
      "github Z, by L2, the same site of the other human",
      link(V.L2, SITES.github, Z),
      "ok",
    ),
    probe("(l3)", "long Z, by D, h2's site, by h1", link(N.D, long, Z), "ok"),
  ];
};

/** (g): the gates every signed change meets, for a `linked` of an account no link names, each with its reason. */
export const gateProbes = (s: LinkScene): ReadonlyArray<LProbe> => {
  const Z = s.drawn.ids[2];
  const move = (signer: number, bent?: LinkBent) => link(signer, SITES.slack, Z, bent);
  const kinds: ReadonlyArray<readonly [string, number]> = [
    ["window", N.W],
    ["agent, a keyed agent's", N.A],
    ["computer", N.H],
    ["command", N.C],
    ["recovery", N.S],
  ];

  return [
    ...kinds.map(([kind, n]) =>
      probe("(g)", `signed by a key of kind ${kind}`, move(n), "NotHuman"),
    ),
    probe("(g)", "signed by P, out", move(N.P), "KeyOut"),
    probe("(g)", "signed by Z, never had", move(N.Z), "UnknownKey"),
    probe("(g)", "for the other project", move(N.D, "other project"), "OtherProject"),
    probe("(g)", "signed over other bytes", move(N.D, "other bytes"), "BadSignature"),
  ];
};

/** (b): bodies that are no one text of a `linked`, each to be signed validly by D. */
export const badBodies = (
  project: string,
  site: string,
  id: number,
): ReadonlyArray<{ readonly note: string; readonly body: string }> => {
  const line = (fields: unknown) => `${JSON.stringify(fields)}\n`;
  const account = (fields: unknown) => line({ _tag: "linked", project, account: fields });

  return [
    { note: "a login beside the id", body: account({ site, id, login: "octocat" }) },
    { note: "a login in place of the id", body: account({ site, login: "octocat" }) },
    { note: "the id as text", body: account({ site, id: String(id) }) },
    { note: "the id 0", body: account({ site, id: 0 }) },
    { note: "the id -1", body: account({ site, id: -1 }) },
    { note: "the id 1.5", body: account({ site, id: 1.5 }) },
    { note: "the id 2^53", body: account({ site, id: 2 ** 53 }) },
    {
      note: "the id written 1e3",
      body: `{"_tag":"linked","project":${JSON.stringify(project)},"account":{"site":${JSON.stringify(site)},"id":1e3}}\n`,
    },
    { note: "a site with a capital", body: account({ site: `G${site.slice(1)}`, id }) },
    { note: "a site of 33 characters", body: account({ site: `a${"b".repeat(32)}`, id }) },
    { note: "a site that starts with a digit", body: account({ site: `1${site}`, id }) },
    {
      note: "an extra human",
      body: line({ _tag: "linked", project, account: { site, id }, human: "h1" }),
    },
    {
      note: "an extra agent",
      body: line({ _tag: "linked", project, account: { site, id }, agent: "a1" }),
    },
    {
      note: "an extra token",
      body: line({ _tag: "linked", project, account: { site, id }, token: "gho_x" }),
    },
    { note: "a token in the account", body: account({ site, id, token: "gho_x" }) },
    {
      note: "the account before the project",
      body: line({ _tag: "linked", account: { site, id }, project }),
    },
    { note: "the id before the site", body: account({ id, site }) },
    {
      note: "spaces",
      body: `${JSON.stringify({ _tag: "linked", project, account: { site, id } }, null, 1)}\n`,
    },
    {
      note: "no line feed",
      body: JSON.stringify({ _tag: "linked", project, account: { site, id } }),
    },
    { note: "no account", body: line({ _tag: "linked", project }) },
  ];
};

// ---- the ways out that are not a revoke: a start-over and a recovery

/** (l4): h2 starts over on the link scene, by h1's device: its link has gone. Answers the project and h2's new key of kind human. */
export const startedOver = (s: LinkScene): { readonly project: Project; readonly key: number } => {
  const { before, S, at } = startOverScene({
    ctx: s.ctx,
    project: s.project,
    model: s.state.model,
    signed: s.signed,
    t0: s.at - 10_000,
  });
  const granted = before.project.apply(
    kept(signedAny(s.ctx, inviteGrant(N.D, S.key, S.invite)), at),
  );

  if (Result.isFailure(granted)) {
    throw new Error(`the start-over was refused: ${granted.failure.reason}`);
  }

  return { project: granted.success, key: S.key };
};

/** (l4): on the recovery scene, h1's device D links github `X` and h2's device L2 slack-a `Y`, then h1 recovers with its sheet. */
export const recovered = (
  scene: Scene,
  at: number,
  X: number,
  Y: number,
): {
  readonly ctx: Ctx;
  readonly linked: Project;
  readonly project: Project;
  readonly device: number;
} => {
  const r = recoveryScene(scene, at);
  const step = (project: Project, signed: Signed.Signed): Project => {
    const applied = project.apply(kept(signed, at));

    if (Result.isFailure(applied)) {
      throw new Error(`a recovery scene move was refused: ${applied.failure.reason}`);
    }

    return applied.success;
  };
  const linked = step(
    step(r.project, signedL(r.ctx, link(R.D, SITES.github, X))),
    signedL(r.ctx, link(R.L2, SITES.slack, Y)),
  );
  const device = R.FRESH;
  const back = step(linked, signedR(r.ctx, added(R.S, device, device + 1, linked.revision)));

  return { ctx: r.ctx, linked, project: back, device };
};

// ---- the walker: it reads the state it folds, and picks the next move from what is possible there

/** One step of a walk: the move and its verdict. */
interface LStep {
  readonly move: LMove;
  readonly verdict: Verdict;
  /** Whether the move lands and takes a link that was here out. */
  readonly takesOut: boolean;
  /** Whether the move is a `linked` that lands on an account a link that has gone named. */
  readonly relinks: boolean;
}

/** The first number a walk draws fresh keys from, past every number the invite fixture uses. */
const WALK_FRESH = V.FRESH + 300;

/** The accounts a walk draws from: two of the three sites and two of the three ids, so links meet often. */
const walkAccounts = (drawn: Drawn): ReadonlyArray<readonly [string, number]> =>
  [SITES.github, drawn.long].flatMap((site) =>
    [drawn.ids[0], drawn.ids[1]].map((id) => [site, id] as const),
  );

/** The keys of kind human that are in, with their human. */
const humanKeys = (state: LState) =>
  state.model.rows.filter((row) => row.out === undefined && row.kind === "human");

/** A start-over of a human that holds a link here, as its three moves: an invite of the same human, its accept with a sheet, and the grant. */
const startOverMoves = (
  state: LState,
  fresh: number,
  next: (limit: number) => number,
): ReadonlyArray<LMove> => {
  const target = nth(hereLinks(state), next);
  const signer = nth(humanKeys(state), next)?.n;

  if (target === undefined || signer === undefined) {
    return [];
  }

  return [
    invite(signer, fresh, target.human, SAME),
    accept(fresh + 1, fresh, "human", fresh + 2),
    inviteGrant(signer, fresh + 1, fresh),
  ];
};

/**
 * The moves of one action at a state: on the turns of a cycle of ten, a `linked` that lands, one of an account here (`AccountKnown`), one on a site the
 * human linked (`SiteLinked`), a revoke of the key behind the newest link here, a relink of an account whose link has gone, and a start-over; on the other
 * turns a move drawn from `linked` (drawn signer, site and id), revoke and a grant of kind human. Each falls back to a drawn move when nothing fits.
 */
const nextMoves = (
  drawn: Drawn,
  state: LState,
  turn: number,
  fresh: number,
  next: (limit: number) => number,
): ReadonlyArray<LMove> => {
  const accounts = walkAccounts(drawn);
  const humans = humanKeys(state);
  const here = hereLinks(state);
  const free = (site: string, id: number) =>
    !here.some((row) => row.site === site && row.id === id);
  const siteFree = (human: number, site: string) =>
    !here.some((row) => row.human === human && row.site === site);
  const fitting = (rows: ReadonlyArray<readonly [string, number]>, signer: number | undefined) => {
    const human = humans.find((row) => row.n === signer)?.human;

    return human === undefined
      ? []
      : rows.filter(([site, id]) => free(site, id) && siteFree(human, site));
  };
  const signer = nth(humans, next)?.n;

  switch (turn % 10) {
    case 1: {
      const pick = nth(fitting(accounts, signer), next);

      if (pick !== undefined && signer !== undefined) {
        return [link(signer, pick[0], pick[1])];
      }
      break;
    }
    case 3: {
      const taken = nth(here, next);

      if (taken !== undefined && signer !== undefined) {
        return [link(signer, taken.site, taken.id)];
      }
      break;
    }
    case 5: {
      const own = nth(here, next);
      const ownSigner =
        own === undefined
          ? undefined
          : nth(
              humans.filter((row) => row.human === own.human),
              next,
            )?.n;
      const other =
        own === undefined
          ? undefined
          : accounts.find(([site, id]) => site === own.site && free(site, id));

      if (own !== undefined && ownSigner !== undefined && other !== undefined) {
        return [link(ownSigner, other[0], other[1])];
      }
      break;
    }
    case 7: {
      const newest = here.at(-1);
      const by = nth(
        humans.filter((row) => row.n !== newest?.by),
        next,
      )?.n;

      if (newest !== undefined && by !== undefined) {
        return [{ _: "revoke", signer: by, target: newest.by }];
      }
      break;
    }
    case 8: {
      const gone = state.links
        .filter((row) => !hereIn(state, row))
        .map((row) => [row.site, row.id] as const);
      const pick = nth(fitting(gone, signer), next);

      if (pick !== undefined && signer !== undefined) {
        return [link(signer, pick[0], pick[1])];
      }
      break;
    }
    case 9: {
      const moves = startOverMoves(state, fresh, next);

      if (moves.length > 0) {
        return moves;
      }
      break;
    }
  }

  const drawnSigner = next(8) === 0 ? (nth(state.model.rows, next)?.n ?? N.D) : (signer ?? N.D);
  const roll = next(10);

  if (roll < 5) {
    const [site, id] = nth(accounts, next) ?? [SITES.github, 1];

    return [link(drawnSigner, site, id)];
  }

  if (roll < 7) {
    return [{ _: "grant", signer: drawnSigner, target: fresh, kind: "human" }];
  }

  const behind = nth(here, next)?.by;
  const targets = state.model.rows.filter(
    (row) => row.out === undefined && row.n !== drawnSigner && row.kind !== "recovery",
  );
  const target =
    behind !== undefined && behind !== drawnSigner && next(3) !== 0
      ? behind
      : nth(targets, next)?.n;

  return [{ _: "revoke", signer: drawnSigner, target: target ?? drawnSigner }];
};

/** A walk of at least `length` moves on the link fixture of a scene: the fixture, and each step with the answer it must get. */
export const walkFor = (
  scene: Scene,
  draw: LinkDraw,
  length: number,
): { readonly l: LFixture; readonly drawn: Drawn; readonly steps: ReadonlyArray<LStep> } => {
  const l = linkFixture(scene, draw.t0);
  const drawn = drawnOf(draw);
  const next = numbers(scene.picks);
  const steps: Array<LStep> = [];
  let state = l.state;

  for (let turn = 0; steps.length < length; turn++) {
    for (const move of nextMoves(drawn, state, turn, WALK_FRESH + turn * 4, next)) {
      const verdict = judgeL(state, move, l.at);
      const after = verdict._ === "ok" ? verdict.state : state;
      const takesOut = hereLinks(state).some((row) => !hereIn(after, row));
      const relinks =
        verdict._ === "ok" &&
        move._ === "link" &&
        state.links.some(
          (row) => row.site === move.site && row.id === move.id && !hereIn(state, row),
        );

      steps.push({ move, verdict, takesOut, relinks });
      state = after;
    }
  }

  return { l, drawn, steps };
};

/** The accounts a walk can meet, as the project takes them. */
export const walkAccountsOf = (drawn: Drawn): ReadonlyArray<OutsideAccount> =>
  walkAccounts(drawn).map(([site, id]) => accountOf(site, id));
