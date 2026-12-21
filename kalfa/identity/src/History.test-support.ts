// What the laws of `@kalfa/identity` share about histories: the scene a law draws once, the exact text of each change written by this file, the moves a
// history makes, a small model of what a project must answer, the walker that reads the model it folds, the project fixture the class laws probe, and the
// sign flows a leak law watches. Every generator is an Effect `Arbitrary`, so the package needs no `fast-check`.
//
// The model here is a plain list of keys and an `if` for each reason the plan lists, written from the plan's check order, not from the product. A body is
// bent here with `JSON.stringify` in the schema's field order, so a law that signs a malformed body never leans on the product's own `read`. Each row names
// its human by number (0 is the created human), and the model holds the humans and the invites too: `Invite.test-support.ts` judges the invite moves, and
// `judge` here counts their keys as used.
import { Arbitrary, Option, Result, Schema } from "effect";

import * as Change from "./Change.ts";
import type { ChangeRefused, Reason } from "./Errors.ts";
import * as Ids from "./Ids.ts";
import { Kept } from "./Kept.ts";
import { type Agent, type Key, type Kind, type OwnKind, Origin, State } from "./Key.ts";
import { between, bytes, idText, makePair, type Pair, utf8 } from "./Keys.test-support.ts";
import { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";

/** What an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

/** The key of each number, made once from a drawn salt: two numbers never give one key. */
type World = (n: number) => Pair;

const makeWorld = (salt: Uint8Array): World => {
  const made = new Map<number, Pair>();

  return (n) => {
    const known = made.get(n);

    if (known !== undefined) {
      return known;
    }

    const seed = Uint8Array.from(salt);
    seed[0] = n % 256;
    seed[1] = Math.floor(n / 256) % 256;

    const pair = makePair(seed);
    made.set(n, pair);

    return pair;
  };
};

// ---- the scene: what every law draws once

/** What a law draws once: a salt for its keys, two project ids, a human id, the numbers a walker picks its moves from, and the few agent ids and names its agent grants
 * pick from, so two grants often name one id or one name. */
export const sceneTexture = Arbitrary.all({
  salt: bytes(32),
  project: idText(0, 30),
  other: idText(0, 30),
  human: idText(0, 30),
  picks: Arbitrary.array(between(0, 1_000_000), { minLength: 300, maxLength: 300 }),
  agentIds: Arbitrary.array(Arbitrary.schema(Ids.AgentId), { minLength: 3, maxLength: 3 }),
  agentNames: Arbitrary.array(Arbitrary.schema(Ids.AgentName), { minLength: 3, maxLength: 3 }),
});

export type Scene = Drawn<typeof sceneTexture>;

/** The agent ids and names of a scene no draw made: three of each, so agent grants still meet. */
export const fixedAgents = {
  agentIds: ["a1", "a2", "a3"].map((id) => Ids.AgentId.make(id)),
  agentNames: ["lead", "scout", "lead-2"].map((name) => Ids.AgentName.make(name)),
};

/** A scene no draw made, for a law that is a scenario: every key comes from `byte` repeated. */
export const fixedScene = (byte: number): Scene => ({
  salt: new Uint8Array(32).fill(byte),
  project: "",
  other: "",
  human: "",
  picks: [0],
  ...fixedAgents,
});

/** The ids and keys of one scene. The two project ids start with different letters, so they never meet. */
export interface Ctx {
  readonly world: World;
  readonly project: Ids.ProjectId;
  readonly other: Ids.ProjectId;
  readonly human: Ids.HumanId;
  readonly agentIds: ReadonlyArray<Ids.AgentId>;
  readonly agentNames: ReadonlyArray<Ids.AgentName>;
}

/** The id of a human by its number: 0 is the scene's created human, and each other number names one more. */
export const humanId = (ctx: Ctx, h: number): Ids.HumanId =>
  h === 0 ? ctx.human : Ids.HumanId.make(`${ctx.human}-${h}`);

/** A signed value as the membership log keeps it, at a time: 0 unless a law needs another. */
export const kept = (signed: Signed.Signed, keptAt = 0): Kept => new Kept({ signed, keptAt });

export const contextFor = (scene: Scene): Ctx => ({
  world: makeWorld(scene.salt),
  project: Schema.decodeSync(Ids.ProjectId)(`p${scene.project}`),
  other: Schema.decodeSync(Ids.ProjectId)(`q${scene.other}`),
  human: Schema.decodeSync(Ids.HumanId)(`h${scene.human}`),
  agentIds: scene.agentIds,
  agentNames: scene.agentNames,
});

// ---- bodies: the exact text of a change, written by this file

export type GrantKind = "human" | "window" | "agent" | "computer" | "command";

export const GRANT_KINDS: ReadonlyArray<GrantKind> = [
  "human",
  "window",
  "agent",
  "computer",
  "command",
];

const CLIENT_KINDS: ReadonlyArray<Kind> = ["window", "agent", "computer", "command"];

/** The ways a body can be a change and not its one text. */
export const FORMS = [
  "a space added",
  "keys in another order",
  "an extra key",
  "no line feed",
  "two line feeds",
  "a CRLF",
] as const;

type Form = (typeof FORMS)[number];

/** The fields of a change as written, read back from its text, so a body can be bent without a hand-written tag. */
const fieldsFrom = (change: Change.Change): Readonly<Record<string, unknown>> =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))(
    Change.text(change),
  );

/** The same change, written as a body that is not its one text. */
export const formed = (change: Change.Change, form: Form): string => {
  const fields = fieldsFrom(change);
  const compact = JSON.stringify(fields);

  switch (form) {
    case "a space added":
      return `${compact.replace(",", ", ")}\n`;
    case "keys in another order":
      return `${JSON.stringify(Object.fromEntries(Object.entries(fields).toReversed()))}\n`;
    case "an extra key":
      return `${JSON.stringify({ ...fields, extra: "x" })}\n`;
    case "no line feed":
      return compact;
    case "two line feeds":
      return `${compact}\n\n`;
    case "a CRLF":
      return `${compact}\r\n`;
  }
};

/** A granted change's text with another kind written in, so a kind no grant takes has the one text of a change in every other way. */
export const withKind = (change: Change.Change, kind: string): string =>
  `${JSON.stringify({ ...fieldsFrom(change), kind })}\n`;

/** A created change: the device and the sheet are keys of the world. */
export const created = (ctx: Ctx, device: number, sheet: number): Change.Change =>
  Change.Created.make({
    project: ctx.project,
    human: ctx.human,
    device: ctx.world(device).key,
    sheet: ctx.world(sheet).key,
  });

/** The agent a grant of kind `agent` names. */
export interface Named {
  readonly id: Ids.AgentId;
  readonly name: Ids.AgentName;
}

/** The agent a grant of a number names when the move names none: its id and name come from the number, so two numbers never share one. */
export const agentFor = (target: number): Named => ({
  id: Ids.AgentId.make(`a${target}`),
  name: Ids.AgentName.make(`n${target}`),
});

/**
 * A grant of the key of a number, in the project given or the scene's. A grant of kind `agent` names the agent given, or the number's own; no other kind
 * names one.
 */
export const granted = (
  ctx: Ctx,
  target: number,
  kind: GrantKind,
  project: Ids.ProjectId = ctx.project,
  agent: Named = agentFor(target),
): Change.Change =>
  kind === "agent"
    ? Change.Granted.make({
        project,
        key: ctx.world(target).key,
        kind,
        agent: { id: agent.id, name: agent.name },
      })
    : Change.Granted.make({ project, key: ctx.world(target).key, kind });

/** (n4): a grant's text whose agent field does not fit its kind: an agent's grant with no agent, or a window's grant that names one. Both are validly written. */
export const misnamed = (
  ctx: Ctx,
  target: number,
): ReadonlyArray<{ readonly id: string; readonly body: string }> => {
  const agent = agentFor(target);

  return [
    { id: "kind agent with no agent", body: withKind(granted(ctx, target, "window"), "agent") },
    {
      id: "kind window with an agent",
      body: `${JSON.stringify({ ...fieldsFrom(granted(ctx, target, "window")), agent: { id: agent.id, name: agent.name } })}\n`,
    },
  ];
};

/** A revoke of the key of a number. */
export const revoked = (ctx: Ctx, target: number): Change.Change =>
  Change.Revoked.make({ project: ctx.project, key: ctx.world(target).key });

/** A signed value from its parts, as a caller past the types may make it: the text is signed as it is, and the envelope names the key it names. */
export const signText = (body: string, signer: Pair, envelope: Pair = signer): Signed.Signed =>
  new Signed.Signed({ key: envelope.key, body, signature: signer.signBytes(utf8(body)) });

/** The changes one scene can write, one of each tag and each kind, with the first key of the world as the one that signs. */
export const changesFor = (scene: Scene): ReadonlyArray<Change.Change> => {
  const ctx = contextFor(scene);

  return [
    created(ctx, 0, 1),
    ...GRANT_KINDS.map((kind, index) => granted(ctx, 10 + index, kind)),
    revoked(ctx, 20),
  ];
};

// ---- moves: what a history does, and what a project must answer

/** One move of a history. Each is one signed value. */
export type Move =
  | {
      readonly _: "grant";
      readonly signer: number;
      readonly target: number;
      readonly kind: GrantKind;
      /** The agent a grant of kind `agent` names; with none, the target's own (`agentFor`). */
      readonly agent?: Named;
    }
  | { readonly _: "revoke"; readonly signer: number; readonly target: number }
  | { readonly _: "created"; readonly signer: number }
  | { readonly _: "other"; readonly signer: number; readonly target: number }
  | { readonly _: "form"; readonly signer: number; readonly target: number; readonly form: Form }
  | {
      readonly _: "kind";
      readonly signer: number;
      readonly target: number;
      readonly kind: "passkey" | "recovery";
    }
  | { readonly _: "swapped"; readonly signer: number; readonly target: number }
  | {
      readonly _: "forged";
      readonly envelope: number;
      readonly signedBy: number;
      readonly target: number;
    };

/** The agent a grant move names. */
const agentOf = (move: { readonly target: number; readonly agent?: Named }): Named =>
  move.agent ?? agentFor(move.target);

/** The signed value of a move. */
export const signedMove = (ctx: Ctx, move: Move): Signed.Signed => {
  const pair = (n: number) => ctx.world(n);
  const body = (change: Change.Change) => Change.text(change);

  switch (move._) {
    case "grant":
      return signText(
        body(granted(ctx, move.target, move.kind, ctx.project, agentOf(move))),
        pair(move.signer),
      );
    case "revoke":
      return signText(body(revoked(ctx, move.target)), pair(move.signer));
    case "created":
      return signText(body(created(ctx, move.signer, move.signer + 1)), pair(move.signer));
    case "other":
      return signText(body(granted(ctx, move.target, "window", ctx.other)), pair(move.signer));
    case "form":
      return signText(formed(granted(ctx, move.target, "window"), move.form), pair(move.signer));
    case "kind":
      return signText(withKind(granted(ctx, move.target, "window"), move.kind), pair(move.signer));
    case "swapped":
      // The signature is the signer's over another change, and the envelope and the body are the grant's.
      return new Signed.Signed({
        key: pair(move.signer).key,
        body: body(granted(ctx, move.target, "window")),
        signature: pair(move.signer).signBytes(utf8(body(revoked(ctx, move.target)))),
      });
    case "forged":
      return signText(
        body(granted(ctx, move.target, "window")),
        pair(move.signedBy),
        pair(move.envelope),
      );
  }
};

// ---- the model: a plain list of keys

/**
 * Why a key of the model is out: a revoke (who signed it and the key it named), its human starting over (who granted the new key, and the invite), its human
 * recovering with a sheet, a sheet spent on a device, a sheet a new one replaced (who signed, and the new sheet), or a client key rotated to the next key.
 * Recovered, spent and replaced are `Recovery.test-support.ts`'s; rotated is `Rotate.test-support.ts`'s.
 */
type Out =
  | { readonly revokedBy: number; readonly revokedKey: number }
  | { readonly startedOverBy: number; readonly invite: number }
  | { readonly recovered: number }
  | { readonly spent: number }
  | { readonly replacedBy: number; readonly sheet: number }
  | { readonly rotated: number };

/**
 * One key of the model: its number in the world, its kind, its human's number, who granted it (`undefined` for a key that came with the project or by an
 * `added`), the key whose `added` let it in, why it is out (`undefined` while it is in), and for a key of kind `agent` the agent its grant named.
 */
export interface Row {
  readonly n: number;
  readonly kind: Kind;
  readonly human: number;
  readonly grantedBy: number | undefined;
  readonly addedBy?: number;
  readonly out: Out | undefined;
  readonly agent?: Named;
}

/** What an invite of the model brings. */
export type BringsRow =
  | { readonly _: "newHuman" }
  | { readonly _: "sameHuman" }
  | { readonly _: "ownKey"; readonly kind: OwnKind };

/** Where an invite of the model stands: the key that accepted it, its kind, the sheet it carried, and who granted it. */
type InviteStateRow =
  | { readonly _: "open" }
  | {
      readonly _: "accepted";
      readonly key: number;
      readonly kind: OwnKind;
      readonly sheet: number | undefined;
    }
  | {
      readonly _: "granted";
      readonly key: number;
      readonly kind: OwnKind;
      readonly sheet: number | undefined;
      readonly grantedBy: number;
    };

/** An invite of the model: the number of its key, the human's number, what it brings, who made it, when, and where it stands. */
export interface InviteRow {
  readonly n: number;
  readonly human: number;
  readonly brings: BringsRow;
  readonly invitedBy: number;
  readonly invitedAt: number;
  readonly state: InviteStateRow;
}

/** One join of a human of the model. */
type JoinRow =
  | { readonly _: "created" }
  | {
      readonly _: "invited";
      readonly invite: number;
      readonly invitedBy: number;
      readonly grantedBy: number;
    };

/** A human of the model: its number, and how it joined, oldest first. */
interface HumanRow {
  readonly h: number;
  readonly joins: ReadonlyArray<JoinRow>;
}

export interface Model {
  readonly rows: ReadonlyArray<Row>;
  readonly humans: ReadonlyArray<HumanRow>;
  readonly invites: ReadonlyArray<InviteRow>;
}

/** The model of a project that was just created by key 0 and sheet 1, for human 0. */
export const modelCreated: Model = {
  rows: [
    { n: 0, kind: "human", human: 0, grantedBy: undefined, out: undefined },
    { n: 1, kind: "recovery", human: 0, grantedBy: undefined, out: undefined },
  ],
  humans: [{ h: 0, joins: [{ _: "created" }] }],
  invites: [],
};

/**
 * Whether a key number was ever used in a model: a key, in or out, an invite's key, or a key or sheet that accepted an invite. One public key has one use.
 */
export const usedIn = (model: Model, n: number): boolean =>
  model.rows.some((row) => row.n === n) ||
  model.invites.some(
    (invite) =>
      invite.n === n ||
      (invite.state._ !== "open" && (invite.state.key === n || invite.state.sheet === n)),
  );

type Verdict =
  | { readonly _: "ok"; readonly model: Model }
  | { readonly _: "refused"; readonly reason: Reason };

const refused = (reason: Reason): Verdict => ({ _: "refused", reason });

/** What a project must answer to a move, and the model it is then. The checks are the plan's, in its order. */
export const judge = (model: Model, move: Move): Verdict => {
  const at = (n: number) => model.rows.find((row) => row.n === n);
  const signer = at(move._ === "forged" ? move.envelope : move.signer);

  if (signer === undefined) {
    return refused("UnknownKey");
  }

  if (signer.out !== undefined) {
    return refused("KeyOut");
  }

  switch (move._) {
    case "swapped":
    case "forged":
      return refused("BadSignature");
    case "form":
    case "kind":
      return refused("NotAChange");
    case "other":
      return refused("OtherProject");
    case "created":
      return refused("AlreadyCreated");
    default:
      break;
  }

  if (signer.kind !== "human") {
    return refused("NotHuman");
  }

  if (move._ === "grant") {
    if (usedIn(model, move.target)) {
      return refused("KeyKnown");
    }

    const row: Row = {
      n: move.target,
      kind: move.kind,
      human: signer.human,
      grantedBy: signer.n,
      out: undefined,
    };

    if (move.kind !== "agent") {
      return { _: "ok", model: { ...model, rows: [...model.rows, row] } };
    }

    // An agent's id is never used again, whether its key is in or out; its name is free once its key is out, and unique among its own human's agents.
    const agent = agentOf(move);

    if (model.rows.some((each) => each.agent?.id === agent.id)) {
      return refused("AgentKnown");
    }

    if (
      model.rows.some(
        (each) =>
          each.out === undefined && each.human === signer.human && each.agent?.name === agent.name,
      )
    ) {
      return refused("NameTaken");
    }

    return { _: "ok", model: { ...model, rows: [...model.rows, { ...row, agent }] } };
  }

  const target = at(move.target);

  if (target === undefined || target.out !== undefined) {
    return refused("NotIn");
  }

  if (target.n === signer.n) {
    return refused("SelfRevoke");
  }

  if (target.kind === "recovery") {
    return refused("SheetNotRevoked");
  }

  const out = { revokedBy: signer.n, revokedKey: target.n };

  return {
    _: "ok",
    model: {
      ...model,
      rows: model.rows.map((row) =>
        row.n === target.n ||
        (row.out === undefined && CLIENT_KINDS.includes(row.kind) && row.grantedBy === target.n)
          ? { ...row, out }
          : row,
      ),
    },
  };
};

/** The state a key of a model must have. */
const stateFor = (ctx: Ctx, out: Out | undefined): State => {
  if (out === undefined) {
    return State.cases.in.make({});
  }

  const key = (n: number) => ctx.world(n).key;

  if ("invite" in out) {
    return State.cases.startedOver.make({
      startedOverBy: key(out.startedOverBy),
      invite: key(out.invite),
    });
  }

  if ("recovered" in out) {
    return State.cases.recovered.make({ sheet: key(out.recovered) });
  }

  if ("spent" in out) {
    return State.cases.spent.make({ device: key(out.spent) });
  }

  if ("replacedBy" in out) {
    return State.cases.replaced.make({ replacedBy: key(out.replacedBy), sheet: key(out.sheet) });
  }

  if ("rotated" in out) {
    return State.cases.rotated.make({ next: key(out.rotated) });
  }

  return State.cases.out.make({ revokedBy: key(out.revokedBy), revokedKey: key(out.revokedKey) });
};

/** The keys a project must hold for a model, in the order they came. */
export const keysFor = (ctx: Ctx, model: Model): ReadonlyArray<Key> =>
  model.rows.map((row): Key => ({
    id: ctx.world(row.n).key,
    kind: row.kind,
    human: humanId(ctx, row.human),
    origin:
      row.addedBy !== undefined
        ? Origin.cases.added.make({ addedBy: ctx.world(row.addedBy).key })
        : row.grantedBy === undefined
          ? Origin.cases.created.make({})
          : Origin.cases.granted.make({ grantedBy: ctx.world(row.grantedBy).key }),
    state: stateFor(ctx, row.out),
  }));

/** An agent's four fields every case has: its id, its name, its human and its key, if any. What the keyed-agent laws compare. */
export type AgentHeld = Pick<Agent, "id" | "name" | "human" | "key">;

/** The agents a project must hold for a model, in the order they came: one for each key of kind `agent`, with its key and its human. */
export const agentsFor = (ctx: Ctx, model: Model): ReadonlyArray<AgentHeld> =>
  model.rows.flatMap((row): ReadonlyArray<AgentHeld> =>
    row.agent === undefined
      ? []
      : [
          {
            id: row.agent.id,
            name: row.agent.name,
            human: humanId(ctx, row.human),
            key: Option.some(ctx.world(row.n).key),
          },
        ],
  );

/** The agents a project holds, as plain data: what a law compares with `agentsFor`. */
export const agentsHeld = (project: Project): ReadonlyArray<AgentHeld> =>
  project.agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    human: agent.human,
    key: agent.key,
  }));

/** The keys a project holds, as plain data: what a law compares with `keysFor`. */
export const keysHeld = (project: Project): ReadonlyArray<Key> =>
  project.keys.map((key) => ({
    id: key.id,
    kind: key.kind,
    human: key.human,
    origin: key.origin,
    state: key.state,
  }));

/** The first signed value of a scene: key 0 creates the project, with key 1 as its sheet. */
export const createdSigned = (ctx: Ctx): Signed.Signed =>
  signText(Change.text(created(ctx, 0, 1)), ctx.world(0));

/** The project of a scene's `created`, or a failure the law reports. */
export const startProject = (ctx: Ctx): Project => {
  const started = Project.created(createdSigned(ctx));

  if (Result.isFailure(started)) {
    throw new Error(`the created change was refused: ${started.failure.reason}`);
  }

  return started.success;
};

/** The reason of a refusal, or `ok`. */
export const answer = (result: Result.Result<Project, ChangeRefused>): string =>
  Result.isSuccess(result) ? "ok" : result.failure.reason;

// ---- the walker: it reads the model it folds, and picks the next move from what is possible there

interface Step {
  readonly move: Move;
  readonly signed: Signed.Signed;
  readonly verdict: Verdict;
}

/** A source of numbers: each call gives a whole number below `limit`, from the scene's drawn numbers. */
export const numbers = (picks: ReadonlyArray<number>) => {
  let index = 0;

  return (limit: number): number => {
    const picked = picks[index % picks.length] ?? 0;
    index += 1;

    return picked % limit;
  };
};

export const nth = <A>(list: ReadonlyArray<A>, next: (limit: number) => number): A | undefined =>
  list.length === 0 ? undefined : list[next(list.length)];

/** The next move at a model: a move that is valid most of the time, and one of each way to be wrong the rest. */
export const nextMove = (ctx: Ctx, model: Model, next: (limit: number) => number): Move => {
  const fresh = Math.max(...model.rows.map((row) => row.n)) + 1;
  const live = model.rows.filter((row) => row.out === undefined);
  const humans = live.filter((row) => row.kind === "human");
  const human = nth(humans, next)?.n ?? 0;
  const roll = next(26);
  const kind = GRANT_KINDS[next(GRANT_KINDS.length)] ?? "window";
  const stranger = 5000 + next(50);
  // An agent grant picks its id and name from the scene's few, so ids and names meet often.
  const drawn: Named = {
    id: nth(ctx.agentIds, next) ?? agentFor(fresh).id,
    name: nth(ctx.agentNames, next) ?? agentFor(fresh).name,
  };
  const agents = model.rows.flatMap((row) => (row.agent === undefined ? [] : [row.agent]));

  if (roll < 7) {
    return kind === "agent"
      ? { _: "grant", signer: human, target: fresh, kind, agent: drawn }
      : { _: "grant", signer: human, target: fresh, kind };
  }

  // (n1) to (n3): an agent grant that names an agent the project has had, by its id, its name or both, whether that agent's key is in or out.
  if (roll >= 24) {
    const old = nth(agents, next);
    const agent: Named =
      old === undefined
        ? drawn
        : roll === 24
          ? { id: old.id, name: next(2) === 0 ? old.name : drawn.name }
          : { id: drawn.id, name: old.name };

    return { _: "grant", signer: human, target: fresh, kind: "agent", agent };
  }

  if (roll < 12) {
    const targets = live.filter((row) => row.n !== human && row.kind !== "recovery");
    const target = nth(targets, next)?.n ?? human;

    return { _: "revoke", signer: human, target };
  }

  switch (roll) {
    case 12: {
      // A key the project has had; an agent grant of one names an agent the project has had too, so KeyKnown is checked before the agent's rules.
      const target = nth(model.rows, next)?.n ?? 0;

      return kind === "agent"
        ? { _: "grant", signer: human, target, kind, agent: nth(agents, next) ?? drawn }
        : { _: "grant", signer: human, target, kind };
    }
    case 13:
      return { _: "revoke", signer: human, target: stranger };
    case 14:
      return {
        _: "revoke",
        signer: human,
        target:
          nth(
            model.rows.filter((row) => row.out !== undefined),
            next,
          )?.n ?? stranger,
      };
    case 15:
      return { _: "revoke", signer: human, target: human };
    case 16:
      return { _: "revoke", signer: human, target: 1 };
    case 17:
      return {
        _: "grant",
        signer:
          nth(
            live.filter((row) => row.kind !== "human"),
            next,
          )?.n ?? stranger,
        target: fresh,
        kind,
      };
    case 18:
      return { _: "grant", signer: stranger, target: fresh, kind };
    case 19:
      return {
        _: "grant",
        signer:
          nth(
            model.rows.filter((row) => row.out !== undefined),
            next,
          )?.n ?? stranger,
        target: fresh,
        kind,
      };
    case 20:
      return {
        _: "form",
        signer: human,
        target: fresh,
        form: FORMS[next(FORMS.length)] ?? FORMS[0],
      };
    case 21:
      return {
        _: "kind",
        signer: human,
        target: fresh,
        kind: next(2) === 0 ? "passkey" : "recovery",
      };
    case 22: {
      const other = nth(
        live.filter((row) => row.n !== human),
        next,
      )?.n;

      return other === undefined || next(2) === 0
        ? { _: "swapped", signer: human, target: fresh }
        : { _: "forged", envelope: human, signedBy: other, target: fresh };
    }

    default:
      return next(2) === 0
        ? { _: "other", signer: human, target: fresh }
        : { _: "created", signer: human };
  }
};

/** A history: a project that was created, and 1 to 40 moves, each valid or not, with the answer each must get. */
export const historyFor = (
  scene: Scene,
): { readonly ctx: Ctx; readonly steps: ReadonlyArray<Step> } => {
  const ctx = contextFor(scene);
  const next = numbers(scene.picks);
  const length = 1 + next(40);
  const steps: Array<Step> = [];
  let model = modelCreated;

  for (let index = 0; index < length; index++) {
    const move = nextMove(ctx, model, next);
    const verdict = judge(model, move);
    steps.push({ move, signed: signedMove(ctx, move), verdict });
    model = verdict._ === "ok" ? verdict.model : model;
  }

  return { ctx, steps };
};

/** The model after a history. */
export const modelAfter = (steps: ReadonlyArray<Step>): Model =>
  steps.reduce(
    (model, step) => (step.verdict._ === "ok" ? step.verdict.model : model),
    modelCreated,
  );

// ---- the fixture: a project with a key of each kind, in and out, for the laws that name a class

/** The numbers of the fixture's keys. Each human key is granted by D or L, and each client key by a human key. */
export const N = {
  /** The device that created the project, of kind human. */
  D: 0,
  /** The sheet, of kind recovery. */
  S: 1,
  /** A second human key, granted by D. */
  L: 2,
  W: 3,
  A: 4,
  H: 5,
  C: 6,
  X: 7,
  /** A human key granted by D, who lets in a window key and a human key. */
  P: 8,
  PW: 9,
  Y: 10,
  /** A human key granted by D, who lets in one key of each client kind. */
  R: 11,
  R1: 12,
  R2: 13,
  R3: 14,
  R4: 15,
  /** A window key granted by D, who lets in nothing. */
  Q: 16,
  /** A key the project never had. */
  Z: 100,
} as const;

const grant = (signer: number, target: number, kind: GrantKind): Move => ({
  _: "grant",
  signer,
  target,
  kind,
});

/** The moves that build the fixture: every key in. */
const GRANTS: ReadonlyArray<Move> = [
  grant(N.D, N.L, "human"),
  grant(N.D, N.W, "window"),
  grant(N.L, N.A, "agent"),
  grant(N.D, N.H, "computer"),
  grant(N.L, N.C, "command"),
  grant(N.D, N.X, "window"),
  grant(N.D, N.P, "human"),
  grant(N.P, N.PW, "window"),
  grant(N.P, N.Y, "human"),
  grant(N.D, N.R, "human"),
  grant(N.R, N.R1, "window"),
  grant(N.R, N.R2, "agent"),
  grant(N.R, N.R3, "computer"),
  grant(N.R, N.R4, "command"),
  grant(N.D, N.Q, "window"),
];

const revoke = (signer: number, target: number): Move => ({ _: "revoke", signer, target });

/** The moves that follow: P goes out with the window key it let in, R with each client key it let in, and Q alone. */
const REVOKES: ReadonlyArray<Move> = [revoke(N.L, N.P), revoke(N.L, N.R), revoke(N.D, N.Q)];

/** A project a law probes: the project, the model it must match, and every value signed on the way. */
export interface Fixture {
  readonly ctx: Ctx;
  readonly project: Project;
  readonly model: Model;
  readonly signed: ReadonlyArray<Signed.Signed>;
}

/** Folds moves into a project and its model, and fails the law at once if either does not take a move that the model takes. */
export const fold = (ctx: Ctx, from: Fixture | undefined, moves: ReadonlyArray<Move>): Fixture => {
  const start = from ?? {
    ctx,
    project: startProject(ctx),
    model: modelCreated,
    signed: [createdSigned(ctx)],
  };

  return moves.reduce((fixture, move): Fixture => {
    const verdict = judge(fixture.model, move);
    const signed = signedMove(ctx, move);
    const applied = fixture.project.apply(kept(signed));

    if (verdict._ !== "ok" || Result.isFailure(applied)) {
      throw new Error(
        `a fixture move was not taken: ${JSON.stringify(move)} gave ${answer(applied)} and the model ${verdict._ === "ok" ? "ok" : verdict.reason}`,
      );
    }

    return {
      ctx,
      project: applied.success,
      model: verdict.model,
      signed: [...fixture.signed, signed],
    };
  }, start);
};

/** The fixture with every key in. */
export const liveFixture = (scene: Scene): Fixture => fold(contextFor(scene), undefined, GRANTS);

/** The fixture after its three revokes. */
export const finalFixture = (scene: Scene): Fixture =>
  fold(contextFor(scene), liveFixture(scene), REVOKES);

/** The key numbers that are in, and out, for a model. */
export const livesIn = (model: Model): ReadonlyArray<number> =>
  model.rows.filter((row) => row.out === undefined).map((row) => row.n);

/** The one value of a Result's success, or a failure of the law. */
export const succeeded = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) {
    throw new Error(`a Result was to succeed: ${String(result.failure)}`);
  }

  return result.success;
};

// ---- membership: the answers a service over a log must give, the model with its resends

/** The bytes of a signed value as one text: its key, its body and its signature's numbers. Two signed values are one resend when these are equal. */
export const bytesOf = (signed: Signed.Signed): string =>
  `${signed.key}\u0000${signed.body}\u0000${signed.signature.join(",")}`;

/** One value a law submits, and the move it is: `undefined` for the scene's own `created`, key 0 with sheet 1. */
export interface Submitted {
  readonly signed: Signed.Signed;
  readonly move: Move | undefined;
}

/** What a service must answer: the revision a change is kept or was first kept at, or the reason it is refused. */
export type Expected =
  | { readonly _: "kept"; readonly revision: number }
  | { readonly _: "resent"; readonly revision: number }
  | { readonly _: "refused"; readonly reason: Reason };

/** The model of what is kept: the project's model (none before the `created`), the head, and the revision each kept value landed at. */
export interface Book {
  readonly model: Model | undefined;
  readonly head: number;
  readonly kept: ReadonlyMap<string, number>;
}

export const emptyBook: Book = { model: undefined, head: 0, kept: new Map() };

/** The answer a service must give to one more value, and the book after it. A resend is the same bytes; everything else is the model's. */
export const bookStep = (book: Book, item: Submitted): readonly [Expected, Book] => {
  const bytes = bytesOf(item.signed);
  const first = book.kept.get(bytes);

  if (first !== undefined) {
    return [{ _: "resent", revision: first }, book];
  }

  const keep = (model: Model): readonly [Expected, Book] => {
    const head = book.head + 1;

    return [
      { _: "kept", revision: head },
      { model, head, kept: new Map([...book.kept, [bytes, head]]) },
    ];
  };

  if (item.move === undefined) {
    if (book.model !== undefined) {
      throw new Error("a law submits the scene's created only first, or as a resend");
    }

    return keep(modelCreated);
  }

  if (book.model === undefined) {
    throw new Error("a law submits the scene's created first");
  }

  const verdict = judge(book.model, item.move);

  return verdict._ === "ok"
    ? keep(verdict.model)
    : [{ _: "refused", reason: verdict.reason }, book];
};

/** A history as values to submit: the scene's `created`, then each move. */
export const submittedFor = (
  scene: Scene,
): { readonly ctx: Ctx; readonly items: ReadonlyArray<Submitted> } => {
  const { ctx, steps } = historyFor(scene);

  return {
    ctx,
    items: [
      { signed: createdSigned(ctx), move: undefined },
      ...steps.map(({ signed, move }) => ({ signed, move })),
    ],
  };
};

/** (r4): the same key and body, with one bit of one signature byte flipped. */
export const flipped = (signed: Signed.Signed, at: number, bit: number): Signed.Signed => {
  const signature = Uint8Array.from(signed.signature);
  const index = at % signature.length;
  signature[index] = (signature[index] ?? 0) ^ (1 << (bit % 8));

  return new Signed.Signed({ key: signed.key, body: signed.body, signature });
};

/** The number of a key in a model, by its id. */
const numberOf = (ctx: Ctx, model: Model, key: Ids.KeyId): number | undefined =>
  model.rows.find((row) => ctx.world(row.n).key === key)?.n;

/** What a project must answer to (r4), a flipped signature of a kept value: its signer is known, so it is out, or the signature is bad. */
export const flippedAnswer = (ctx: Ctx, model: Model, signed: Signed.Signed): Reason => {
  const n = numberOf(ctx, model, signed.key);
  const row = model.rows.find((each) => each.n === n);

  if (row === undefined) {
    return "UnknownKey";
  }

  return row.out === undefined ? "BadSignature" : "KeyOut";
};

/** A key number no model of a history has used: above every row and every stranger. */
const freshAfter = (model: Model, step: number): number =>
  Math.max(6000, ...model.rows.map((row) => row.n)) + 1 + step;

/** A key of kind human that is in: one always is, since no key revokes itself. */
const liveHuman = (model: Model, pick: number): number => {
  const humans = model.rows.filter((row) => row.out === undefined && row.kind === "human");

  return humans[pick % Math.max(1, humans.length)]?.n ?? 0;
};

/** (w), (w3): `count` grants of fresh window keys by a human key that is in, each one valid after the one before. */
export const validGrants = (model: Model, count: number, pick: number): ReadonlyArray<Move> => {
  const signer = liveHuman(model, pick);

  return Array.from({ length: count }, (_, step): Move => ({
    _: "grant",
    signer,
    target: freshAfter(model, step),
    kind: "window",
  }));
};

/** The races of two services on one log. */
export const RACES = [
  "c1: one signed value through both",
  "c2: two valid changes, one through each",
  "c3: two humans revoke each other",
] as const;

type Race = (typeof RACES)[number];

/** A race at a model: the moves that make it possible, kept first, and the two moves sent at once. */
export const raceAt = (
  model: Model,
  race: Race,
  pick: number,
): { readonly prep: ReadonlyArray<Move>; readonly first: Move; readonly second: Move } => {
  const signer = liveHuman(model, pick);

  switch (race) {
    case "c1: one signed value through both": {
      const move: Move = { _: "grant", signer, target: freshAfter(model, 0), kind: "agent" };

      return { prep: [], first: move, second: move };
    }
    case "c2: two valid changes, one through each":
      return {
        prep: [],
        first: { _: "grant", signer, target: freshAfter(model, 0), kind: "window" },
        second: { _: "grant", signer, target: freshAfter(model, 1), kind: "computer" },
      };
    case "c3: two humans revoke each other": {
      const other = model.rows.find(
        (row) => row.out === undefined && row.kind === "human" && row.n !== signer,
      )?.n;

      if (other !== undefined) {
        return {
          prep: [],
          first: { _: "revoke", signer, target: other },
          second: { _: "revoke", signer: other, target: signer },
        };
      }

      const fresh = freshAfter(model, 0);

      return {
        prep: [{ _: "grant", signer, target: fresh, kind: "human" }],
        first: { _: "revoke", signer, target: fresh },
        second: { _: "revoke", signer: fresh, target: signer },
      };
    }
  }
};

/**
 * (r6): a value refused first whose same bytes become valid later. A fresh key grants a fresh key and is refused (`UnknownKey`); then a human key that is in
 * grants the fresh key as a human; then the first value, byte for byte, is valid.
 */
export const refusedThenValid = (
  model: Model,
  pick: number,
): { readonly early: Move; readonly enabler: Move } => {
  const signer = liveHuman(model, pick);
  const newcomer = freshAfter(model, 0);

  return {
    early: { _: "grant", signer: newcomer, target: freshAfter(model, 1), kind: "window" },
    enabler: { _: "grant", signer, target: newcomer, kind: "human" },
  };
};
