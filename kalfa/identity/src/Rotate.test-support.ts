// What the rotate laws of `@kalfa/identity` share: the `rotated` move and its exact text, the stamp a gateway hands over with it, a model of what a project
// must answer, written from the plan's check order and not from the product, the rotate scene the class laws probe, the classes of the plan on it, the
// leak flows, and the rotate walker. The other moves are judged by `Recovery.test-support.ts`'s model; this file adds `rotated` beside them.
//
// A stamp here names its key by number and its human by number, and the model compares two stamps field for field. The model keeps an agent on the row of
// every key it has had: the newest row holds its key, and its place among the agents is that of its first row.
import { Option, Result } from "effect";

import * as Change from "./Change.ts";
import type { ChangeRefused, Reason } from "./Errors.ts";
import {
  type AgentHeld,
  answer,
  type Ctx,
  humanId,
  type Model,
  nth,
  numbers,
  type Row,
  type Scene,
  signText,
  usedIn,
} from "./History.test-support.ts";
import { AgentId, AgentName } from "./Ids.ts";
import { invite, own } from "./Invite.test-support.ts";
import { Kept } from "./Kept.ts";
import type { Project } from "./Project.ts";
import {
  added,
  judgeR,
  liveDevice,
  liveSheet,
  nextRMove,
  R,
  type RFixture,
  RH,
  type RMove,
  type RState,
  recoveryScene,
  signedR,
  step,
  usedNumbers,
} from "./Recovery.test-support.ts";
import { Sender } from "./Sender.ts";
import type * as Signed from "./Signed.ts";

// ---- the stamp

/** A stamp as the model writes it: a sender's kind, the key's number and the human's number, and for an agent its id, its name and its key, if any. */
type Stamp =
  | { readonly _: "window" | "computer" | "command"; readonly key: number; readonly human: number }
  | {
      readonly _: "agent";
      readonly id: AgentId;
      readonly name: AgentName;
      readonly human: number;
      readonly key: number | undefined;
    };

/** The one text of a stamp, so two stamps are one when their texts are. */
const stampText = (stamp: Stamp): string =>
  stamp._ === "agent"
    ? `agent ${stamp.id} ${stamp.name} ${stamp.human} ${stamp.key ?? "none"}`
    : `${stamp._} ${stamp.key} ${stamp.human}`;

/** The sender a stamp is, as a gateway hands it over. */
export const senderOf = (ctx: Ctx, stamp: Stamp): Sender => {
  const actsFor = humanId(ctx, stamp.human);

  if (stamp._ !== "agent") {
    return Sender.cases[stamp._].make({ key: ctx.world(stamp.key).key, actsFor });
  }

  return stamp.key === undefined
    ? Sender.cases.agent.make({ id: stamp.id, name: stamp.name, actsFor })
    : Sender.cases.agent.make({
        id: stamp.id,
        name: stamp.name,
        actsFor,
        key: ctx.world(stamp.key).key,
      });
};

/** The stamp the model says a key of a number signs in as: none unless the key is in and of a client kind, and an agent's key names its agent. */
const stampOf = (model: Model, n: number): Stamp | undefined => {
  const row = model.rows.find((each) => each.n === n);

  if (row === undefined || row.out !== undefined) {
    return undefined;
  }

  switch (row.kind) {
    case "window":
    case "computer":
    case "command":
      return { _: row.kind, key: n, human: row.human };
    case "agent":
      return row.agent === undefined
        ? undefined
        : { _: "agent", id: row.agent.id, name: row.agent.name, human: row.human, key: n };
    default:
      return undefined;
  }
};

// ---- the move

/** A `rotated` of `key` to `next`, signed by `signer` under an envelope that names `envelope`, naming the other project when `other`, with a stamp or none. */
export interface RotateMove {
  readonly _: "rotate";
  readonly key: number;
  readonly next: number;
  readonly signer: number;
  readonly envelope: number;
  readonly other: boolean;
  readonly stamp: Stamp | undefined;
}

/** Any move of a rotate history. */
type XMove = RMove | RotateMove;

/** A rotate of `key` to `next`, signed by `next`, with this stamp, and any field bent. */
const rotate = (
  key: number,
  next: number,
  stamp: Stamp | undefined,
  bent: Partial<Pick<RotateMove, "signer" | "envelope" | "other">> = {},
): RotateMove => ({
  _: "rotate",
  key,
  next,
  signer: next,
  envelope: next,
  other: false,
  stamp,
  ...bent,
});

const isRotate = (move: XMove): move is RotateMove => move._ === "rotate";

/** The `rotated` change of a move. */
const rotatedChange = (ctx: Ctx, move: RotateMove): Change.Change =>
  Change.Rotated.make({
    project: move.other ? ctx.other : ctx.project,
    key: ctx.world(move.key).key,
    next: ctx.world(move.next).key,
  });

/** The signed value of any move. */
const signedX = (ctx: Ctx, move: XMove): Signed.Signed =>
  isRotate(move)
    ? signText(
        Change.text(rotatedChange(ctx, move)),
        ctx.world(move.signer),
        ctx.world(move.envelope),
      )
    : signedR(ctx, move);

/** Any move as the membership log keeps it at a time: a rotate with its stamp, as the gateway handed it over, and every other move with none. */
export const keptX = (ctx: Ctx, move: XMove, at: number): Kept => {
  const signed = signedX(ctx, move);

  return isRotate(move) && move.stamp !== undefined
    ? new Kept({ signed, keptAt: at, sentBy: senderOf(ctx, move.stamp) })
    : new Kept({ signed, keptAt: at });
};

// ---- the model

type Verdict =
  | { readonly _: "ok"; readonly state: RState }
  | { readonly _: "refused"; readonly reason: Reason };

const refused = (reason: Reason): Verdict => ({ _: "refused", reason });

/** What a project must answer to a rotate, by the plan's order. */
const judgeRotate = (state: RState, move: RotateMove): Verdict => {
  const model = state.model;
  const envelope = model.rows.find((row) => row.n === move.envelope);

  // A key of the project signs: the checks every change meets, then the rule that a change bringing a key is signed by it.
  if (envelope !== undefined) {
    if (envelope.out !== undefined) {
      return refused("KeyOut");
    }

    if (move.signer !== move.envelope) {
      return refused("BadSignature");
    }

    return refused(move.other ? "OtherProject" : "KeyKnown");
  }

  if (move.envelope !== move.next || move.signer !== move.envelope) {
    return refused("BadSignature");
  }

  if (move.other) {
    return refused("OtherProject");
  }

  if (move.stamp === undefined) {
    return refused("NoSender");
  }

  const want = stampOf(model, move.key);
  const old = model.rows.find((row) => row.n === move.key);

  if (want === undefined || old === undefined || stampText(want) !== stampText(move.stamp)) {
    return refused("OtherSender");
  }

  if (usedIn(model, move.next)) {
    return refused("KeyKnown");
  }

  const rows = model.rows.map((row): Row =>
    row.n === old.n ? { ...row, out: { rotated: move.next } } : row,
  );

  return {
    _: "ok",
    state: step(state, { ...model, rows: [...rows, { ...old, n: move.next, out: undefined }] }),
  };
};

/** What a project must answer to any move kept at a time, and the state after it. */
export const judgeX = (state: RState, move: XMove, at: number): Verdict =>
  isRotate(move) ? judgeRotate(state, move) : judgeR(state, move, at);

export const verdictOf = (verdict: Verdict): string => (verdict._ === "ok" ? "ok" : verdict.reason);

/**
 * The agents a project must hold for a model, in the order they came: one for each agent id, at the place of its first row, with the key of its newest row.
 */
export const agentsForX = (ctx: Ctx, model: Model): ReadonlyArray<AgentHeld> => {
  const ids = [
    ...new Set(model.rows.flatMap((row) => (row.agent === undefined ? [] : [row.agent.id]))),
  ];

  return ids.flatMap((id): ReadonlyArray<AgentHeld> => {
    const rows = model.rows.filter((row) => row.agent?.id === id);
    const first = rows[0];
    const newest = rows.at(-1);

    return first?.agent === undefined || newest === undefined
      ? []
      : [
          {
            id,
            name: first.agent.name,
            human: humanId(ctx, first.human),
            key: Option.some(ctx.world(newest.n).key),
          },
        ];
  });
};

// ---- the fixture

/** Folds moves into a fixture, and fails the law at once if the project or the model does not take one, or their revisions differ. */
const foldX = (from: RFixture, moves: ReadonlyArray<XMove>): RFixture =>
  moves.reduce((fixture, move): RFixture => {
    const verdict = judgeX(fixture.state, move, fixture.at);
    const kept = keptX(fixture.ctx, move, fixture.at);
    const applied = fixture.project.apply(kept);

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
      signed: [...fixture.signed, kept.signed],
    };
  }, from);

/** The answer a project gives to a move at the fixture's time. */
export const tryX = (fixture: RFixture, move: XMove): Result.Result<Project, ChangeRefused> =>
  fixture.project.apply(keptX(fixture.ctx, move, fixture.at));

/** The numbers of the rotate scene: the recovery scene's keys by the plan's names, an open invite of h1, and a key the project never had. */
export const T = {
  /** h1's device, sheet, window, computer, command and keyed agent, and a window already out by a revoke. */
  D: R.D,
  S: R.S,
  W: R.W1,
  H: R.H1,
  C: R.C1,
  A: R.A1,
  X: R.G1,
  /** h2's device and window. */
  E: R.L2,
  W2h: R.W2,
  /** h1's open invite. */
  I: 25,
  /** The waiting own-invite key, and the waiting new human's key and sheet. */
  K: R.K,
  JK: R.JK,
  JS: R.JS,
  /** A key the project never had. */
  Z: 900,
  FRESH: R.FRESH,
} as const;

/** (s): the recovery scene, and an open invite of h1 for a window key. */
export const rotateScene = (scene: Scene, at: number): RFixture =>
  foldX(recoveryScene(scene, at), [invite(T.D, T.I, RH.h1, own("window"))]);

// ---- the classes of the plan, on the scene

/** One value of a class: its class and note, the fixture it goes to, the move, and the answer it must get. */
export interface XProbe {
  readonly cls: string;
  readonly note: string;
  readonly base: RFixture;
  readonly move: XMove;
  readonly reason: string;
}

const F = T.FRESH;

/** The stamp the model gives a key of the scene, which the scene's keys of a client kind always have. */
const right = (s: RFixture, n: number): Stamp => {
  const stamp = stampOf(s.state.model, n);

  if (stamp === undefined) {
    throw new Error(`the key ${n} has no sender in the scene`);
  }

  return stamp;
};

/** (o1): rotates that land on the scene: W, H, C and A, each to a fresh key with its own stamp. */
export const validRotates = (
  s: RFixture,
): ReadonlyArray<{ readonly note: string; readonly move: RotateMove }> =>
  [T.W, T.H, T.C, T.A].map((n, index) => ({
    note: `key ${n}`,
    move: rotate(n, F + index, right(s, n)),
  }));

/** (o1): the chain: W rotates to a fresh key, then that key rotates again. */
export const chain = (s: RFixture): { readonly first: RFixture; readonly move: RotateMove } => {
  const first = foldX(s, [rotate(T.W, F, right(s, T.W))]);

  return { first, move: rotate(F, F + 10, right(first, F)) };
};

/** (o2): rotates refused on the rotate path, each passing every check before the one it fails, in the plan's order. */
export const rotateProbes = (s: RFixture): ReadonlyArray<XProbe> => {
  const probe = (note: string, move: XMove, reason: string): XProbe => ({
    cls: "(o2)",
    note,
    base: s,
    move,
    reason,
  });
  const w = right(s, T.W);
  const a = right(s, T.A);
  const agent = a._ === "agent" ? a : undefined;

  return [
    probe(
      "the envelope names a fresh key that is not next",
      rotate(T.W, F, w, { signer: F + 1, envelope: F + 1 }),
      "BadSignature",
    ),
    probe(
      "the envelope names next and another key signs",
      rotate(T.W, F, w, { signer: F + 1 }),
      "BadSignature",
    ),
    probe(
      "another key signs, and no stamp",
      rotate(T.W, F, undefined, { signer: F + 1 }),
      "BadSignature",
    ),
    probe(
      "another key signs, the other project and another stamp",
      rotate(T.W, F, right(s, T.W2h), { signer: F + 1, other: true }),
      "BadSignature",
    ),
    probe("the other project", rotate(T.W, F, w, { other: true }), "OtherProject"),
    probe(
      "the other project, and no stamp",
      rotate(T.W, F, undefined, { other: true }),
      "OtherProject",
    ),
    probe("no stamp", rotate(T.W, F, undefined), "NoSender"),
    probe("no stamp, and next an invite key", rotate(T.W, T.I, undefined), "NoSender"),
    probe("W stamped as h2's window", rotate(T.W, F, right(s, T.W2h)), "OtherSender"),
    probe("W stamped as h1's computer", rotate(T.W, F, right(s, T.H)), "OtherSender"),
    probe(
      "W stamped as computer of W",
      rotate(T.W, F, { _: "computer", key: T.W, human: RH.h1 }),
      "OtherSender",
    ),
    probe(
      "W stamped as a window of W for h2",
      rotate(T.W, F, { _: "window", key: T.W, human: RH.h2 }),
      "OtherSender",
    ),
    probe(
      "W stamped as h2's window, and next an invite key",
      rotate(T.W, T.I, right(s, T.W2h)),
      "OtherSender",
    ),
    probe(
      "W stamped as another of h1's windows",
      rotate(T.W, F, { _: "window", key: T.X, human: RH.h1 }),
      "OtherSender",
    ),
    probe(
      "W stamped as a window of h1 the project never had",
      rotate(T.W, F, { _: "window", key: T.Z, human: RH.h1 }),
      "OtherSender",
    ),
    probe(
      "H stamped as computer of h1 the project never had",
      rotate(T.H, F, { _: "computer", key: T.Z, human: RH.h1 }),
      "OtherSender",
    ),
    ...(agent === undefined
      ? []
      : [
          probe(
            "A stamped with another agent name",
            rotate(T.A, F, { ...agent, name: nameBesides(s, agent.name) }),
            "OtherSender",
          ),
          probe(
            "A stamped with another agent id",
            rotate(T.A, F, { ...agent, id: idBesides(s, agent.id) }),
            "OtherSender",
          ),
          probe(
            "A stamped as its agent with no key",
            rotate(T.A, F, { ...agent, key: undefined }),
            "OtherSender",
          ),
          probe(
            "A stamped as a window of A",
            rotate(T.A, F, { _: "window", key: T.A, human: RH.h1 }),
            "OtherSender",
          ),
        ]),
    probe(
      "X, out, stamped as a window of X",
      rotate(T.X, F, { _: "window", key: T.X, human: RH.h1 }),
      "OtherSender",
    ),
    probe(
      "D stamped as a window of D",
      rotate(T.D, F, { _: "window", key: T.D, human: RH.h1 }),
      "OtherSender",
    ),
    probe(
      "S stamped as a window of S",
      rotate(T.S, F, { _: "window", key: T.S, human: RH.h1 }),
      "OtherSender",
    ),
    probe(
      "a key never had, stamped as a window of it",
      rotate(T.Z, F, { _: "window", key: T.Z, human: RH.h1 }),
      "OtherSender",
    ),
    probe("next is the open invite's key", rotate(T.W, T.I, w), "KeyKnown"),
    probe("next is the waiting own-invite key", rotate(T.W, T.K, w), "KeyKnown"),
    probe("next is the waiting new human's key", rotate(T.W, T.JK, w), "KeyKnown"),
    probe("next is the waiting new human's sheet", rotate(T.W, T.JS, w), "KeyKnown"),
  ];
};

/** A value of a list that is not this one, or one of two spares that is not. */
const besides = <A>(list: ReadonlyArray<A>, value: A, spares: readonly [A, A]): A =>
  list.find((each) => each !== value) ?? (value === spares[0] ? spares[1] : spares[0]);

/** An agent name of the scene's that is not this one. */
const nameBesides = (s: RFixture, name: AgentName): AgentName =>
  besides(s.ctx.agentNames, name, [AgentName.make("spare"), AgentName.make("spare-2")]);

/** An agent id of the scene's that is not this one. */
const idBesides = (s: RFixture, id: AgentId): AgentId =>
  besides(s.ctx.agentIds, id, [AgentId.make("spare"), AgentId.make("spare-2")]);

/** (o3): a rotate signed by a key of the project: W signs its own, D signs one, and X, which is out, signs one. */
export const knownSignerProbes = (s: RFixture): ReadonlyArray<XProbe> => {
  const probe = (note: string, move: XMove, reason: string): XProbe => ({
    cls: "(o3)",
    note,
    base: s,
    move,
    reason,
  });
  const w = right(s, T.W);

  return [
    probe("W signs its own rotate", rotate(T.W, F, w, { signer: T.W, envelope: T.W }), "KeyKnown"),
    probe("W signs a rotate to itself", rotate(T.W, T.W, w), "KeyKnown"),
    probe("D signs a rotate of W", rotate(T.W, F, w, { signer: T.D, envelope: T.D }), "KeyKnown"),
    probe(
      "X, out, signs a rotate of W",
      rotate(T.W, F, w, { signer: T.X, envelope: T.X }),
      "KeyOut",
    ),
  ];
};

// ---- the rotate walker

/** One step of a rotate history: the move, the value the log keeps and the answer it must get. */
interface XStep {
  readonly move: XMove;
  readonly kept: Kept;
  readonly verdict: Verdict;
}

/** A key number no model of a history has used. */
const freshIn = (model: Model): number => Math.max(F, ...usedNumbers(model)) + 1;

/**
 * A drawn rotate: of a key that has a sender half the time, else of any key in or out or one never had, to a fresh key or one already used, signed by the new
 * key, an old key or a stranger, with the right stamp most of the time.
 */
const nextRotate = (ctx: Ctx, state: RState, next: (limit: number) => number): RotateMove => {
  const model = state.model;
  const fresh = freshIn(model) + 100;
  const clientRows = model.rows.filter((row) => stampOf(model, row.n) !== undefined);
  const roll = next(10);
  const key =
    roll === 0
      ? 5000 + next(50)
      : roll < 5
        ? (nth(model.rows, next)?.n ?? T.W)
        : (nth(clientRows, next)?.n ?? nth(model.rows, next)?.n ?? T.W);
  const to = next(6) === 0 ? (nth(usedNumbers(model), next) ?? fresh) : fresh;
  const own = stampOf(model, key) ?? { _: "window", key, human: RH.h1 };
  const clients = model.rows.flatMap((row) =>
    Option.toArray(Option.fromUndefinedOr(stampOf(model, row.n))),
  );

  const stamp = ((): Stamp | undefined => {
    switch (next(10)) {
      case 0:
        return undefined;
      case 1:
        return nth(clients, next) ?? own;
      case 2:
        return own._ === "agent"
          ? {
              ...own,
              name: nth(ctx.agentNames, next) ?? own.name,
              key: next(2) === 0 ? own.key : undefined,
            }
          : { ...own, _: own._ === "window" ? "computer" : "window" };
      case 3:
        return { ...own, human: own.human === RH.h1 ? RH.h2 : RH.h1 };
      case 4:
        // Only the key bent: another key the project has had, or one it never had, with the same kind, human, and agent id and name.
        return {
          ...own,
          key: next(2) === 0 ? (nth(model.rows, next)?.n ?? 5000 + next(50)) : 5000 + next(50),
        };
      default:
        return own;
    }
  })();

  switch (next(10)) {
    case 0:
      return rotate(key, to, stamp, { signer: 6000 + next(50) });
    case 1: {
      const old = nth(model.rows, next)?.n ?? key;

      return rotate(key, to, stamp, { signer: old, envelope: old });
    }
    case 2:
      return rotate(key, to, stamp, { other: true });
    default:
      return rotate(key, to, stamp);
  }
};

/** The next move of a rotate history: a rotate about one time in four, else a move of the recovery walker. */
const nextXMove = (ctx: Ctx, state: RState, at: number, next: (limit: number) => number): XMove =>
  next(4) === 0 ? nextRotate(ctx, state, next) : nextRMove(state, at, next);

/**
 * The fixed tail of a rotate history: h1 gets a device if it has none, its device grants a window, the window rotates and its new key rotates again, h1's live
 * sheet recovers with `seen` one before that last rotate, and another device revokes h1's device. Each move is chosen from the state it meets.
 */
const tail = (fixture: RFixture, state: RState): ReadonlyArray<XMove> => {
  const moves: Array<XMove> = [];
  let now: RFixture = { ...fixture, state };
  const take = (move: XMove): void => {
    const verdict = judgeX(now.state, move, now.at);
    moves.push(move);
    now = verdict._ === "ok" ? { ...now, state: verdict.state } : now;
  };
  const fresh = () => freshIn(now.state.model);

  if (liveDevice(now, RH.h1) < 0) {
    const device = fresh();
    take(added(liveSheet(now, RH.h1), device, device + 1, now.state.revision));
  }

  const device = liveDevice(now, RH.h1);
  const window = fresh();
  take({ _: "grant", signer: device, target: window, kind: "window" });

  const second = fresh();
  take(rotate(window, second, stampOf(now.state.model, window)));

  const seen = now.state.revision;
  const third = fresh();
  take(rotate(second, third, stampOf(now.state.model, second)));

  const sheetDevice = fresh();
  take(added(liveSheet(now, RH.h1), sheetDevice, sheetDevice + 1, seen));

  const other = now.state.model.rows.find(
    (row) => row.kind === "human" && row.out === undefined && row.n !== device,
  );

  if (other === undefined) {
    const helper = fresh();
    take({ _: "grant", signer: device, target: helper, kind: "human" });
    take({ _: "revoke", signer: helper, target: device });
  } else {
    take({ _: "revoke", signer: other.n, target: device });
  }

  return moves;
};

/** (h): the scene (s), then 8 to 15 drawn moves, then the fixed tail, each with the value kept, the answer it must get and the state after it. */
export const rotateHistoryFor = (
  scene: Scene,
): {
  readonly s: RFixture;
  readonly steps: ReadonlyArray<XStep>;
  readonly states: ReadonlyArray<RState>;
  /** The index of the tail's first step. */
  readonly tailFrom: number;
} => {
  const s = rotateScene(scene, (scene.picks[0] ?? 0) * 1000);
  const next = numbers(scene.picks.slice(1));
  const length = 8 + next(8);
  const steps: Array<XStep> = [];
  const states: Array<RState> = [];
  let state = s.state;
  const walk = (move: XMove): void => {
    const verdict = judgeX(state, move, s.at);
    steps.push({ move, kept: keptX(s.ctx, move, s.at), verdict });
    state = verdict._ === "ok" ? verdict.state : state;
    states.push(state);
  };

  for (let index = 0; index < length; index++) {
    walk(nextXMove(s.ctx, state, s.at, next));
  }

  const tailFrom = steps.length;

  for (const move of tail(s, state)) {
    walk(move);
  }

  return { s, steps, states, tailFrom };
};

/** The project after each step of a rotate history, and the answer it gave. */
export const runRotateHistory = (
  s: RFixture,
  steps: ReadonlyArray<XStep>,
): ReadonlyArray<{ readonly answer: string; readonly project: Project }> => {
  let project = s.project;

  return steps.map((each) => {
    const result = project.apply(each.kept);
    project = Result.isSuccess(result) ? result.success : project;

    return { answer: answer(result), project };
  });
};
