// What the summoned-agent laws of `@kalfa/identity` share: the `joined` and `left` moves and the exact text each signs, written here by hand so no law leans
// on the product's own writer, a small agent model beside the invite model, written from the plan's check order and not from the product, what a project must
// hold and answer for it, the agent scene the class laws probe, the classes of the plan on it, and the walker.
//
// The model keeps every agent in the order it came: a keyed agent names the number of its key, a summoned agent the number of the key that summoned it and of
// the key that signed its `left`, if any. Whether an agent is here is worked out from the key rows each time, never stored.
import { Option, Result } from "effect";

import type { Reason } from "./Errors.ts";
import {
  agentFor,
  answer,
  type Ctx,
  type Fixture,
  humanId,
  kept,
  type Model,
  N,
  type Named,
  nth,
  numbers,
  type Row,
  type Scene,
  signText,
} from "./History.test-support.ts";
import { AgentId, AgentName, type HumanId } from "./Ids.ts";
import {
  type AnyMove,
  H,
  inviteFixture,
  inviteGrant,
  judgeAny,
  signedAny,
  startOverScene,
  V,
} from "./Invite.test-support.ts";
import type { Agent } from "./Key.ts";
import type { Project } from "./Project.ts";
import { added, R, recoveryScene, signedR } from "./Recovery.test-support.ts";
import { Sender } from "./Sender.ts";
import * as Signed from "./Signed.ts";

// ---- the texts

/** The one text of a `joined`, written by hand in the plan's field order: tag, project, then the agent's id and name, and one line feed. */
export const joinedText = (project: string, id: string, name: string): string =>
  `${JSON.stringify({ _tag: "joined", project, agent: { id, name } })}\n`;

/** The one text of a `left`: tag, project, the agent's id, and one line feed. */
export const leftText = (project: string, agent: string): string =>
  `${JSON.stringify({ _tag: "left", project, agent })}\n`;

// ---- the moves

/** How a move of this file is bent: it names the other project, or its signature is over other bytes. */
type AgentBent = "other project" | "other bytes";

/** A `joined` or a `left`, signed by a key of the world, maybe bent. */
type AgentMove =
  | {
      readonly _: "join";
      readonly signer: number;
      readonly id: AgentId;
      readonly name: AgentName;
      readonly bent?: AgentBent;
    }
  | {
      readonly _: "leave";
      readonly signer: number;
      readonly agent: AgentId;
      readonly bent?: AgentBent;
    };

/** Any move of an agent history: one of the invite file's, or a `joined` or a `left`. */
export type WMove = AnyMove | AgentMove;

const isAgentMove = (move: WMove): move is AgentMove => move._ === "join" || move._ === "leave";

export const join = (signer: number, id: AgentId, name: AgentName, bent?: AgentBent): AgentMove =>
  bent === undefined ? { _: "join", signer, id, name } : { _: "join", signer, id, name, bent };

export const leave = (signer: number, agent: AgentId, bent?: AgentBent): AgentMove =>
  bent === undefined ? { _: "leave", signer, agent } : { _: "leave", signer, agent, bent };

/** The text a move of this file signs. */
const agentText = (ctx: Ctx, move: AgentMove): string => {
  const project = move.bent === "other project" ? ctx.other : ctx.project;

  return move._ === "join"
    ? joinedText(project, move.id, move.name)
    : leftText(project, move.agent);
};

/** The signed value of any move. A move bent to other bytes is signed over its text with a space added, under its own text. */
export const signedW = (ctx: Ctx, move: WMove): Signed.Signed => {
  if (!isAgentMove(move)) {
    return signedAny(ctx, move);
  }

  const body = agentText(ctx, move);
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

/** An agent of the model: keyed, with its key's number, or summoned, with the number of the key that summoned it and of the key that signed its `left`. */
type AgentRow =
  | {
      readonly _: "keyed";
      readonly id: AgentId;
      readonly name: AgentName;
      readonly human: number;
      readonly key: number;
    }
  | {
      readonly _: "summoned";
      readonly id: AgentId;
      readonly name: AgentName;
      readonly human: number;
      readonly summonedBy: number;
      readonly leftBy: number | undefined;
    };

/** What an agent law folds: the invite model, and every agent in the order it came. */
interface AState {
  readonly model: Model;
  readonly agents: ReadonlyArray<AgentRow>;
}

/** The agent state of an invite model: one keyed agent for each key whose grant named one, in the order they came. */
const stateOf = (model: Model): AState => ({
  model,
  agents: model.rows.flatMap((row): ReadonlyArray<AgentRow> =>
    row.agent === undefined
      ? []
      : [{ _: "keyed", id: row.agent.id, name: row.agent.name, human: row.human, key: row.n }],
  ),
});

const isInRow = (model: Model, n: number): boolean =>
  model.rows.some((row) => row.n === n && row.out === undefined);

/** Whether an agent of the model is here: a keyed agent while its key is in, a summoned one while no `left` named it and the key that summoned it is in. */
const hereIn = (state: AState, agent: AgentRow): boolean =>
  agent._ === "keyed"
    ? isInRow(state.model, agent.key)
    : agent.leftBy === undefined && isInRow(state.model, agent.summonedBy);

type Verdict =
  | { readonly _: "ok"; readonly state: AState }
  | { readonly _: "refused"; readonly reason: Reason };

const refused = (reason: Reason): Verdict => ({ _: "refused", reason });

export const verdictOf = (verdict: Verdict): string => (verdict._ === "ok" ? "ok" : verdict.reason);

/** The checks every change signed by a key of the project meets, in the plan's order, then the kind: the signer, or the reason it is refused. */
const gate = (model: Model, move: AgentMove): Row | Reason => {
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

  return signer.kind === "human" ? signer : "NotHuman";
};

const judgeAgentMove = (state: AState, move: AgentMove): Verdict => {
  const signer = gate(state.model, move);

  if (typeof signer === "string") {
    return refused(signer);
  }

  if (move._ === "join") {
    if (state.agents.some((agent) => agent.id === move.id)) {
      return refused("AgentKnown");
    }

    if (
      state.agents.some(
        (agent) => agent.human === signer.human && agent.name === move.name && hereIn(state, agent),
      )
    ) {
      return refused("NameTaken");
    }

    const summoned: AgentRow = {
      _: "summoned",
      id: move.id,
      name: move.name,
      human: signer.human,
      summonedBy: signer.n,
      leftBy: undefined,
    };

    return { _: "ok", state: { ...state, agents: [...state.agents, summoned] } };
  }

  const agent = state.agents.find((each) => each.id === move.agent);

  if (agent === undefined) {
    return refused("UnknownAgent");
  }

  if (agent._ !== "summoned") {
    return refused("NotSummoned");
  }

  if (agent.human !== signer.human) {
    return refused("OtherHuman");
  }

  if (!hereIn(state, agent)) {
    return refused("AgentLeft");
  }

  return {
    _: "ok",
    state: {
      ...state,
      agents: state.agents.map((each) =>
        each.id === agent.id ? { ...agent, leftBy: signer.n } : each,
      ),
    },
  };
};

/**
 * What a project must answer to any move at a time, and the state after it. The invite model judges every move of its own; a grant of kind agent then meets
 * the summoned agents too: their ids are never used again and their names are taken while they are here. The id comes before the name.
 */
export const judgeW = (state: AState, move: WMove, at: number): Verdict => {
  if (isAgentMove(move)) {
    return judgeAgentMove(state, move);
  }

  const verdict = judgeAny(state.model, move, at);

  if (move._ !== "grant" || move.kind !== "agent") {
    return verdict._ === "ok" ? { _: "ok", state: { ...state, model: verdict.model } } : verdict;
  }

  const named = move.agent ?? agentFor(move.target);

  if (verdict._ === "refused" && verdict.reason !== "NameTaken") {
    return verdict;
  }

  if (state.agents.some((agent) => agent.id === named.id)) {
    return refused("AgentKnown");
  }

  if (verdict._ === "refused") {
    return verdict;
  }

  const signer = state.model.rows.find((row) => row.n === move.signer);

  if (
    state.agents.some(
      (agent) => agent.human === signer?.human && agent.name === named.name && hereIn(state, agent),
    )
  ) {
    return refused("NameTaken");
  }

  const keyed: AgentRow = {
    _: "keyed",
    id: named.id,
    name: named.name,
    human: signer?.human ?? 0,
    key: move.target,
  };

  return { _: "ok", state: { model: verdict.model, agents: [...state.agents, keyed] } };
};

// ---- what a project must hold and answer for a state

/** The agent a project must hold for an agent of the model. */
const agentFrom = (ctx: Ctx, agent: AgentRow): Agent =>
  agent._ === "keyed"
    ? {
        _tag: "keyed",
        id: agent.id,
        name: agent.name,
        human: humanId(ctx, agent.human),
        key: Option.some(ctx.world(agent.key).key),
      }
    : {
        _tag: "summoned",
        id: agent.id,
        name: agent.name,
        human: humanId(ctx, agent.human),
        key: Option.none(),
        summonedBy: ctx.world(agent.summonedBy).key,
        leftBy:
          agent.leftBy === undefined ? Option.none() : Option.some(ctx.world(agent.leftBy).key),
      };

/** Every agent a project must hold for a state, in the order they came. */
export const agentsExpected = (ctx: Ctx, state: AState): ReadonlyArray<Agent> =>
  state.agents.map((agent) => agentFrom(ctx, agent));

/** The agents a project holds, as plain data with every field: what a law compares with `agentsExpected`. */
export const agentsWhole = (project: Project): ReadonlyArray<Agent> =>
  project.agents.map((agent) => ({ ...agent }));

/** The agents of a human that are here, in the order they came: what `agentsFor` must answer. */
export const agentsForExpected = (ctx: Ctx, state: AState, human: number): ReadonlyArray<Agent> =>
  state.agents
    .filter((agent) => agent.human === human && hereIn(state, agent))
    .map((agent) => agentFrom(ctx, agent));

/** The sender of a human's agent of a name that is here, or none: what `agent` must answer. A keyed agent's holds its key; a summoned agent's holds none. */
export const senderExpected = (
  ctx: Ctx,
  state: AState,
  human: number,
  name: AgentName,
): Option.Option<Sender> => {
  const found = state.agents.find(
    (agent) => agent.human === human && agent.name === name && hereIn(state, agent),
  );

  if (found === undefined) {
    return Option.none();
  }

  const fields = { id: found.id, name: found.name, actsFor: humanId(ctx, human) };

  return Option.some(
    found._ === "keyed"
      ? Sender.cases.agent.make({ ...fields, key: ctx.world(found.key).key })
      : Sender.cases.agent.make(fields),
  );
};

/** The agents a project holds for a human, as plain data: what a law compares with `agentsForExpected`. */
export const agentsForHeld = (project: Project, human: HumanId): ReadonlyArray<Agent> =>
  project.agentsFor(human).map((agent) => ({ ...agent }));

// ---- folding

/** An agent fixture: the project, the state it must match, the time its moves are kept at, and every value kept on the way. */
export interface AFixture {
  readonly ctx: Ctx;
  readonly project: Project;
  readonly state: AState;
  readonly at: number;
  readonly signed: ReadonlyArray<Signed.Signed>;
}

/** Folds moves into a fixture, and fails the law at once if the project or the model does not take one. */
export const foldW = (from: AFixture, moves: ReadonlyArray<WMove>): AFixture =>
  moves.reduce((fixture, move): AFixture => {
    const verdict = judgeW(fixture.state, move, fixture.at);
    const signed = signedW(fixture.ctx, move);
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

/** The answer a project gives to a move at the fixture's time. */
export const tryW = (fixture: AFixture, move: WMove): string =>
  answer(fixture.project.apply(kept(signedW(fixture.ctx, move), fixture.at)));

/** The agent fixture of an invite fixture: its project, its state and every value it signed. */
export const fromInvite = (fx: Fixture & { readonly t0: number }): AFixture => ({
  ctx: fx.ctx,
  project: fx.project,
  state: stateOf(fx.model),
  at: fx.t0 + 10_000,
  signed: fx.signed,
});

// ---- the agent scene: the invite fixture, with summoned agents here and gone

/** A fresh key number of the agent laws, past every number the invite fixture uses. */
const F = V.FRESH + 100;

/** The numbers of the agent scene's keys. */
export const G = {
  /** A key of kind human of h1, granted by D, that summons an agent and is then revoked by D. */
  G: F,
  /** A key of kind human of h1, granted by D, that summons an agent and is then revoked by h2's device L2. */
  G2: F + 1,
  /** The first number a law may draw a fresh key from. */
  FRESH: F + 10,
} as const;

/** The scene's drawn id of index `i`, with a prefix, so each prefix gives its own id. */
const idOf = (ctx: Ctx, prefix: string, i: number): AgentId =>
  AgentId.make(`${prefix}${ctx.agentIds[i % ctx.agentIds.length] ?? "x"}`.slice(0, 255));

/** The scene's drawn name of index `i`, with a prefix, so each prefix gives its own name. */
const nameOf = (ctx: Ctx, prefix: string, i: number): AgentName =>
  AgentName.make(`${prefix}${ctx.agentNames[i % ctx.agentNames.length] ?? "x"}`.slice(0, 64));

/** A fresh id and name of a prefix, from the scene's draw. */
export const fresh = (ctx: Ctx, prefix: string, i = 0): Named => ({
  id: idOf(ctx, prefix, i),
  name: nameOf(ctx, prefix, i),
});

/** The summoned agents of the scene. */
export interface Summons {
  /** Summoned by D, here. */
  readonly here: Named;
  /** Summoned by D, then left by a `left` L signed. */
  readonly left: Named;
  /** Summoned by G, which D then revoked. */
  readonly keyOut: Named;
  /** Summoned by G2, which h2's device then revoked. */
  readonly otherOut: Named;
  /** Summoned by h2's device L2, here. */
  readonly h2: Named;
}

/** The keyed agents of the invite fixture: A of h1, in; R2 of h1, out; A2 of h2, in. */
export const KEYED = { A: agentFor(N.A), R2: agentFor(N.R2), A2: agentFor(V.A2) } as const;

/** (a): the invite fixture at a drawn time, with a summoned agent of h1 here, one that left by a `left`, one whose key h1 revoked, one whose key h2 revoked, and one of h2 here. */
export const agentScene = (scene: Scene, t0: number): AFixture & { readonly s: Summons } => {
  const fx = fromInvite(inviteFixture(scene, t0));
  const { ctx } = fx;
  const s: Summons = {
    here: fresh(ctx, "sh", 0),
    left: fresh(ctx, "sl", 1),
    keyOut: fresh(ctx, "sg", 2),
    otherOut: fresh(ctx, "so", 0),
    h2: fresh(ctx, "s2", 1),
  };
  const built = foldW(fx, [
    join(N.D, s.here.id, s.here.name),
    join(N.D, s.left.id, s.left.name),
    leave(N.L, s.left.id),
    { _: "grant", signer: N.D, target: G.G, kind: "human" },
    join(G.G, s.keyOut.id, s.keyOut.name),
    { _: "revoke", signer: N.D, target: G.G },
    { _: "grant", signer: N.D, target: G.G2, kind: "human" },
    join(G.G2, s.otherOut.id, s.otherOut.name),
    { _: "revoke", signer: V.L2, target: G.G2 },
    join(V.L2, s.h2.id, s.h2.name),
  ]);

  return { ...built, s };
};

// ---- the classes of the plan, on the agent scene

/** One value of a class: its class and note, the move, and the answer it must get. */
interface AProbe {
  readonly cls: string;
  readonly note: string;
  readonly move: WMove;
  readonly reason: string;
}

const probe = (cls: string, note: string, move: WMove, reason: string): AProbe => ({
  cls,
  note,
  move,
  reason,
});

/** (j1): joins that land: a fresh id and name, signed by D, by L and by h2's device L2. */
export const validJoins = (
  a: AFixture,
): ReadonlyArray<{ readonly note: string; readonly move: AgentMove }> => {
  const signers: ReadonlyArray<readonly [string, number]> = [
    ["by D", N.D],
    ["by L", N.L],
    ["by L2, of h2", V.L2],
  ];

  return signers.map(([note, signer], index) => {
    const named = fresh(a.ctx, `j${index}`, index);

    return { note, move: join(signer, named.id, named.name) };
  });
};

/** (j2), (j3) and (j4): joins and grants of kind agent that meet an agent the project has had, by id or by name, and the answer each must get. */
export const joinProbes = (a: AFixture & { readonly s: Summons }): ReadonlyArray<AProbe> => {
  const { s, ctx } = a;
  const id = fresh(ctx, "fi", 2).id;
  const name = fresh(ctx, "fn", 2).name;
  const grant = (named: Named, target: number): WMove => ({
    _: "grant",
    signer: N.D,
    target,
    kind: "agent",
    agent: named,
  });
  const T = G.FRESH;

  return [
    probe("(j2)", "the id of keyed A, in", join(N.D, KEYED.A.id, name), "AgentKnown"),
    probe("(j2)", "the id of keyed R2, out", join(N.D, KEYED.R2.id, name), "AgentKnown"),
    probe("(j2)", "the id of a summoned agent here", join(N.D, s.here.id, name), "AgentKnown"),
    probe("(j2)", "the id of a summoned agent that left", join(N.D, s.left.id, name), "AgentKnown"),
    probe(
      "(j2)",
      "the id of a summoned agent whose key is out",
      join(N.D, s.keyOut.id, name),
      "AgentKnown",
    ),
    probe(
      "(j2)",
      "the id and the name of a summoned agent here",
      join(N.D, s.here.id, s.here.name),
      "AgentKnown",
    ),
    probe("(j2)", "the id of h2's summoned agent, by h1", join(N.D, s.h2.id, name), "AgentKnown"),
    probe("(j3)", "the name of keyed A, here, of h1", join(N.D, id, KEYED.A.name), "NameTaken"),
    probe(
      "(j3)",
      "the name of a summoned agent here, of h1",
      join(N.L, id, s.here.name),
      "NameTaken",
    ),
    probe("(j3)", "the name of keyed A2, of h2", join(N.D, id, KEYED.A2.name), "ok"),
    probe("(j3)", "the name of h2's summoned agent", join(N.D, id, s.h2.name), "ok"),
    probe("(j3)", "the name of keyed R2, whose key is out", join(N.D, id, KEYED.R2.name), "ok"),
    probe("(j3)", "the name of a summoned agent that left", join(N.D, id, s.left.name), "ok"),
    probe(
      "(j3)",
      "the name of a summoned agent whose key is out",
      join(N.D, id, s.keyOut.name),
      "ok",
    ),
    probe(
      "(j3)",
      "the name of a summoned agent whose key h2 revoked",
      join(N.D, id, s.otherOut.name),
      "ok",
    ),
    probe("(j3)", "h2's own summoned name, by h2", join(V.L2, id, s.h2.name), "NameTaken"),
    probe(
      "(j4)",
      "a grant of the id of a summoned agent here",
      grant({ id: s.here.id, name }, T),
      "AgentKnown",
    ),
    probe(
      "(j4)",
      "a grant of the id of a summoned agent that left",
      grant({ id: s.left.id, name }, T),
      "AgentKnown",
    ),
    probe(
      "(j4)",
      "a grant of the id of a summoned agent whose key is out",
      grant({ id: s.keyOut.id, name }, T),
      "AgentKnown",
    ),
    probe(
      "(j4)",
      "a grant of the name of a summoned agent here",
      grant({ id, name: s.here.name }, T),
      "NameTaken",
    ),
    probe(
      "(j4)",
      "a grant of the name of a summoned agent that left",
      grant({ id, name: s.left.name }, T),
      "ok",
    ),
    probe(
      "(j4)",
      "a grant of the name of a summoned agent whose key is out",
      grant({ id, name: s.keyOut.name }, T),
      "ok",
    ),
  ];
};

/** (g): the gates every signed change meets, for a `joined` and a `left` of the agent here, each with its reason. */
export const gateProbes = (a: AFixture & { readonly s: Summons }): ReadonlyArray<AProbe> => {
  const named = fresh(a.ctx, "gt", 0);
  const moves = (signer: number, bent?: AgentBent): ReadonlyArray<readonly [string, AgentMove]> => [
    ["joined", join(signer, named.id, named.name, bent)],
    ["left", leave(signer, a.s.here.id, bent)],
  ];

  const kinds: ReadonlyArray<readonly [string, number]> = [
    ["window", N.W],
    ["agent", N.A],
    ["computer", N.H],
    ["command", N.C],
    ["recovery", N.S],
  ];

  return [
    ...kinds.flatMap(([kind, n]) =>
      moves(n).map(([tag, move]) =>
        probe("(g)", `${tag} signed by a key of kind ${kind}`, move, "NotHuman"),
      ),
    ),
    ...moves(N.P).map(([tag, move]) => probe("(g)", `${tag} signed by P, out`, move, "KeyOut")),
    ...moves(N.Z).map(([tag, move]) =>
      probe("(g)", `${tag} signed by Z, never had`, move, "UnknownKey"),
    ),
    ...moves(N.D, "other project").map(([tag, move]) =>
      probe("(g)", `${tag} for the other project`, move, "OtherProject"),
    ),
    ...moves(N.D, "other bytes").map(([tag, move]) =>
      probe("(g)", `${tag} signed over other bytes`, move, "BadSignature"),
    ),
  ];
};

/** (l1): leaves that land, of the agent here: signed by the key that summoned it, and by another key of kind human of its human. */
export const validLeaves = (
  a: AFixture & { readonly s: Summons },
): ReadonlyArray<{ readonly note: string; readonly move: AgentMove; readonly signer: number }> => [
  { note: "by D, which summoned it", move: leave(N.D, a.s.here.id), signer: N.D },
  { note: "by L, another key of kind human of h1", move: leave(N.L, a.s.here.id), signer: N.L },
];

/** (l2), (l3) and (l4) on the agent scene: leaves refused, each with its reason, in the plan's order. */
export const leaveProbes = (a: AFixture & { readonly s: Summons }): ReadonlyArray<AProbe> => {
  const { s } = a;

  return [
    probe("(l2)", "an id never joined", leave(N.D, fresh(a.ctx, "nv", 1).id), "UnknownAgent"),
    probe("(l2)", "keyed A, in", leave(N.D, KEYED.A.id), "NotSummoned"),
    probe("(l2)", "keyed R2, out", leave(N.D, KEYED.R2.id), "NotSummoned"),
    probe("(l2)", "keyed A2 of h2, by h1", leave(N.D, KEYED.A2.id), "NotSummoned"),
    probe("(l3)", "h1's agent here, by h2's device", leave(V.L2, s.here.id), "OtherHuman"),
    probe("(l3)", "h1's agent that left, by h2's device", leave(V.L2, s.left.id), "OtherHuman"),
    probe("(l3)", "h2's agent here, by h1's device", leave(N.D, s.h2.id), "OtherHuman"),
    probe(
      "(l4)",
      "an agent that left by a left, by its summoner",
      leave(N.D, s.left.id),
      "AgentLeft",
    ),
    probe("(l4)", "an agent whose key h1 revoked", leave(N.D, s.keyOut.id), "AgentLeft"),
    probe("(l4)", "an agent whose key h2 revoked", leave(N.L, s.otherOut.id), "AgentLeft"),
  ];
};

/** The (b) bodies: each is no one text of a change, and each is signed validly by D. */
export const badBodies = (
  ctx: Ctx,
  id: AgentId,
  name: AgentName,
): ReadonlyArray<{ readonly note: string; readonly body: string }> => {
  const project = ctx.project;
  const line = (fields: unknown) => `${JSON.stringify(fields)}\n`;

  return [
    { note: "a joined with no name", body: line({ _tag: "joined", project, agent: { id } }) },
    {
      note: "a joined with an extra key field",
      body: line({ _tag: "joined", project, agent: { id, name }, key: "x" }),
    },
    {
      note: "a joined's agent with an extra key field",
      body: line({ _tag: "joined", project, agent: { id, name, key: "x" } }),
    },
    {
      note: "a joined with a parent",
      body: line({ _tag: "joined", project, agent: { id, name }, parent: id }),
    },
    {
      note: "a joined with spaces",
      body: `${JSON.stringify({ _tag: "joined", project, agent: { id, name } }, null, 1)}\n`,
    },
    {
      note: "a joined with the name before the id",
      body: line({ _tag: "joined", project, agent: { name, id } }),
    },
    {
      note: "a joined with the agent before the project",
      body: line({ _tag: "joined", agent: { id, name }, project }),
    },
    {
      note: "a joined with no line feed",
      body: JSON.stringify({ _tag: "joined", project, agent: { id, name } }),
    },
    {
      note: "a left whose agent is a struct",
      body: line({ _tag: "left", project, agent: { id, name } }),
    },
    {
      note: "a left with the agent before the project",
      body: line({ _tag: "left", agent: id, project }),
    },
    {
      note: "a left with an extra key",
      body: line({ _tag: "left", project, agent: id, extra: "x" }),
    },
  ];
};

// ---- the walker: it reads the state it folds, and picks the next move from what is possible there

/** One step of a walk: the move, its signed value and its verdict. */
interface WStep {
  readonly move: WMove;
  readonly verdict: Verdict;
  /** Whether the move is a revoke that lands and takes a summoned agent out with its key. */
  readonly takesOut: boolean;
}

/** The next move at a state: a `joined`, a `left`, a grant of kind agent or human, or a revoke, each drawn so ids, names and signers meet. */
const nextWMove = (
  ctx: Ctx,
  state: AState,
  freshKey: number,
  next: (limit: number) => number,
): WMove => {
  const live = state.model.rows.filter((row) => row.out === undefined);
  const humans = live.filter((row) => row.kind === "human");
  const signer =
    next(8) === 0 ? (nth(state.model.rows, next)?.n ?? N.D) : (nth(humans, next)?.n ?? N.D);
  const id = nth(state.agents, next)?.id;
  const drawnId =
    next(3) === 0 && id !== undefined ? id : (nth(ctx.agentIds, next) ?? AgentId.make("w"));
  const drawnName = nth(ctx.agentNames, next) ?? AgentName.make("w");
  const roll = next(11);

  if (roll < 4) {
    return join(signer, drawnId, drawnName);
  }

  if (roll < 7) {
    // Most leaves name a summoned agent that is here and are signed by a key of kind human of its own human, so a leave lands often; the rest are drawn.
    const here = nth(
      state.agents.filter((agent) => agent._ === "summoned" && hereIn(state, agent)),
      next,
    );
    const own =
      here === undefined
        ? undefined
        : nth(
            humans.filter((row) => row.human === here.human),
            next,
          )?.n;

    return here === undefined || own === undefined || next(3) === 0
      ? leave(signer, next(4) === 0 ? drawnId : (id ?? drawnId))
      : leave(own, here.id);
  }

  if (roll === 7) {
    return {
      _: "grant",
      signer,
      target: freshKey,
      kind: "agent",
      agent: { id: drawnId, name: drawnName },
    };
  }

  if (roll === 8) {
    return { _: "grant", signer, target: freshKey, kind: "human" };
  }

  // Most revokes take out a key that summoned an agent here, so a summoned agent often leaves with its key.
  const summoner = nth(
    state.agents.flatMap((agent) =>
      agent._ === "summoned" && hereIn(state, agent) && agent.summonedBy !== signer
        ? [agent.summonedBy]
        : [],
    ),
    next,
  );
  const targets = live.filter((row) => row.n !== signer && row.kind !== "recovery");

  return {
    _: "revoke",
    signer,
    target: summoner !== undefined && next(3) !== 0 ? summoner : (nth(targets, next)?.n ?? signer),
  };
};

/**
 * Every tenth step, from what is possible at the state, a move of each class the walk must reach: at 1 and 6 a `joined` of a fresh id and name; at 3 a
 * `left` of a summoned agent that is here, by a key of kind human of its own human; at 7 a revoke of the key that summoned the newest agent here; at 9 a
 * `joined` of a fresh id with the name of an agent here, by a key of kind human of that agent's own human. None when nothing fits.
 */
const keyMove = (
  ctx: Ctx,
  state: AState,
  index: number,
  next: (limit: number) => number,
): WMove | undefined => {
  const humans = state.model.rows.filter((row) => row.out === undefined && row.kind === "human");
  const here = state.agents.filter((agent) => agent._ === "summoned" && hereIn(state, agent));

  switch (index % 10) {
    case 1:
    case 6: {
      const signer = nth(humans, next)?.n;
      const named = fresh(ctx, `w${index}-`, index);

      return signer === undefined ? undefined : join(signer, named.id, named.name);
    }
    case 3: {
      const agent = nth(here, next);
      const signer =
        agent === undefined
          ? undefined
          : nth(
              humans.filter((row) => row.human === agent.human),
              next,
            )?.n;

      return agent === undefined || signer === undefined ? undefined : leave(signer, agent.id);
    }
    case 7: {
      const agent = here.at(-1);
      const target = agent?._ === "summoned" ? agent.summonedBy : undefined;
      const signer = nth(
        humans.filter((row) => row.n !== target),
        next,
      )?.n;

      return target === undefined || signer === undefined
        ? undefined
        : { _: "revoke", signer, target };
    }
    case 9: {
      // A fresh id with the name of an agent here, keyed or summoned, signed by a key of kind human of that agent's own human: the names meet.
      const agent = nth(
        state.agents.filter((each) => hereIn(state, each)),
        next,
      );
      const signer =
        agent === undefined
          ? undefined
          : nth(
              humans.filter((row) => row.human === agent.human),
              next,
            )?.n;

      return agent === undefined || signer === undefined
        ? undefined
        : join(signer, fresh(ctx, `t${index}-`, index).id, agent.name);
    }
    default:
      return undefined;
  }
};

/** A walk of `length` moves on the invite fixture of a scene: the fixture, and each step with the answer it must get. */
export const walkFor = (
  scene: Scene,
  length: number,
): { readonly a: AFixture; readonly steps: ReadonlyArray<WStep> } => {
  const a = fromInvite(inviteFixture(scene, (scene.picks[0] ?? 0) * 1000));
  const next = numbers(scene.picks.slice(1));
  const steps: Array<WStep> = [];
  let state = a.state;

  for (let index = 0; index < length; index++) {
    const move =
      keyMove(a.ctx, state, index, next) ?? nextWMove(a.ctx, state, G.FRESH + index, next);
    const verdict = judgeW(state, move, a.at);
    const after = verdict._ === "ok" ? verdict.state : state;
    const takesOut =
      move._ === "revoke" &&
      state.agents.some(
        (agent, index) =>
          agent._ === "summoned" &&
          hereIn(state, agent) &&
          !hereIn(after, after.agents[index] ?? agent),
      );
    steps.push({ move, verdict, takesOut });
    state = verdict._ === "ok" ? verdict.state : state;
  }

  return { a, steps };
};

/** The humans of the invite fixture that hold keys: h1 and h2. */
export const HUMANS = [H.h1, H.h2] as const;

// ---- the ways out that are not a revoke on the agent scene: a start-over and a recovery

/** The answer a project gives to any move of this file at a time. */
export const tryOn = (project: Project, ctx: Ctx, move: WMove, at: number): string =>
  answer(project.apply(kept(signedW(ctx, move), at)));

/** (l4): h2 starts over on the agent scene, by h1's device: h2's summoned agent has left. Answers the project and h2's new key of kind human. */
export const startedOver = (
  a: AFixture & { readonly s: Summons },
): { readonly project: Project; readonly key: number } => {
  const { before, S, at } = startOverScene({
    ctx: a.ctx,
    project: a.project,
    model: a.state.model,
    signed: a.signed,
    t0: a.at - 10_000,
  });
  const granted = before.project.apply(
    kept(signedAny(a.ctx, inviteGrant(N.D, S.key, S.invite)), at),
  );

  if (Result.isFailure(granted)) {
    throw new Error(`the start-over was refused: ${granted.failure.reason}`);
  }

  return { project: granted.success, key: S.key };
};

/** (l4): on the recovery scene, h1's device D summons an agent, then h1 recovers with its sheet. Answers the project, the agent, and h1's new device. */
export const recovered = (
  scene: Scene,
  at: number,
): {
  readonly ctx: Ctx;
  readonly project: Project;
  readonly agent: Named;
  readonly device: number;
} => {
  const r = recoveryScene(scene, at);
  const agent = fresh(r.ctx, "rc", 0);
  const joined = r.project.apply(kept(signedW(r.ctx, join(R.D, agent.id, agent.name)), at));

  if (Result.isFailure(joined)) {
    throw new Error(`the summon was refused: ${joined.failure.reason}`);
  }

  const device = R.FRESH;
  const back = joined.success.apply(
    kept(signedR(r.ctx, added(R.S, device, device + 1, joined.success.revision)), at),
  );

  if (Result.isFailure(back)) {
    throw new Error(`the recovery was refused: ${back.failure.reason}`);
  }

  return { ctx: r.ctx, project: back.success, agent, device };
};
