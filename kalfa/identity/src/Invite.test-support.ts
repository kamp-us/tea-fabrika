// What the invite laws of `@kalfa/identity` share: the invite moves and the exact text each signs, the model of what a project must answer to each, written
// from the plan's check order and not from the product, what a project must hold for a model, the fixture the class laws probe, and the classes of the plan
// on it. The walker is `InviteWalk.test-support.ts`. The accept text is written here by hand, so no law leans on the product's own.
import { Arbitrary, Option, Result } from "effect";

import * as Change from "./Change.ts";
import type { Reason } from "./Errors.ts";
import {
  agentFor,
  answer,
  type BringsRow,
  type Ctx,
  finalFixture,
  type Fixture,
  type GrantKind,
  humanId,
  type InviteRow,
  judge,
  kept,
  type Model,
  type Move,
  N,
  type Row,
  type Scene,
  signedMove,
  signText,
  usedIn,
} from "./History.test-support.ts";
import { type Human, type Invite, InviteState, Join, type OwnKind } from "./Key.ts";
import { between, type Pair, utf8 } from "./Keys.test-support.ts";
import type { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";

/** One day in milliseconds: how long an invite may be accepted after it was kept. */
export const DAY = 86_400_000;

export const OWN_KINDS: ReadonlyArray<OwnKind> = ["human", "window", "computer", "command"];

/** A key no history ever uses as a key of the project: the stranger every bent accept names or signs with. */
export const OTHER = 7777;

// ---- the texts

/** The accept text, written by hand from the plan: the fixed first line, the project, the invite and the accepting key, each ending in a line feed. */
const acceptText = (project: string, invite: string, key: string): string =>
  `kalfa-identity-accept\n${project}\n${invite}\n${key}\n`;

/** The sign-in text, written by hand from 2112's plan, for a law that offers it as an accept text. */
export const signInTextOf = (project: string, challenge: string): string =>
  `kalfa-identity-sign-in\n${project}\n${challenge}\n`;

/** A challenge-shaped text: 43 characters of base64url. */
const CHALLENGE = "A".repeat(43);

// ---- the moves

/** How an accept is bent: each passes every check before the one it is made to fail. */
export type Bent =
  | "envelope names another key"
  | "envelope signed over another text"
  | "another project"
  | "invite signature by another key"
  | "invite signature over another key"
  | "invite signature over another project"
  | "invite signature over the bare key id"
  | "invite signature over a sign-in text";

export const BENTS: ReadonlyArray<Bent> = [
  "envelope names another key",
  "envelope signed over another text",
  "another project",
  "invite signature by another key",
  "invite signature over another key",
  "invite signature over another project",
  "invite signature over the bare key id",
  "invite signature over a sign-in text",
];

/** One invite move: an invite, an accept, or a grant that names an invite. Each is one signed value. */
type InviteMove =
  | {
      readonly _: "invite";
      readonly signer: number;
      readonly invite: number;
      readonly human: number;
      readonly brings: BringsRow;
    }
  | {
      readonly _: "accept";
      readonly device: number;
      readonly invite: number;
      readonly kind: OwnKind;
      readonly sheet: number | undefined;
      readonly bent?: Bent;
    }
  | {
      readonly _: "inviteGrant";
      readonly signer: number;
      readonly target: number;
      readonly kind: GrantKind;
      readonly invite: number;
    };

/** Any move: one of `historyFor`'s, or an invite move. */
export type AnyMove = Move | InviteMove;

const isInviteMove = (move: AnyMove): move is InviteMove =>
  move._ === "invite" || move._ === "accept" || move._ === "inviteGrant";

export const invite = (
  signer: number,
  inviteKey: number,
  human: number,
  brings: BringsRow,
): InviteMove => ({
  _: "invite",
  signer,
  invite: inviteKey,
  human,
  brings,
});

export const accept = (
  device: number,
  inviteKey: number,
  kind: OwnKind,
  sheet: number | undefined,
  bent?: Bent,
): InviteMove =>
  bent === undefined
    ? { _: "accept", device, invite: inviteKey, kind, sheet }
    : { _: "accept", device, invite: inviteKey, kind, sheet, bent };

export const inviteGrant = (
  signer: number,
  target: number,
  inviteKey: number,
  kind: GrantKind = "human",
): InviteMove => ({
  _: "inviteGrant",
  signer,
  target,
  kind,
  invite: inviteKey,
});

export const NEW: BringsRow = { _: "newHuman" };

export const SAME: BringsRow = { _: "sameHuman" };

export const own = (kind: OwnKind): BringsRow => ({ _: "ownKey", kind });

/** The `accepted` change of an accept move, as the device signs it, with the invite signature its bend asks for. */
const acceptedChange = (ctx: Ctx, move: Extract<InviteMove, { _: "accept" }>): Change.Change => {
  const key = (n: number) => ctx.world(n).key;
  const project = move.bent === "another project" ? ctx.other : ctx.project;
  const inviteKey = key(move.invite);
  const device = key(move.device);
  const frame = (() => {
    switch (move.bent) {
      case "invite signature over another key":
        return acceptText(project, inviteKey, key(OTHER));
      case "invite signature over another project":
        return acceptText(project === ctx.project ? ctx.other : ctx.project, inviteKey, device);
      case "invite signature over the bare key id":
        return device;
      case "invite signature over a sign-in text":
        return signInTextOf(project, CHALLENGE);
      default:
        return acceptText(project, inviteKey, device);
    }
  })();
  const inviteSigner =
    move.bent === "invite signature by another key" ? ctx.world(OTHER) : ctx.world(move.invite);

  return Change.Accepted.make({
    project,
    invite: inviteKey,
    key: device,
    kind: move.kind,
    ...(move.sheet === undefined ? {} : { sheet: key(move.sheet) }),
    inviteSignature: inviteSigner.signBytes(utf8(frame)),
  });
};

/** The signed value of any move. */
export const signedAny = (ctx: Ctx, move: AnyMove): Signed.Signed => {
  if (!isInviteMove(move)) {
    return signedMove(ctx, move);
  }

  const pair = (n: number): Pair => ctx.world(n);

  switch (move._) {
    case "invite": {
      const change: Change.Change = Change.Invited.make({
        project: ctx.project,
        invite: pair(move.invite).key,
        human: humanId(ctx, move.human),
        brings:
          move.brings._ === "ownKey"
            ? { _tag: "ownKey", kind: move.brings.kind }
            : move.brings._ === "newHuman"
              ? { _tag: "newHuman" }
              : { _tag: "sameHuman" },
      });

      return signText(Change.text(change), pair(move.signer));
    }
    case "accept": {
      const body = Change.text(acceptedChange(ctx, move));

      switch (move.bent) {
        // The other key signs the change that names the device: only the check that the envelope names the accepting key refuses it.
        case "envelope names another key":
          return signText(body, pair(OTHER));
        case "envelope signed over another text":
          return new Signed.Signed({
            key: pair(move.device).key,
            body,
            signature: pair(move.device).signBytes(utf8(`${body} `)),
          });
        default:
          return signText(body, pair(move.device));
      }
    }
    case "inviteGrant": {
      const fields = {
        project: ctx.project,
        key: pair(move.target).key,
        invite: pair(move.invite).key,
      };
      const change =
        move.kind === "agent"
          ? Change.Granted.make({ ...fields, kind: "agent", agent: agentFor(move.target) })
          : Change.Granted.make({ ...fields, kind: move.kind });

      return signText(Change.text(change), pair(move.signer));
    }
  }
};

// ---- the model

type Verdict =
  | { readonly _: "ok"; readonly model: Model }
  | { readonly _: "refused"; readonly reason: Reason };

const refused = (reason: Reason): Verdict => ({ _: "refused", reason });

const withInvite = (model: Model, n: number, state: InviteRow["state"]): Model => ({
  ...model,
  invites: model.invites.map((each) => (each.n === n ? { ...each, state } : each)),
});

/** What a project must answer to an accept move at a time, and the model it is then: the plan's accept path, in its order. */
const judgeAccept = (
  model: Model,
  move: Extract<InviteMove, { _: "accept" }>,
  at: number,
): Verdict => {
  const envelope = move.bent === "envelope names another key" ? OTHER : move.device;
  const signer = model.rows.find((row) => row.n === envelope);

  // Signed by a key of the project: the plain path, then a known key never accepts.
  if (signer !== undefined) {
    if (signer.out !== undefined) {
      return refused("KeyOut");
    }

    if (move.bent === "envelope signed over another text") {
      return refused("BadSignature");
    }

    return move.bent === "another project" ? refused("OtherProject") : refused("KeyKnown");
  }

  switch (move.bent) {
    case undefined:
      break;
    case "another project":
      return refused("OtherProject");
    default:
      return refused("BadSignature");
  }

  const found = model.invites.find((each) => each.n === move.invite);

  if (found === undefined) {
    return refused("UnknownInvite");
  }

  if (at > found.invitedAt + DAY) {
    return refused("InviteExpired");
  }

  if (found.state._ !== "open") {
    return refused("InviteTaken");
  }

  if (found.brings._ === "ownKey") {
    if (move.kind !== found.brings.kind) {
      return refused("WrongKind");
    }

    if (move.sheet !== undefined) {
      return refused("SheetCarried");
    }
  } else {
    if (move.kind !== "human") {
      return refused("WrongKind");
    }

    if (move.sheet === undefined) {
      return refused("NoSheet");
    }
  }

  if (
    usedIn(model, move.device) ||
    (move.sheet !== undefined && (move.sheet === move.device || usedIn(model, move.sheet)))
  ) {
    return refused("KeyKnown");
  }

  return {
    _: "ok",
    model: withInvite(model, move.invite, {
      _: "accepted",
      key: move.device,
      kind: move.kind,
      sheet: move.sheet,
    }),
  };
};

/** The signer of a move signed by a key of kind human that is in, or the reason it is refused before the change is read. */
const humanSigner = (model: Model, n: number): Row | Reason => {
  const signer = model.rows.find((row) => row.n === n);

  if (signer === undefined) {
    return "UnknownKey";
  }

  if (signer.out !== undefined) {
    return "KeyOut";
  }

  return signer.kind === "human" ? signer : "NotHuman";
};

const judgeInvite = (
  model: Model,
  move: Extract<InviteMove, { _: "invite" }>,
  at: number,
): Verdict => {
  const signer = humanSigner(model, move.signer);

  if (typeof signer === "string") {
    return refused(signer);
  }

  if (usedIn(model, move.invite)) {
    return refused("KeyKnown");
  }

  const known = model.humans.some((human) => human.h === move.human);

  if (move.brings._ === "newHuman" && known) {
    return refused("HumanKnown");
  }

  if (move.brings._ === "sameHuman" && !known) {
    return refused("UnknownHuman");
  }

  if (move.brings._ === "ownKey" && move.human !== signer.human) {
    return refused("OtherHuman");
  }

  const row: InviteRow = {
    n: move.invite,
    human: move.human,
    brings: move.brings,
    invitedBy: signer.n,
    invitedAt: at,
    state: { _: "open" },
  };

  return { _: "ok", model: { ...model, invites: [...model.invites, row] } };
};

const judgeInviteGrant = (
  model: Model,
  move: Extract<InviteMove, { _: "inviteGrant" }>,
): Verdict => {
  const signer = humanSigner(model, move.signer);

  if (typeof signer === "string") {
    return refused(signer);
  }

  const found = model.invites.find((each) => each.n === move.invite);

  if (found === undefined) {
    return refused("UnknownInvite");
  }

  const state = found.state;

  if (state._ === "open" || state.key !== move.target) {
    return refused("NotAccepted");
  }

  if (model.rows.some((row) => row.n === move.target)) {
    return refused("KeyKnown");
  }

  if (move.kind !== state.kind) {
    return refused("WrongKind");
  }

  if (found.brings._ === "newHuman" && model.humans.some((human) => human.h === found.human)) {
    return refused("HumanKnown");
  }

  if (found.brings._ === "ownKey" && signer.human !== found.human) {
    return refused("OtherHuman");
  }

  const granted = withInvite(model, found.n, {
    _: "granted",
    key: state.key,
    kind: state.kind,
    sheet: state.sheet,
    grantedBy: signer.n,
  });
  const key: Row = {
    n: state.key,
    kind: state.kind,
    human: found.human,
    grantedBy: signer.n,
    out: undefined,
  };

  if (found.brings._ === "ownKey") {
    return { _: "ok", model: { ...granted, rows: [...granted.rows, key] } };
  }

  const sheets: ReadonlyArray<Row> =
    state.sheet === undefined
      ? []
      : [
          {
            n: state.sheet,
            kind: "recovery",
            human: found.human,
            grantedBy: signer.n,
            out: undefined,
          },
        ];
  const join = {
    _: "invited",
    invite: found.n,
    invitedBy: found.invitedBy,
    grantedBy: signer.n,
  } as const;

  if (found.brings._ === "newHuman") {
    return {
      _: "ok",
      model: {
        ...granted,
        rows: [...granted.rows, key, ...sheets],
        humans: [...granted.humans, { h: found.human, joins: [join] }],
      },
    };
  }

  const out = { startedOverBy: signer.n, invite: found.n };

  return {
    _: "ok",
    model: {
      ...granted,
      rows: [
        ...granted.rows.map((row) =>
          row.human === found.human && row.out === undefined ? { ...row, out } : row,
        ),
        key,
        ...sheets,
      ],
      humans: granted.humans.map((human) =>
        human.h === found.human ? { ...human, joins: [...human.joins, join] } : human,
      ),
    },
  };
};

/** What a project must answer to any move kept at a time, and the model it is then. */
export const judgeAny = (model: Model, move: AnyMove, at: number): Verdict => {
  if (!isInviteMove(move)) {
    return judge(model, move);
  }

  switch (move._) {
    case "invite":
      return judgeInvite(model, move, at);
    case "accept":
      return judgeAccept(model, move, at);
    case "inviteGrant":
      return judgeInviteGrant(model, move);
  }
};

// ---- what a project must hold for a model, and what it holds

/** The humans a project must hold for a model, in the order they came, each with its joins. */
export const humansFor = (ctx: Ctx, model: Model): ReadonlyArray<Human> =>
  model.humans.map((human) => {
    const joins = human.joins.map((join) =>
      join._ === "created"
        ? Join.cases.created.make({})
        : Join.cases.invited.make({
            invite: ctx.world(join.invite).key,
            invitedBy: ctx.world(join.invitedBy).key,
            grantedBy: ctx.world(join.grantedBy).key,
          }),
    );
    const [first, ...rest] = joins;

    return { id: humanId(ctx, human.h), joins: [first ?? Join.cases.created.make({}), ...rest] };
  });

/** The invites a project must hold for a model, in the order they came. */
export const invitesFor = (ctx: Ctx, model: Model): ReadonlyArray<Invite> =>
  model.invites.map((invite): Invite => {
    const key = (n: number) => ctx.world(n).key;
    const sheet = (n: number | undefined) =>
      n === undefined ? Option.none() : Option.some(key(n));
    const state = invite.state;

    return {
      id: key(invite.n),
      human: humanId(ctx, invite.human),
      brings:
        invite.brings._ === "ownKey"
          ? { _tag: "ownKey", kind: invite.brings.kind }
          : invite.brings._ === "newHuman"
            ? { _tag: "newHuman" }
            : { _tag: "sameHuman" },
      invitedBy: key(invite.invitedBy),
      invitedAt: invite.invitedAt,
      state:
        state._ === "open"
          ? InviteState.cases.open.make({})
          : state._ === "accepted"
            ? InviteState.cases.accepted.make({
                key: key(state.key),
                kind: state.kind,
                sheet: sheet(state.sheet),
              })
            : InviteState.cases.granted.make({
                key: key(state.key),
                kind: state.kind,
                sheet: sheet(state.sheet),
                grantedBy: key(state.grantedBy),
              }),
    };
  });

/** The humans a project holds, as plain data: what a law compares with `humansFor`. */
export const humansHeld = (project: Project): ReadonlyArray<Human> =>
  project.humans.map((human) => ({ id: human.id, joins: human.joins }));

/** The invites a project holds, as plain data: what a law compares with `invitesFor`. */
export const invitesHeld = (project: Project): ReadonlyArray<Invite> =>
  project.invites.map((invite) => ({
    id: invite.id,
    human: invite.human,
    brings: invite.brings,
    invitedBy: invite.invitedBy,
    invitedAt: invite.invitedAt,
    state: invite.state,
  }));

// ---- folding moves into a project and its model

/** One move and the time it is kept at. */
interface Timed {
  readonly move: AnyMove;
  readonly at: number;
}

/** Folds timed moves into a project and its model, and fails the law at once if either does not take one the model takes. */
export const foldAny = (from: Fixture, steps: ReadonlyArray<Timed>): Fixture =>
  steps.reduce((fixture, { move, at }): Fixture => {
    const verdict = judgeAny(fixture.model, move, at);
    const signed = signedAny(fixture.ctx, move);
    const applied = fixture.project.apply(kept(signed, at));

    if (verdict._ !== "ok" || Result.isFailure(applied)) {
      throw new Error(
        `a fixture move was not taken: ${JSON.stringify(move)} gave ${answer(applied)} and the model ${verdict._ === "ok" ? "ok" : verdict.reason}`,
      );
    }

    return {
      ...fixture,
      project: applied.success,
      model: verdict.model,
      signed: [...fixture.signed, signed],
    };
  }, from);

/** The answer a project gives to any move at a time, or `ok`. */
export const tryAny = (project: Project, ctx: Ctx, move: AnyMove, at: number): string =>
  answer(project.apply(kept(signedAny(ctx, move), at)));

// ---- the fixture: two humans, an open invite, an accepted invite and an own invite

/** The numbers of the invite fixture's keys and humans, beside `N`'s. */
export const V = {
  /** The invite that brought h2: made by D, accepted by L2 with S2, granted by L. */
  I: 10_000,
  L2: 10_001,
  S2: 10_002,
  /** A window key and a keyed agent of h2, each granted by L2. */
  W2: 10_003,
  A2: 10_004,
  /** An open invite for a new human, human 2, made by D. */
  J: 10_010,
  /** An invite for a new human, human 3, made by D and accepted by K1 with sheet KS: waiting for a grant. */
  K: 10_011,
  K1: 10_012,
  KS: 10_013,
  /** An open own invite of h2 for a key of kind command, made by L2. */
  O: 10_020,
  /** The first number a law may draw a fresh key from. */
  FRESH: 20_000,
} as const;

/** The humans by number: h1 created the project, h2 came by invite I, and 2 and 3 are only invited. */
export const H = { h1: 0, h2: 1, open: 2, waiting: 3 } as const;

/** The draw of an invite law: the scene, and the time its first invite is kept at. */
export const inviteTexture = Arbitrary.all({ t0: between(0, 1_000_000_000_000) });

/** The invite fixture at a drawn time: `finalFixture`'s h1, with keys in and out, then h2 by invite, then the open, the waiting and the own invite. */
export const inviteFixture = (scene: Scene, t0: number): Fixture & { readonly t0: number } => {
  const base = finalFixture(scene);
  const t = (offset: number) => t0 + offset;

  return {
    t0,
    ...foldAny(base, [
      { move: invite(N.D, V.I, H.h2, NEW), at: t(0) },
      { move: accept(V.L2, V.I, "human", V.S2), at: t(1000) },
      { move: inviteGrant(N.L, V.L2, V.I), at: t(2000) },
      { move: { _: "grant", signer: V.L2, target: V.W2, kind: "window" }, at: t(3000) },
      { move: { _: "grant", signer: V.L2, target: V.A2, kind: "agent" }, at: t(3000) },
      { move: invite(N.D, V.J, H.open, NEW), at: t(4000) },
      { move: invite(N.D, V.K, H.waiting, NEW), at: t(4000) },
      { move: accept(V.K1, V.K, "human", V.KS), at: t(5000) },
      { move: invite(V.L2, V.O, H.h2, own("command")), at: t(6000) },
    ]),
  };
};

/** The answer a verdict names. */
export const verdictAnswer = (verdict: Verdict): string =>
  verdict._ === "ok" ? "ok" : verdict.reason;

// ---- the classes of the plan, on the invite fixture: each value with the project it goes to, its time and the one answer it must get

/** One value of a class: its class and note, the fixture it goes to, the move, the time it is kept at, and the answer it must get. */
interface InviteProbe {
  readonly cls: string;
  readonly note: string;
  readonly base: Fixture;
  readonly move: AnyMove;
  readonly at: number;
  readonly reason: string;
}

/** A fresh key number of a law, past every number the fixture and its scenes use. */
const F = V.FRESH;

/** The open invite J's time, the waiting K's and the own O's, in the fixture. */
const timesOf = (t0: number) => ({ j: t0 + 4000, o: t0 + 6000 });

/** The fixture with an open invite for h2 as the same human: S, made by D. */
export const SAME_INVITE = F + 50;

/** An invite key the project never had. */
export const NEVER = F + 60;

/** (i1): one valid invite of each `brings`, and one own invite of kind human by h1. */
export const validInvites = (): ReadonlyArray<{
  readonly note: string;
  readonly move: InviteMove;
}> => [
  { note: "a new human", move: invite(N.D, F, 4, NEW) },
  { note: "the same human", move: invite(N.D, F, H.h2, SAME) },
  { note: "a key of h2's own, by h2's device", move: invite(V.L2, F, H.h2, own("command")) },
  { note: "a key of h1's own, by h1's device", move: invite(N.D, F, H.h1, own("human")) },
];

/** (i2): an invite that passes NotHuman and fails one later check. */
export const inviteProbes = (fx: Fixture & { readonly t0: number }): ReadonlyArray<InviteProbe> => {
  const at = fx.t0 + 10_000;
  const probe = (cls: string, note: string, move: AnyMove, reason: string): InviteProbe => ({
    cls,
    note,
    base: fx,
    move,
    at,
    reason,
  });

  return [
    probe("(i2)", "a new human already in", invite(N.D, F, H.h2, NEW), "HumanKnown"),
    probe("(i2)", "the same human not in", invite(N.D, F, 9, SAME), "UnknownHuman"),
    probe(
      "(i2)",
      "h2's own key, signed by h1's device",
      invite(N.D, F, H.h2, own("window")),
      "OtherHuman",
    ),
    probe(
      "(i2)",
      "an invite key that is a key of the project",
      invite(N.D, N.W, 4, NEW),
      "KeyKnown",
    ),
    probe("(i2)", "an invite key of an earlier invite", invite(N.D, V.J, 4, NEW), "KeyKnown"),
    probe(
      "(i2)",
      "an invite key that waits as an accepted key",
      invite(N.D, V.K1, 4, NEW),
      "KeyKnown",
    ),
    probe("(i2)", "an invite key that waits as a sheet", invite(N.D, V.KS, 4, NEW), "KeyKnown"),
  ];
};

/** The fixture with the open same-human invite S added, kept at J's time. */
export const withSameInvite = (
  fx: Fixture & { readonly t0: number },
): Fixture & { readonly t0: number } => ({
  ...foldAny(fx, [{ move: invite(N.D, SAME_INVITE, H.h2, SAME), at: timesOf(fx.t0).j }]),
  t0: fx.t0,
});

/**
 * (a1): one valid accept of each `brings`, with its time: the new human's at exactly one day after its invite. (t): two more kept behind their invite's time,
 * at 0 and a millisecond before it, since no rule asks that times rise.
 */
export const validAccepts = (
  fx: Fixture & { readonly t0: number },
): ReadonlyArray<{ readonly note: string; readonly move: InviteMove; readonly at: number }> => {
  const { j, o } = timesOf(fx.t0);

  return [
    {
      note: "a new human, exactly one day after the invite",
      move: accept(F, V.J, "human", F + 1),
      at: j + DAY,
    },
    { note: "the same human", move: accept(F, SAME_INVITE, "human", F + 1), at: j + 1 },
    { note: "a key of one's own", move: accept(F, V.O, "command", undefined), at: o },
    {
      note: "a new human, kept at 0, behind its invite's time",
      move: accept(F, V.J, "human", F + 1),
      at: 0,
    },
    {
      note: "the same human, kept a millisecond before its invite's time",
      move: accept(F, SAME_INVITE, "human", F + 1),
      at: j - 1,
    },
  ];
};

/** (a2) and (a3): an accept that passes every check before the one it fails, in the plan's order. The base holds the same-human invite S. */
export const acceptProbes = (fx: Fixture & { readonly t0: number }): ReadonlyArray<InviteProbe> => {
  const base = withSameInvite(fx);
  const { j, o } = timesOf(fx.t0);
  const now = j + 1000;
  const late = j + DAY + 1;
  const probe = (
    cls: string,
    note: string,
    move: AnyMove,
    reason: string,
    at = now,
  ): InviteProbe => ({
    cls,
    note,
    base,
    move,
    at,
    reason,
  });

  return [
    ...BENTS.map((bent) =>
      probe(
        "(a2)",
        bent,
        accept(F, V.J, "human", F + 1, bent),
        bent === "another project" ? "OtherProject" : "BadSignature",
      ),
    ),
    probe(
      "(a2)",
      "an invite the project never had",
      accept(F, NEVER, "human", F + 1),
      "UnknownInvite",
    ),
    probe(
      "(a2)",
      "one millisecond past the day",
      accept(F, V.J, "human", F + 1),
      "InviteExpired",
      late,
    ),
    probe("(a2)", "an invite another key accepted", accept(F, V.K, "human", F + 1), "InviteTaken"),
    probe(
      "(a2)",
      "the same key again with another sheet",
      accept(V.K1, V.K, "human", F + 1),
      "InviteTaken",
    ),
    probe("(a2)", "a new human with kind window", accept(F, V.J, "window", F + 1), "WrongKind"),
    probe(
      "(a2)",
      "the same human with kind window",
      accept(F, SAME_INVITE, "window", F + 1),
      "WrongKind",
    ),
    probe("(a2)", "a new human with no sheet", accept(F, V.J, "human", undefined), "NoSheet"),
    probe(
      "(a2)",
      "an own key of another kind",
      accept(F, V.O, "computer", undefined),
      "WrongKind",
      o,
    ),
    probe("(a2)", "an own key with a sheet", accept(F, V.O, "command", F + 1), "SheetCarried", o),
    probe("(a2)", "the key is another invite's key", accept(V.O, V.J, "human", F + 1), "KeyKnown"),
    probe("(a2)", "the sheet is a key of the project", accept(F, V.J, "human", N.W), "KeyKnown"),
    probe("(a2)", "the key is a waiting sheet", accept(V.KS, V.J, "human", F + 1), "KeyKnown"),
    probe("(a2)", "the sheet is the key", accept(F, V.J, "human", F), "KeyKnown"),
    // The signatures come before the invite's state: a forged accept of a taken or a late invite says only BadSignature.
    probe(
      "(a2)",
      "a forged accept of a taken invite",
      accept(F, V.K, "human", F + 1, "invite signature by another key"),
      "BadSignature",
    ),
    probe(
      "(a2)",
      "a forged accept of a late invite",
      accept(F, V.J, "human", F + 1, "invite signature by another key"),
      "BadSignature",
      late,
    ),
    probe(
      "(a2)",
      "a forged accept of an invite never had",
      accept(F, NEVER, "human", F + 1, "invite signature over another key"),
      "BadSignature",
    ),
    probe(
      "(a3)",
      "signed by a key of the project that is in",
      accept(N.W, V.J, "human", F + 1),
      "KeyKnown",
    ),
    probe(
      "(a3)",
      "signed by a key of the project that is out",
      accept(N.Q, V.J, "human", F + 1),
      "KeyOut",
    ),
  ];
};

/** (g2) and (g3): an invite grant that passes NotHuman and fails one later check, and a grant with no invite of a key that waits. */
export const grantProbes = (fx: Fixture & { readonly t0: number }): ReadonlyArray<InviteProbe> => {
  const now = fx.t0 + 10_000;
  const probe = (
    cls: string,
    note: string,
    base: Fixture,
    move: AnyMove,
    reason: string,
  ): InviteProbe => ({
    cls,
    note,
    base,
    move,
    at: now,
    reason,
  });
  // Two invites made h3 (human 3): K, accepted by K1, and one more, accepted; once K1 is granted the second is a new human made since.
  const twice = foldAny(fx, [
    { move: invite(N.D, F + 70, H.waiting, NEW), at: now },
    { move: accept(F + 71, F + 70, "human", F + 72), at: now },
    { move: inviteGrant(N.D, V.K1, V.K), at: now },
  ]);
  // h2's own invite O, accepted by a command key.
  const ownAccepted = foldAny(fx, [{ move: accept(F + 80, V.O, "command", undefined), at: now }]);

  return [
    probe(
      "(g2)",
      "an invite the project never had",
      fx,
      inviteGrant(N.D, F, NEVER),
      "UnknownInvite",
    ),
    probe("(g2)", "an open invite", fx, inviteGrant(N.D, F, V.J), "NotAccepted"),
    probe("(g2)", "a key that did not accept it", fx, inviteGrant(N.D, F, V.K), "NotAccepted"),
    probe("(g2)", "a second grant", fx, inviteGrant(N.D, V.L2, V.I), "KeyKnown"),
    probe(
      "(g2)",
      "a kind that is not the accepted kind",
      fx,
      inviteGrant(N.D, V.K1, V.K, "window"),
      "WrongKind",
    ),
    probe(
      "(g2)",
      "a new human made since by another invite",
      twice,
      inviteGrant(N.D, F + 71, F + 70),
      "HumanKnown",
    ),
    probe(
      "(g2)",
      "h2's own key granted by h1's device",
      ownAccepted,
      inviteGrant(N.D, F + 80, V.O, "command"),
      "OtherHuman",
    ),
    probe(
      "(g3)",
      "a direct grant of a waiting key",
      fx,
      { _: "grant", signer: N.D, target: V.K1, kind: "human" },
      "KeyKnown",
    ),
    probe(
      "(g3)",
      "a direct grant of a waiting sheet",
      fx,
      { _: "grant", signer: N.D, target: V.KS, kind: "window" },
      "KeyKnown",
    ),
    probe(
      "(g3)",
      "a direct grant of an invite key",
      fx,
      { _: "grant", signer: N.D, target: V.J, kind: "window" },
      "KeyKnown",
    ),
  ];
};

/** The answer a probe gets from its own project. */
export const probeAnswer = (probe: InviteProbe): string =>
  tryAny(probe.base.project, probe.base.ctx, probe.move, probe.at);

// ---- the start-over scene

/** (s): h2 holds, beside L2, S2, W2 and A2, a second device, a computer key and a command key, and a window key already out by a revoke. D invites h2 back. */
export const startOverScene = (fx: Fixture & { readonly t0: number }) => {
  const at = fx.t0 + 10_000;
  const S = {
    device: F + 10,
    computer: F + 11,
    command: F + 12,
    gone: F + 13,
    invite: F + 20,
    key: F + 21,
    sheet: F + 22,
  } as const;
  const before = foldAny(
    fx,
    [
      { _: "grant", signer: V.L2, target: S.device, kind: "human" } as const,
      { _: "grant", signer: V.L2, target: S.computer, kind: "computer" } as const,
      { _: "grant", signer: V.L2, target: S.command, kind: "command" } as const,
      { _: "grant", signer: V.L2, target: S.gone, kind: "window" } as const,
      { _: "revoke", signer: V.L2, target: S.gone } as const,
      invite(N.D, S.invite, H.h2, SAME),
      accept(S.key, S.invite, "human", S.sheet),
    ].map((move) => ({ move, at })),
  );

  return { before, S, at };
};

/** The invite's changes one scene can write: an invite of each kind, an accept with a sheet and one without, and a grant that names an invite. */
export const inviteChangesFor = (ctx: Ctx): ReadonlyArray<Change.Change> => {
  const key = (n: number) => ctx.world(n).key;
  const human = humanId(ctx, 1);
  const signature = ctx.world(V.J).signBytes(utf8(acceptText(ctx.project, key(V.J), key(V.FRESH))));

  return [
    Change.Invited.make({
      project: ctx.project,
      invite: key(V.J),
      human,
      brings: { _tag: "newHuman" },
    }),
    Change.Invited.make({
      project: ctx.project,
      invite: key(V.J),
      human,
      brings: { _tag: "sameHuman" },
    }),
    Change.Invited.make({
      project: ctx.project,
      invite: key(V.J),
      human,
      brings: { _tag: "ownKey", kind: "command" },
    }),
    Change.Accepted.make({
      project: ctx.project,
      invite: key(V.J),
      key: key(V.FRESH),
      kind: "human",
      sheet: key(V.FRESH + 1),
      inviteSignature: signature,
    }),
    Change.Accepted.make({
      project: ctx.project,
      invite: key(V.J),
      key: key(V.FRESH),
      kind: "command",
      inviteSignature: signature,
    }),
    Change.Granted.make({
      project: ctx.project,
      key: key(V.FRESH),
      kind: "human",
      invite: key(V.J),
    }),
  ];
};
