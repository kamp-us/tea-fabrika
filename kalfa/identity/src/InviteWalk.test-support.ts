// The invite walker of `@kalfa/identity`'s laws: an invite history mixes `historyFor`'s moves with invite moves of every class the plan names, and steps the
// clock between moves by nothing, minutes or more than a day. It reads the model it folds and picks each next move from what is possible there, so most moves
// are valid and each way to be wrong is drawn the rest of the time. The model it is judged by is `Invite.test-support.ts`'s.
import { Result } from "effect";

import {
  agentFor,
  answer,
  contextFor,
  type Ctx,
  type InviteRow,
  kept,
  type Model,
  modelCreated,
  nextMove,
  nth,
  numbers,
  type Scene,
  startProject,
} from "./History.test-support.ts";
import {
  accept,
  type AnyMove,
  BENTS,
  type Bent,
  DAY,
  invite,
  inviteGrant,
  judgeAny,
  NEW,
  own,
  OWN_KINDS,
  SAME,
  signedAny,
  V,
} from "./Invite.test-support.ts";
import type { Project } from "./Project.ts";
import type * as Signed from "./Signed.ts";

/** The clock steps a walker takes between two moves: none, a few minutes, more than a day, and back by minutes or a day. */
const STEPS = [
  0,
  0,
  0,
  0,
  60_000,
  180_000,
  600_000,
  3_600_000,
  DAY - 1,
  DAY + 1,
  3 * DAY,
  -600_000,
  -DAY,
];

/** The next invite move at a model: valid most of the time, and one of each way to be wrong the rest. */
const nextInviteMove = (
  ctx: Ctx,
  model: Model,
  at: number,
  next: (limit: number) => number,
): AnyMove => {
  const fresh =
    Math.max(
      V.FRESH,
      ...model.rows.map((row) => row.n),
      ...model.invites.flatMap((each) =>
        each.state._ === "open" ? [each.n] : [each.n, each.state.key, each.state.sheet ?? 0],
      ),
    ) + 1;
  const live = model.rows.filter((row) => row.out === undefined);
  const humans = live.filter((row) => row.kind === "human");
  const signer = nth(humans, next) ?? live[0] ?? { n: 0, human: 0 };
  const knownHumans = model.humans.map((human) => human.h);
  const newHuman = Math.max(...knownHumans, ...model.invites.map((each) => each.human)) + 1;
  const pendingNew = model.invites
    .filter((each) => each.brings._ === "newHuman")
    .map((each) => each.human);
  // The invites still in their day, so most accepts meet the checks after the day's; a few stale ones are drawn on purpose in case 9.
  const inTime = model.invites.filter((each) => at <= each.invitedAt + DAY);
  const open = inTime.filter((each) => each.state._ === "open");
  const accepted = model.invites.filter((each) => each.state._ === "accepted");
  const taken = inTime.filter((each) => each.state._ !== "open");
  const used = [
    ...model.rows.map((row) => row.n),
    ...model.invites.flatMap((each) =>
      each.state._ === "open"
        ? [each.n]
        : [each.n, each.state.key, ...(each.state.sheet === undefined ? [] : [each.state.sheet])],
    ),
  ];
  const ownKind = OWN_KINDS[next(OWN_KINDS.length)] ?? "window";
  const roll = next(30);

  // An accept that fits its invite, with a fresh key and sheet.
  const fitting = (target: InviteRow, bent?: Bent): AnyMove =>
    target.brings._ === "ownKey"
      ? accept(fresh, target.n, target.brings.kind, undefined, bent)
      : accept(fresh, target.n, "human", fresh + 1, bent);

  /** (a2): an accept whose kind or sheet does not fit its invite. */
  const misfit = (): AnyMove => {
    // (a2): the kind or the sheet does not fit, and some also name a used key: NoSheet, WrongKind or SheetCarried come before KeyKnown. The kind of
    // invite is picked first, each a third of the time, so the kinds a history makes less often are reached too.
    const brings = (["newHuman", "sameHuman", "ownKey"] as const)[next(3)];
    const kindOf = open.filter((each) => each.brings._ === brings);
    const target = nth(kindOf.length > 0 ? kindOf : open, next);
    const device = next(2) === 0 ? fresh : (nth(used, next) ?? fresh);

    if (target === undefined) {
      return accept(device, fresh + 2, "window", undefined);
    }

    const brought = target.brings;

    if (brought._ === "ownKey") {
      return next(2) === 0
        ? accept(
            device,
            target.n,
            OWN_KINDS.find((kind) => kind !== brought.kind) ?? "computer",
            undefined,
          )
        : accept(device, target.n, brought.kind, fresh + 1);
    }

    return next(2) === 0
      ? accept(device, target.n, "window", fresh + 1)
      : accept(device, target.n, "human", undefined);
  };

  switch (roll) {
    case 0:
    case 1:
      // A new human, or one another invite already names and who is not in yet, so two invites can make one human.
      return invite(
        signer.n,
        fresh,
        next(2) === 0
          ? newHuman
          : (nth(
              pendingNew.filter((h) => !knownHumans.includes(h)),
              next,
            ) ?? newHuman),
        NEW,
      );
    case 2:
      return invite(signer.n, fresh, nth(knownHumans, next) ?? 0, SAME);
    case 3:
      return invite(signer.n, fresh, signer.human, own(ownKind));
    case 4: {
      // (i2): a new human already in, or one another invite names; the same human not in; another human's own key; a used invite key.
      switch (next(4)) {
        case 0:
          return invite(signer.n, fresh, nth([...knownHumans, ...pendingNew], next) ?? 0, NEW);
        case 1:
          return invite(signer.n, fresh, newHuman + 5, SAME);
        case 2:
          return invite(
            signer.n,
            fresh,
            nth(
              knownHumans.filter((h) => h !== signer.human),
              next,
            ) ?? 99,
            own(ownKind),
          );
        default:
          return invite(signer.n, nth(used, next) ?? 0, newHuman, NEW);
      }
    }
    case 5:
    case 6:
    case 7: {
      const target = nth(open, next);

      return target === undefined ? invite(signer.n, fresh, newHuman, NEW) : fitting(target);
    }
    case 8: {
      // (a2): a bent accept of an open or a taken invite, so a forged accept of a taken one must still be BadSignature.
      const target = nth(next(2) === 0 ? open : taken, next) ?? nth(model.invites, next);
      const bent = BENTS[next(BENTS.length)];

      return target === undefined
        ? accept(fresh, fresh + 2, "human", fresh + 1, bent)
        : fitting(target, bent);
    }
    case 9: {
      // (a2): an invite the project never had, a taken one, or one past its day.
      const target = nth(next(3) === 0 ? model.invites : taken, next);

      return target === undefined || next(3) === 0
        ? accept(fresh, fresh + 2, "human", fresh + 1)
        : fitting(target);
    }
    case 10:
    case 28:
    case 29:
      return misfit();
    case 11: {
      // (a2): the key or the sheet already used, or the sheet the key itself.
      const target = nth(open, next);

      if (target === undefined || target.brings._ === "ownKey") {
        return accept(
          nth(used, next) ?? fresh,
          target?.n ?? fresh + 2,
          target?.brings._ === "ownKey" ? target.brings.kind : "human",
          undefined,
        );
      }

      switch (next(3)) {
        case 0:
          return accept(nth(used, next) ?? fresh, target.n, "human", fresh + 1);
        case 1:
          return accept(fresh, target.n, "human", nth(used, next) ?? fresh);
        default:
          return accept(fresh, target.n, "human", fresh);
      }
    }
    case 12: {
      // (a3): an accept signed by a key of the project, in or out.
      const target = nth(open, next);
      const device = nth(model.rows, next)?.n ?? 0;

      return target === undefined
        ? accept(device, fresh + 2, "human", fresh + 1)
        : accept(device, target.n, "human", fresh + 1);
    }
    case 13:
    case 14:
    case 15:
    case 16: {
      // (g1): a grant of an accepted key, by a key of its human for one's own key.
      const target = nth(accepted, next);

      if (target === undefined || target.state._ === "open") {
        return invite(signer.n, fresh, newHuman, NEW);
      }

      const owner =
        target.brings._ === "ownKey"
          ? nth(
              humans.filter((row) => row.human === target.human),
              next,
            )
          : undefined;

      return inviteGrant((owner ?? signer).n, target.state.key, target.n, target.state.kind);
    }
    case 17: {
      // (g2): an invite never had, an open one, another key, a second grant, another kind, another human's key. Half pick an accepted invite, so the checks
      // after NotAccepted are reached.
      const target = nth(next(2) === 0 && accepted.length > 0 ? accepted : model.invites, next);

      if (target === undefined) {
        return inviteGrant(signer.n, fresh, fresh + 1);
      }

      const key = target.state._ === "open" ? fresh : target.state.key;

      switch (next(4)) {
        case 0:
          return inviteGrant(signer.n, key, fresh + 1);
        case 1:
          return inviteGrant(signer.n, fresh, target.n);
        case 2:
          return inviteGrant(signer.n, key, target.n, next(2) === 0 ? "window" : "agent");
        default:
          return inviteGrant(
            (
              nth(
                humans.filter((row) => row.human !== target.human),
                next,
              ) ?? signer
            ).n,
            key,
            target.n,
            target.state._ === "open" ? "human" : target.state.kind,
          );
      }
    }
    case 24: {
      // (g2): another kind for an accepted invite, or an own key granted by another human's key.
      const target = nth(accepted, next);

      if (target === undefined || target.state._ === "open") {
        return invite(signer.n, fresh, signer.human, own(ownKind));
      }

      const stranger = nth(
        humans.filter((row) => row.human !== target.human),
        next,
      );

      return target.brings._ === "ownKey" && stranger !== undefined && next(2) === 0
        ? inviteGrant(stranger.n, target.state.key, target.n, target.state.kind)
        : inviteGrant(
            signer.n,
            target.state.key,
            target.n,
            target.state.kind === "human" ? "window" : "human",
          );
    }
    case 25: {
      // An own invite and its accept, or a misfit accept, so the own key's refusals at the accept and at the grant have something to work on.
      const target = nth(
        open.filter((each) => each.brings._ === "ownKey"),
        next,
      );

      if (target === undefined) {
        return invite(signer.n, fresh, signer.human, own(ownKind));
      }

      return next(2) === 0 ? fitting(target) : misfit();
    }
    case 26: {
      // (g2): a second grant of a granted invite's key, or an own key granted by another human's key.
      const granted = model.invites.filter((each) => each.state._ === "granted");
      // An own key prefers one some other human's key could grant, so OtherHuman is reached.
      const owned = accepted.filter(
        (each) => each.brings._ === "ownKey" && humans.some((row) => row.human !== each.human),
      );
      const twoHumans = new Set(humans.map((row) => row.human)).size > 1;

      // With two humans and no such key yet, set one up: an own invite, then its accept.
      if (twoHumans && owned.length === 0 && next(2) === 0) {
        const pending = nth(
          open.filter((each) => each.brings._ === "ownKey"),
          next,
        );

        return pending === undefined
          ? invite(signer.n, fresh, signer.human, own(ownKind))
          : fitting(pending);
      }

      const target = nth(next(4) !== 0 && owned.length > 0 ? owned : granted, next);

      if (target === undefined || target.state._ === "open") {
        return invite(signer.n, fresh, newHuman, NEW);
      }

      const stranger = nth(
        humans.filter((row) => row.human !== target.human),
        next,
      );

      return inviteGrant(
        (target.state._ === "accepted" ? (stranger ?? signer) : signer).n,
        target.state.key,
        target.n,
        target.state.kind,
      );
    }
    case 27: {
      // (g2): a new human made since by another invite: an accepted invite for a human who is in now, or a second invite for a human one already names.
      const made = accepted.filter(
        (each) =>
          each.brings._ === "newHuman" &&
          knownHumans.includes(each.human) &&
          each.state._ !== "open",
      );
      const target = nth(made, next);

      if (target === undefined || target.state._ === "open") {
        return invite(
          signer.n,
          fresh,
          nth(
            pendingNew.filter((h) => !knownHumans.includes(h)),
            next,
          ) ?? newHuman,
          NEW,
        );
      }

      return inviteGrant(signer.n, target.state.key, target.n, target.state.kind);
    }
    case 18: {
      // (g3): a grant with no invite of a waiting key, a waiting sheet or an invite key.
      const waiting = accepted.flatMap((each) =>
        each.state._ === "open"
          ? []
          : [each.state.key, ...(each.state.sheet === undefined ? [] : [each.state.sheet])],
      );
      const target = nth([...waiting, ...model.invites.map((each) => each.n)], next) ?? fresh;

      return { _: "grant", signer: signer.n, target, kind: "window" };
    }
    case 19: {
      // An agent of a drawn name, so names meet across humans.
      const name = nth(ctx.agentNames, next) ?? agentFor(fresh).name;

      return {
        _: "grant",
        signer: signer.n,
        target: fresh,
        kind: "agent",
        agent: { id: agentFor(fresh).id, name },
      };
    }
    default:
      return nextMove(ctx, model, next);
  }
};

/** One step of an invite history: the move, its time, its signed value and the answer it must get. */
export interface TimedStep {
  readonly move: AnyMove;
  readonly at: number;
  readonly signed: Signed.Signed;
  readonly verdict: ReturnType<typeof judgeAny>;
}

/** (v): an invite history: a created project, then 1 to 60 moves, invite moves and `historyFor`'s, each at a time the clock stepped to. */
export const inviteHistoryFor = (
  scene: Scene,
): {
  readonly ctx: Ctx;
  readonly steps: ReadonlyArray<TimedStep>;
  readonly models: ReadonlyArray<Model>;
} => {
  const ctx = contextFor(scene);
  const next = numbers(scene.picks);
  const length = 1 + next(60);
  const steps: Array<TimedStep> = [];
  const models: Array<Model> = [];
  let model = modelCreated;
  let at = next(1_000_000);

  for (let index = 0; index < length; index++) {
    // A step back is a clock behind another service's: no rule asks that times rise. The time never goes below 0.
    at = Math.max(0, at + (STEPS[next(STEPS.length)] ?? 0));

    const move = next(4) === 0 ? nextMove(ctx, model, next) : nextInviteMove(ctx, model, at, next);
    const verdict = judgeAny(model, move, at);
    steps.push({ move, at, signed: signedAny(ctx, move), verdict });
    model = verdict._ === "ok" ? verdict.model : model;
    models.push(model);
  }

  return { ctx, steps, models };
};

/** The project of an invite history after each step, or the reason it refused, from its created. */
export const runInviteHistory = (
  ctx: Ctx,
  steps: ReadonlyArray<TimedStep>,
): ReadonlyArray<{ readonly answer: string; readonly project: Project }> => {
  let project = startProject(ctx);

  return steps.map((step) => {
    const result = project.apply(kept(step.signed, step.at));
    project = Result.isSuccess(result) ? result.success : project;

    return { answer: answer(result), project };
  });
};
