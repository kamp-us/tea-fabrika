// What the recovery laws of `@kalfa/identity` share: the `added` move and its exact text, a model of what a project must answer to it, written from the plan's
// check order and not from the product, the model's revision and when each human's keys last changed, the recovery scene the class laws probe, the classes of
// the plan on it, and the recovery walker. The other moves are judged by `Invite.test-support.ts`'s model; this file adds `added` beside them.
//
// When a human's keys last changed is found here by comparing each key's number and why it is out between two models, never by object identity.
import { Result } from "effect";

import * as Change from "./Change.ts";
import type { ChangeRefused, Reason } from "./Errors.ts";
import {
  agentFor,
  answer,
  contextFor,
  createdSigned,
  type Ctx,
  GRANT_KINDS,
  type GrantKind,
  kept,
  type Model,
  modelCreated,
  type Move,
  nth,
  numbers,
  type Row,
  type Scene,
  signText,
  startProject,
  usedIn,
} from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import {
  accept,
  type AnyMove,
  DAY,
  invite,
  inviteGrant,
  judgeAny,
  NEW,
  own,
  OWN_KINDS,
  SAME,
  signedAny,
} from "./Invite.test-support.ts";
import type { Project } from "./Project.ts";
import type * as Signed from "./Signed.ts";

// ---- the move

/** An `added`, signed by `signer`: a recovery when the signer is a sheet, a new sheet when it is a key of kind human. */
interface AddedMove {
  readonly _: "added";
  readonly signer: number;
  readonly device: number | undefined;
  readonly sheet: number;
  readonly seen: number;
}

/** Any move of a recovery history. */
export type RMove = AnyMove | AddedMove;

export const added = (
  signer: number,
  device: number | undefined,
  sheet: number,
  seen: number,
): AddedMove => ({
  _: "added",
  signer,
  device,
  sheet,
  seen,
});

const isAdded = (move: RMove): move is AddedMove => move._ === "added";

/** The `added` change of a move. */
const addedChange = (ctx: Ctx, move: AddedMove): Change.Change =>
  Change.Added.make({
    project: ctx.project,
    ...(move.device === undefined ? {} : { device: ctx.world(move.device).key }),
    sheet: ctx.world(move.sheet).key,
    seen: Revision.make(Math.max(0, move.seen)),
  });

/** The signed value of any move. */
export const signedR = (ctx: Ctx, move: RMove): Signed.Signed =>
  isAdded(move)
    ? signText(Change.text(addedChange(ctx, move)), ctx.world(move.signer))
    : signedAny(ctx, move);

// ---- the model: Invite's model, its revision, and when each human's keys last changed

/** What a recovery law folds: the model, its revision, and the revision at which each human's keys last changed. */
export interface RState {
  readonly model: Model;
  readonly revision: number;
  readonly keysAt: ReadonlyMap<number, number>;
}

const stateCreated: RState = { model: modelCreated, revision: 1, keysAt: new Map([[0, 1]]) };

type Verdict =
  | { readonly _: "ok"; readonly state: RState }
  | { readonly _: "refused"; readonly reason: Reason };

const refused = (reason: Reason): Verdict => ({ _: "refused", reason });

/** The humans whose keys differ between two models: a key that is new, or whose kind, human or reason for being out differs. */
const moved = (before: Model, after: Model): ReadonlyArray<number> =>
  after.rows
    .filter((row) => {
      const old = before.rows.find((each) => each.n === row.n);

      return (
        old === undefined ||
        old.kind !== row.kind ||
        old.human !== row.human ||
        JSON.stringify(old.out ?? null) !== JSON.stringify(row.out ?? null)
      );
    })
    .map((row) => row.human);

/** The state after a model is taken: the next revision, stamped on each human whose keys moved. */
export const step = (state: RState, model: Model): RState => {
  const revision = state.revision + 1;
  const keysAt = new Map(state.keysAt);

  for (const human of moved(state.model, model)) {
    keysAt.set(human, revision);
  }

  return { model, revision, keysAt };
};

/** The revision at which a human's keys last changed. */
export const keysAtOf = (state: RState, human: number): number => state.keysAt.get(human) ?? 0;

/** What a project must answer to an `added`, by the plan's order. */
const judgeAdded = (state: RState, move: AddedMove): Verdict => {
  const model = state.model;
  const signer = model.rows.find((row) => row.n === move.signer);

  if (signer === undefined) {
    return refused("UnknownKey");
  }

  if (signer.out !== undefined) {
    return refused("KeyOut");
  }

  const stale = (): Reason | undefined => {
    if (move.seen > state.revision) {
      return "SeenAhead";
    }

    return keysAtOf(state, signer.human) > move.seen ? "KeysChanged" : undefined;
  };

  const brought = (n: number, kind: Row["kind"]): Row => ({
    n,
    kind,
    human: signer.human,
    grantedBy: undefined,
    addedBy: signer.n,
    out: undefined,
  });

  if (signer.kind === "recovery") {
    const device = move.device;

    if (device === undefined) {
      return refused("NoDevice");
    }

    const late = stale();

    if (late !== undefined) {
      return refused(late);
    }

    if (usedIn(model, device) || usedIn(model, move.sheet) || device === move.sheet) {
      return refused("KeyKnown");
    }

    const rows = model.rows.map((row): Row => {
      if (row.n === signer.n) {
        return { ...row, out: { spent: device } };
      }

      return row.human === signer.human && row.out === undefined
        ? { ...row, out: { recovered: signer.n } }
        : row;
    });

    return {
      _: "ok",
      state: step(state, {
        ...model,
        rows: [...rows, brought(device, "human"), brought(move.sheet, "recovery")],
      }),
    };
  }

  if (signer.kind !== "human") {
    return refused("NotHuman");
  }

  if (move.device !== undefined) {
    return refused("DeviceCarried");
  }

  const late = stale();

  if (late !== undefined) {
    return refused(late);
  }

  if (usedIn(model, move.sheet)) {
    return refused("KeyKnown");
  }

  const rows = model.rows.map((row): Row =>
    row.human === signer.human && row.kind === "recovery" && row.out === undefined
      ? { ...row, out: { replacedBy: signer.n, sheet: move.sheet } }
      : row,
  );

  return {
    _: "ok",
    state: step(state, { ...model, rows: [...rows, brought(move.sheet, "recovery")] }),
  };
};

/** What a project must answer to any move kept at a time, and the state after it. */
export const judgeR = (state: RState, move: RMove, at: number): Verdict => {
  if (isAdded(move)) {
    return judgeAdded(state, move);
  }

  const verdict = judgeAny(state.model, move, at);

  return verdict._ === "ok" ? { _: "ok", state: step(state, verdict.model) } : verdict;
};

export const verdictOf = (verdict: Verdict): string => (verdict._ === "ok" ? "ok" : verdict.reason);

// ---- the fixture

/** A recovery fixture: the project, the state it must match, the time its moves are kept at, and every value kept on the way. */
export interface RFixture {
  readonly ctx: Ctx;
  readonly project: Project;
  readonly state: RState;
  readonly at: number;
  readonly signed: ReadonlyArray<Signed.Signed>;
}

/** Folds moves into a fixture, and fails the law at once if the project or the model does not take one, or their revisions differ. */
const foldR = (from: RFixture, moves: ReadonlyArray<RMove>): RFixture =>
  moves.reduce((fixture, move): RFixture => {
    const verdict = judgeR(fixture.state, move, fixture.at);
    const signed = signedR(fixture.ctx, move);
    const applied = fixture.project.apply(kept(signed, fixture.at));

    if (verdict._ !== "ok" || Result.isFailure(applied)) {
      throw new Error(
        `a fixture move was not taken: ${JSON.stringify(move)} gave ${answer(applied)} and the model ${verdictOf(verdict)}`,
      );
    }

    if (applied.success.revision !== verdict.state.revision) {
      throw new Error(
        `the project is at ${applied.success.revision} and the model at ${verdict.state.revision}`,
      );
    }

    return {
      ...fixture,
      project: applied.success,
      state: verdict.state,
      signed: [...fixture.signed, signed],
    };
  }, from);

/** The answer a project gives to a move at the fixture's time. */
export const tryR = (fixture: RFixture, move: RMove): Result.Result<Project, ChangeRefused> =>
  fixture.project.apply(kept(signedR(fixture.ctx, move), fixture.at));

/** The numbers of the recovery scene's keys and humans. */
export const R = {
  /** h1's device that created the project, and its sheet. */
  D: 0,
  S: 1,
  /** h1's second device, granted by D; a window, a keyed agent (granted by L1), a computer and a command key; and a window key already out by a revoke. */
  L1: 2,
  W1: 3,
  A1: 4,
  H1: 5,
  C1: 6,
  G1: 7,
  /** The invite that brought h2, h2's device and sheet; then h2's second device, a window, a keyed agent, computer, command, and a window already out. */
  I: 10,
  L2: 11,
  S2: 12,
  M2: 13,
  W2: 14,
  A2: 15,
  H2: 16,
  C2: 17,
  G2: 18,
  /** An own invite of h1 for a window key, accepted by K and waiting for its grant. */
  O: 20,
  K: 21,
  /** An invite for a new human, accepted by JK with sheet JS and waiting. */
  J: 22,
  JK: 23,
  JS: 24,
  /** The first number a law may draw a fresh key from. */
  FRESH: 1000,
} as const;

/** The humans of the scene by number. */
export const RH = { h1: 0, h2: 1, waiting: 2 } as const;

const grant = (signer: number, target: number, kind: GrantKind): Move => ({
  _: "grant",
  signer,
  target,
  kind,
});

const revoke = (signer: number, target: number): Move => ({ _: "revoke", signer, target });

/** The moves that build the scene (r), after the `created`. */
const SCENE: ReadonlyArray<RMove> = [
  grant(R.D, R.L1, "human"),
  grant(R.D, R.W1, "window"),
  grant(R.L1, R.A1, "agent"),
  grant(R.D, R.H1, "computer"),
  grant(R.D, R.C1, "command"),
  grant(R.D, R.G1, "window"),
  revoke(R.D, R.G1),
  invite(R.D, R.I, RH.h2, NEW),
  accept(R.L2, R.I, "human", R.S2),
  inviteGrant(R.D, R.L2, R.I),
  grant(R.L2, R.M2, "human"),
  grant(R.L2, R.W2, "window"),
  grant(R.L2, R.A2, "agent"),
  grant(R.M2, R.H2, "computer"),
  grant(R.L2, R.C2, "command"),
  grant(R.L2, R.G2, "window"),
  revoke(R.L2, R.G2),
  invite(R.D, R.O, RH.h1, own("window")),
  accept(R.K, R.O, "window", undefined),
  invite(R.L2, R.J, RH.waiting, NEW),
  accept(R.JK, R.J, "human", R.JS),
];

/** (r): the recovery scene at a time: two humans with a key of every kind, a key of each already out, an own invite waiting and a new human waiting. */
export const recoveryScene = (scene: Scene, at: number): RFixture => {
  const ctx = contextFor(scene);

  return foldR(
    { ctx, project: startProject(ctx), state: stateCreated, at, signed: [createdSigned(ctx)] },
    SCENE,
  );
};

/** The head of a fixture. */
export const headOf = (fixture: RFixture): number => fixture.state.revision;

/** The live sheet of a human in a fixture's model. */
export const liveSheet = (fixture: RFixture, human: number): number =>
  fixture.state.model.rows.find(
    (row) => row.human === human && row.kind === "recovery" && row.out === undefined,
  )?.n ?? -1;

/** A live key of kind human of a human in a fixture's model. */
export const liveDevice = (fixture: RFixture, human: number): number =>
  fixture.state.model.rows.find(
    (row) => row.human === human && row.kind === "human" && row.out === undefined,
  )?.n ?? -1;

// ---- the classes of the plan, on the scene

/** One value of a class: its class and note, the fixture it goes to, the move, and the answer it must get. */
export interface RProbe {
  readonly cls: string;
  readonly note: string;
  readonly base: RFixture;
  readonly move: RMove;
  readonly reason: string;
}

const F = R.FRESH;

/** The changes to h1's keys of each kind the plan names, each from the scene, with the fresh numbers it uses. */
const keyChanges = (
  r: RFixture,
): ReadonlyArray<{ readonly note: string; readonly base: RFixture }> => [
  { note: "a grant of a client key to h1", base: foldR(r, [grant(R.D, F + 10, "window")]) },
  { note: "a revoke of h1's client key", base: foldR(r, [revoke(R.D, R.W1)]) },
  { note: "a revoke of h1's device by h2, with its cascade", base: foldR(r, [revoke(R.L2, R.L1)]) },
  { note: "an own invite's grant to h1", base: foldR(r, [inviteGrant(R.D, R.K, R.O, "window")]) },
  {
    note: "a new sheet by h1's device",
    base: foldR(r, [added(R.D, undefined, F + 11, headOf(r))]),
  },
  {
    note: "h1's start-over",
    base: foldR(r, [
      invite(R.L2, F + 12, RH.h1, SAME),
      accept(F + 13, F + 12, "human", F + 14),
      inviteGrant(R.L2, F + 13, F + 12),
    ]),
  },
];

/** (e1): valid recoveries on the scene: `seen` at the head, and `seen` exactly at h1's last key change, with h2's changes after it. */
export const validRecoveries = (
  r: RFixture,
): ReadonlyArray<{ readonly note: string; readonly move: AddedMove }> => [
  { note: "seen at the head", move: added(R.S, F, F + 1, headOf(r)) },
  {
    note: "seen exactly at h1's last key change",
    move: added(R.S, F, F + 1, keysAtOf(r.state, RH.h1)),
  },
];

/** (e2): recoveries that pass every check before the one they fail, in the plan's order. */
export const recoveryProbes = (r: RFixture): ReadonlyArray<RProbe> => {
  const head = headOf(r);
  const probe = (note: string, move: RMove, reason: string, base: RFixture = r): RProbe => ({
    cls: "(e2)",
    note,
    base,
    move,
    reason,
  });
  const changes = keyChanges(r);
  const first = changes[0]?.base ?? r;

  return [
    probe("no device", added(R.S, undefined, F + 1, head), "NoDevice"),
    probe("no device, and seen past the head", added(R.S, undefined, F + 1, head + 1), "NoDevice"),
    probe("seen one past the head", added(R.S, F, F + 1, head + 1), "SeenAhead"),
    probe("seen far past the head", added(R.S, F, F + 1, head + 1000), "SeenAhead"),
    probe(
      "seen past the head, and a device already used",
      added(R.S, R.W1, F + 1, head + 1),
      "SeenAhead",
    ),
    // Each change to h1's keys after `seen`: the sheet that is live after it signs, with `seen` just before the change.
    ...changes.map(({ note, base }) =>
      probe(
        `seen before ${note}`,
        added(liveSheet(base, RH.h1), F, F + 1, headOf(base) - 1),
        "KeysChanged",
        base,
      ),
    ),
    probe(
      "seen before a change, and a device already used",
      added(R.S, R.W1, F + 1, headOf(first) - 1),
      "KeysChanged",
      first,
    ),
    probe("the device is a key of the project", added(R.S, R.W1, F + 1, head), "KeyKnown"),
    probe("the device is an invite key", added(R.S, R.O, F + 1, head), "KeyKnown"),
    probe("the device is a waiting accepted key", added(R.S, R.K, F + 1, head), "KeyKnown"),
    probe("the sheet is a waiting sheet", added(R.S, F, R.JS, head), "KeyKnown"),
    probe("the sheet is a key of the project", added(R.S, F, R.S2, head), "KeyKnown"),
    probe("the device is the sheet", added(R.S, F, F, head), "KeyKnown"),
  ];
};

/** (e3): a sheet that is not in signs an `added`; a sheet signs any other change; a window key signs an `added`. */
export const sheetProbes = (r: RFixture): ReadonlyArray<RProbe> => {
  const head = headOf(r);
  const probe = (note: string, move: RMove, reason: string, base: RFixture = r): RProbe => ({
    cls: "(e3)",
    note,
    base,
    move,
    reason,
  });
  const spent = foldR(r, [added(R.S, F, F + 1, head)]);
  const replaced = foldR(r, [added(R.D, undefined, F + 1, head)]);
  const startedOver = keyChanges(r).at(-1)?.base ?? r;

  return [
    probe("a spent sheet", added(R.S, F + 2, F + 3, headOf(spent)), "KeyOut", spent),
    probe("a replaced sheet", added(R.S, F + 2, F + 3, headOf(replaced)), "KeyOut", replaced),
    probe(
      "a sheet that started over",
      added(R.S, F + 2, F + 3, headOf(startedOver)),
      "KeyOut",
      startedOver,
    ),
    probe("a sheet signs a grant", grant(R.S, F, "window"), "NotHuman"),
    probe("a sheet signs a revoke", revoke(R.S, R.W1), "NotHuman"),
    probe("a sheet signs an invite", invite(R.S, F, 3, NEW), "NotHuman"),
    probe("a window key signs a recovery", added(R.W1, F, F + 1, head), "NotHuman"),
    probe("a window key signs a new sheet", added(R.W1, undefined, F + 1, head), "NotHuman"),
  ];
};

/** (j1): valid new sheets: by each of h1's devices, `seen` at the head or exactly at h1's last key change. */
export const validNewSheets = (
  r: RFixture,
): ReadonlyArray<{ readonly note: string; readonly move: AddedMove }> => [
  { note: "by h1's first device", move: added(R.D, undefined, F + 1, headOf(r)) },
  { note: "by h1's second device", move: added(R.L1, undefined, F + 1, headOf(r)) },
  {
    note: "seen exactly at h1's last key change",
    move: added(R.D, undefined, F + 1, keysAtOf(r.state, RH.h1)),
  },
];

/** (j2): new sheets that fail one check each. */
export const newSheetProbes = (r: RFixture): ReadonlyArray<RProbe> => {
  const head = headOf(r);
  const probe = (note: string, move: RMove, reason: string, base: RFixture = r): RProbe => ({
    cls: "(j2)",
    note,
    base,
    move,
    reason,
  });

  return [
    probe("a device carried", added(R.D, F, F + 1, head), "DeviceCarried"),
    probe(
      "a device carried, and seen past the head",
      added(R.D, F, F + 1, head + 1),
      "DeviceCarried",
    ),
    probe("seen one past the head", added(R.D, undefined, F + 1, head + 1), "SeenAhead"),
    ...keyChanges(r).map(({ note, base }) =>
      probe(
        `seen before ${note}`,
        added(liveDevice(base, RH.h1), undefined, F + 1, headOf(base) - 1),
        "KeysChanged",
        base,
      ),
    ),
    probe("the sheet is a key of the project", added(R.D, undefined, R.W1, head), "KeyKnown"),
    probe("the sheet is the live sheet", added(R.D, undefined, R.S, head), "KeyKnown"),
    probe("the sheet is the signer", added(R.D, undefined, R.D, head), "KeyKnown"),
    probe("the sheet is an invite key", added(R.D, undefined, R.O, head), "KeyKnown"),
    probe("the sheet is a waiting sheet", added(R.D, undefined, R.JS, head), "KeyKnown"),
  ];
};

/** (j3): h2's device makes a sheet while h1's sheet is live. */
export const otherHumanSheet = (r: RFixture): AddedMove => added(R.L2, undefined, F + 1, headOf(r));

// ---- the recovery walker

/** One step of a recovery history: the move, its signed value and the answer it must get. */
interface RStep {
  readonly move: RMove;
  readonly signed: Signed.Signed;
  readonly verdict: Verdict;
}

/** Every key number a model has used, the same uses `usedIn` reads: its keys, its invites, and the keys and sheets that accepted one. */
export const usedNumbers = (model: Model): ReadonlyArray<number> => [
  ...model.rows.map((row) => row.n),
  ...model.invites.flatMap((each) =>
    each.state._ === "open"
      ? [each.n]
      : [each.n, each.state.key, ...(each.state.sheet === undefined ? [] : [each.state.sheet])],
  ),
];

/** The next move of a recovery history at a state: valid most of the time, and one of each way to be wrong the rest. */
export const nextRMove = (state: RState, at: number, next: (limit: number) => number): RMove => {
  const model = state.model;
  const used = usedNumbers(model);
  const fresh = Math.max(R.FRESH, ...used) + 1;
  const live = model.rows.filter((row) => row.out === undefined);
  const devices = live.filter((row) => row.kind === "human");
  const sheets = live.filter((row) => row.kind === "recovery");
  const signer = nth(devices, next) ?? { n: R.D, human: RH.h1 };
  const humans = model.humans.map((human) => human.h);
  const inTime = model.invites.filter((each) => at <= each.invitedAt + DAY);
  const open = inTime.filter((each) => each.state._ === "open");
  const accepted = model.invites.filter((each) => each.state._ === "accepted");
  const kind = GRANT_KINDS[next(GRANT_KINDS.length)] ?? "window";

  /** `seen` drawn from the head: at it, past it, exactly at the human's last key change, or one to five behind it. */
  const seen = (human: number): number => {
    switch (next(8)) {
      case 0:
      case 1:
      case 2:
        return state.revision;
      case 3:
        return state.revision + 1 + next(3);
      case 4:
        return keysAtOf(state, human);
      default:
        return Math.max(0, state.revision - 1 - next(5));
    }
  };

  /** A key number for a device or a sheet: fresh most of the time, or one already used. */
  const pick = (base: number): number => (next(5) === 0 ? (nth(used, next) ?? base) : base);

  const roll = next(20);

  switch (roll) {
    case 0:
    case 1:
    case 2:
      return kind === "agent"
        ? { _: "grant", signer: signer.n, target: fresh, kind, agent: agentFor(fresh) }
        : { _: "grant", signer: signer.n, target: fresh, kind };
    case 3:
    case 4: {
      const target = nth(
        live.filter((row) => row.n !== signer.n && row.kind !== "recovery"),
        next,
      );

      return { _: "revoke", signer: signer.n, target: target?.n ?? signer.n };
    }
    case 5:
      return invite(
        signer.n,
        fresh,
        signer.human,
        own(OWN_KINDS[next(OWN_KINDS.length)] ?? "window"),
      );
    case 6:
      return invite(signer.n, fresh, nth(humans, next) ?? RH.h1, SAME);
    case 7:
    case 8: {
      const target = nth(open, next);

      if (target === undefined) {
        return invite(signer.n, fresh, signer.human, own("window"));
      }

      return target.brings._ === "ownKey"
        ? accept(fresh, target.n, target.brings.kind, undefined)
        : accept(fresh, target.n, "human", fresh + 1);
    }
    case 9:
    case 10: {
      const target = nth(accepted, next);

      if (target === undefined || target.state._ === "open") {
        return invite(signer.n, fresh, nth(humans, next) ?? RH.h1, SAME);
      }

      const owner = nth(
        devices.filter((row) => row.human === target.human),
        next,
      );

      return inviteGrant(
        (target.brings._ === "ownKey" ? (owner ?? signer) : signer).n,
        target.state.key,
        target.n,
        target.state.kind,
      );
    }
    case 11:
    case 12:
    case 13: {
      // A recovery: mostly a live sheet, sometimes a sheet that is out.
      const out = model.rows.filter((row) => row.kind === "recovery" && row.out !== undefined);
      const sheet = (next(5) === 0 ? nth(out, next) : undefined) ??
        nth(sheets, next) ?? { n: R.S, human: RH.h1 };
      const device = next(8) === 0 ? undefined : next(10) === 0 ? fresh + 1 : pick(fresh);

      return added(sheet.n, device, pick(fresh + 1), seen(sheet.human));
    }
    case 14:
    case 15:
    case 16:
      return added(
        signer.n,
        next(6) === 0 ? fresh : undefined,
        pick(fresh + 1),
        seen(signer.human),
      );
    case 17:
      return { _: "kind", signer: signer.n, target: fresh, kind: "recovery" };
    case 18: {
      const client = nth(
        live.filter((row) => row.kind !== "human" && row.kind !== "recovery"),
        next,
      );

      return added(client?.n ?? R.W1, next(2) === 0 ? fresh : undefined, fresh + 1, state.revision);
    }
    default: {
      const sheet = nth(sheets, next)?.n ?? R.S;

      return next(2) === 0
        ? grant(sheet, fresh, kind === "agent" ? "window" : kind)
        : revoke(sheet, nth(live, next)?.n ?? R.W1);
    }
  }
};

/** (h): the scene (r), then 8 to 15 drawn moves, each with the answer it must get and the state after it. */
export const recoveryHistoryFor = (
  scene: Scene,
): {
  readonly r: RFixture;
  readonly steps: ReadonlyArray<RStep>;
  readonly states: ReadonlyArray<RState>;
} => {
  const r = recoveryScene(scene, (scene.picks[0] ?? 0) * 1000);
  const next = numbers(scene.picks.slice(1));
  const length = 8 + next(8);
  const steps: Array<RStep> = [];
  const states: Array<RState> = [];
  let state = r.state;

  for (let index = 0; index < length; index++) {
    const move = nextRMove(state, r.at, next);
    const verdict = judgeR(state, move, r.at);
    steps.push({ move, signed: signedR(r.ctx, move), verdict });
    state = verdict._ === "ok" ? verdict.state : state;
    states.push(state);
  }

  return { r, steps, states };
};

/** The project after each step of a recovery history, and the answer it gave. */
export const runRecoveryHistory = (
  r: RFixture,
  steps: ReadonlyArray<RStep>,
): ReadonlyArray<{ readonly answer: string; readonly project: Project }> => {
  let project = r.project;

  return steps.map((each) => {
    const result = project.apply(kept(each.signed, r.at));
    project = Result.isSuccess(result) ? result.success : project;

    return { answer: answer(result), project };
  });
};
