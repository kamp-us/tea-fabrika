import { AgentId, HumanId, type Project, Sender } from "@kalfa/identity";
import { type Access, type Directory, type RoomDoor, TreeRefused } from "@kalfa/kernel";
import { Model, Permission, Relation } from "@kalfa/permissions";
import * as Permissions from "@kalfa/permissions/ledger";
import { Array, Option, Result, Schema } from "effect";

const change = { change: "manage" } as const;
const grant = Relation.many(["human"], change);
const agentGrant = Relation.many(["agent"], change);
const management = {
  owner: Relation.one(["human"], change),
  installer: Relation.one(["human"]),
};
const role = Relation.many(["role"], change);

export const model = Model.make("os")
  .type("program", {})
  .type("branches", {
    relations: { pusher: Relation.many(["program"]) },
    permissions: { push: (r) => r.union("pusher") },
  })
  .type("queue", {
    relations: { queuer: Relation.many(["program"]) },
    permissions: { queue: (r) => r.union("queuer") },
  })
  .type("checks", {
    relations: { checker: Relation.many(["program"]) },
    permissions: { check: (r) => r.union("checker") },
  })
  .type("steps", {
    relations: { step_runner: Relation.many(["program"]) },
    permissions: { run: (r) => r.union("step_runner") },
  })
  .type("agent", {})
  .type("human", { relations: { agent: Relation.many(["agent"]) } })
  .type("role", {
    relations: { ...management, member: grant, agentMember: agentGrant },
    permissions: {
      manage: (r) => r.union("owner", "installer"),
      agents: (r) => r.arrow("member", "agent"),
    },
  })
  .type("room", {
    relations: {
      ...management,
      reader: grant,
      writer: grant,
      user: grant,
      agentReader: agentGrant,
      agentWriter: agentGrant,
      agentUser: agentGrant,
      readRole: role,
      writeRole: role,
      useRole: role,
      parent: Relation.one(["room"]),
      pauseGrant: Relation.many(["human", "agent"]),
      resumeGrant: Relation.many(["human", "agent"]),
      stopGrant: Relation.many(["human", "agent"]),
      killGrant: Relation.many(["human", "agent"]),
      viewer: Relation.many(["human"]),
      participant: Relation.many(["human"]),
      visitor: Relation.many(["human"]),
    },
    permissions: {
      manage: (r) => r.union("owner", "installer"),
      pause: (r) => r.intersection("run", "pauseGrant"),
      resume: (r) => r.intersection("run", "resumeGrant"),
      stop: (r) => r.intersection("run", "stopGrant"),
      kill: (r) => r.intersection("run", "killGrant"),
      // A project default includes each member's agents. An explicit grant needs both
      // the agent and the human, through any combination of direct and role grants.
      read: (r) =>
        r.union(
          "reader",
          "viewer",
          r.arrow("viewer", "agent"),
          r.arrow("parent", "read"),
          r.arrow("readRole", "member"),
          r.intersection(
            r.union("agentReader", r.arrow("readRole", "agentMember")),
            r.union(r.arrow("reader", "agent"), r.arrow("readRole", "agents")),
          ),
        ),
      write: (r) =>
        r.union(
          "writer",
          "participant",
          r.arrow("participant", "agent"),
          r.arrow("parent", "write"),
          r.arrow("writeRole", "member"),
          r.intersection(
            r.union("agentWriter", r.arrow("writeRole", "agentMember")),
            r.union(r.arrow("writer", "agent"), r.arrow("writeRole", "agents")),
          ),
        ),
      // `run` starts a job there and gives a say over one. `use` sends to what runs there, which a visitor may too.
      use: (r) => r.union("run", "visitor", r.arrow("visitor", "agent"), r.arrow("parent", "use")),
      run: (r) =>
        r.union(
          "user",
          "participant",
          r.arrow("participant", "agent"),
          r.arrow("parent", "run"),
          r.arrow("useRole", "member"),
          r.intersection(
            r.union("agentUser", r.arrow("useRole", "agentMember")),
            r.union(r.arrow("user", "agent"), r.arrow("useRole", "agents")),
          ),
        ),
    },
  });

class MayRead extends Permission<MayRead>()("@kalfa/os/MayRead", {
  model,
  on: "room",
  permission: "read",
}) {}
class MayWrite extends Permission<MayWrite>()("@kalfa/os/MayWrite", {
  model,
  on: "room",
  permission: "write",
}) {}
export class MayUse extends Permission<MayUse>()("@kalfa/os/MayUse", {
  model,
  on: "room",
  permission: "use",
}) {}
class MayRun extends Permission<MayRun>()("@kalfa/os/MayRun", {
  model,
  on: "room",
  permission: "run",
}) {}
class MayStop extends Permission<MayStop>()("@kalfa/os/MayStop", {
  model,
  on: "room",
  permission: "stop",
}) {}
class MayKill extends Permission<MayKill>()("@kalfa/os/MayKill", {
  model,
  on: "room",
  permission: "kill",
}) {}
class MayPause extends Permission<MayPause>()("@kalfa/os/MayPause", {
  model,
  on: "room",
  permission: "pause",
}) {}
class MayResume extends Permission<MayResume>()("@kalfa/os/MayResume", {
  model,
  on: "room",
  permission: "resume",
}) {}
const controls = { stop: MayStop, kill: MayKill, pause: MayPause, resume: MayResume };
const checks = { read: MayRead, write: MayWrite, use: MayUse };
export type Right = Access | "run";
export const permissions = Permissions.replay(model);
export type Grants = typeof permissions.empty;

export const Reader = Schema.TaggedUnion({
  human: { id: HumanId },
  agent: { id: AgentId, owner: HumanId },
  /** One of the project's own programs, by its place below `/packs`, with nobody behind it. */
  program: { id: Schema.NonEmptyString },
});
type Reader = typeof Reader.Type;

export const readersOf = (senders: Array.NonEmptyReadonlyArray<Sender>) =>
  Array.map(senders, (s): Reader =>
    Sender.guards.agent(s)
      ? { _tag: "agent", id: s.id, owner: s.actsFor }
      : { _tag: "human", id: s.actsFor },
  );

export function current(project: Project, s: Sender) {
  if (s.key !== undefined) return Option.contains(project.sender(s.key), s);
  return Sender.guards.agent(s) && Option.contains(project.agent(s.actsFor, s.name), s);
}

type Contextual = NonNullable<Parameters<typeof MayRead.checkIn>[3]>["contextual"][number];
type Human = `human:${string}`;

/** Whether a top room, by its id, is one of the project's own, which every member visits. */
export const isProjects = (top: string | undefined) => top === "etc" || top === "packs";

/** Context belongs to this walk only. No stored relation can change the link or claim membership. */
function contextOf(view: Directory, human: Human, room: string, agent?: `agent:${string}`) {
  const contextual: Contextual[] = [];
  if (agent) contextual.push({ object: human, relation: "agent", subject: agent });
  let id = room;
  while (true) {
    const node = view.rooms.get(id);
    if (!node) return;
    const object = `room:${id}` as const;
    if (node.parent === undefined || node.parent === "root") {
      contextual.push({ object, subject: human, relation: "viewer" });
      if (id === "public") contextual.push({ object, subject: human, relation: "participant" });
      if (isProjects(id)) contextual.push({ object, subject: human, relation: "visitor" });
    }
    if (node.detail.access === "own" || !node.parent) break;
    contextual.push({ object, relation: "parent", subject: `room:${node.parent}` });
    id = node.parent;
  }
  return { contextual, effective: id };
}

export function allows(
  view: Directory,
  grants: Grants,
  human: Human,
  room: string,
  action: Right,
  agent?: `agent:${string}`,
) {
  const context = contextOf(view, human, room, agent);
  if (!context) return false;
  const { contextual } = context;
  const check = action === "run" ? MayRun : checks[action];
  return check.checkIn(grants, agent ?? human, `room:${room}`, { contextual })._tag === "Success";
}

/** What a script asks before it takes a person's message, for its own room and for each service that it borrows. */
export const takesFrom = (gate: Pick<ReturnType<typeof door>, "check">, room: string) =>
  Result.isSuccess(gate.check(room, "use"));

export const present = (project: Project, readers: readonly Reader[]) =>
  readers.every((reader) =>
    Reader.match(reader, {
      human: ({ id }) => Option.isSome(project.human(id)),
      agent: ({ id, owner }) => project.agentsFor(owner).some((agent) => agent.id === id),
      // A program is no member. What it may do is in the project's reviewed rows, and `ProgramRights` alone reads those.
      program: () => false,
    }),
  );

export const ownerOf = (grants: Grants, room: string) =>
  [...(grants.index.get("room:" + room)?.get("owner") ?? [])][0];
/** What an agent gets in its own room: each relation, with the right that its person needs for it. */
export const agentRights = [
  ["agentReader", "read"],
  ["agentWriter", "write"],
  ["agentUser", "run"],
] as const satisfies readonly (readonly [string, Right])[];
/** Saved grants hold an agent's id as a reference takes it. */
export const agentRef = (id: AgentId) => "agent:" + encodeURIComponent(id);
/** Whose folder under `/users` a room is in, by the room's ids and the folder's saved owner. */
export function hostOf(view: Directory, grants: Grants, room: string) {
  const [, top, folder] = view.route(room);
  const owner = top === "users" && folder !== undefined ? ownerOf(grants, folder) : undefined;
  return owner === undefined ? undefined : HumanId.make(owner.slice("human:".length));
}
/** A person has left once no device key of theirs is in, as it is for the agents they summoned. */
export const isHere = (project: Project, human: HumanId) =>
  project.keys.some(
    (key) => key.human === human && key.kind === "human" && key.state._tag === "in",
  );

/**
 * The caller already verified this chain against the membership stream. With the project, the rooms under a person's
 * folder are closed to everybody while that person has left.
 */
export function door(
  view: Directory,
  grants: Grants,
  readers: Array.NonEmptyReadonlyArray<Reader>,
  project?: Project,
) {
  const isOpen = (room: string) => {
    const host = project && hostOf(view, grants, room);
    return !project || !host || isHere(project, host);
  };
  const ask = (room: string, action: Right) =>
    isOpen(room) &&
    readers.every((reader) =>
      Reader.match(reader, {
        human: ({ id }) => allows(view, grants, `human:${id}`, room, action),
        agent: ({ id, owner }) =>
          allows(view, grants, `human:${owner}`, room, action, `agent:${encodeURIComponent(id)}`),
        program: () => false,
      }),
    )
      ? Result.void
      : Result.fail(new TreeRefused({ reason: "denied" }));
  return {
    check: (room: string, action: Access) => ask(room, action),
    /** Whether they may start a job in the room, which `use` alone does not give. */
    run: (room: string) => ask(room, "run"),
  };
}

type Rule = "allow" | "deny" | "neutral";

/** Role and individual keys are Permissions subjects, including the type prefix. */
export interface ControlRules {
  readonly project?: Rule;
  readonly everyone?: Rule;
  readonly roles?: ReadonlyMap<string, Rule>;
  readonly individuals?: ReadonlyMap<string, Rule>;
}

function selected(grants: Grants, subject: string, rules: ControlRules) {
  const override = (allowed: boolean, rule?: Rule) =>
    rule === undefined || rule === "neutral" ? allowed : rule === "allow";
  let allowed = override(override(true, rules.project), rules.everyone);
  const relation = subject.startsWith("agent:") ? "agentMember" : "member";
  for (const [role, rule] of rules.roles ?? []) {
    if (!grants.index.get(role)?.get(relation)?.has(subject)) continue;
    allowed = override(allowed, rule);
    if (rule === "allow") break;
  }
  return override(allowed, rules.individuals?.get(subject));
}

/** Each subject needs both its own action grant and the right to start in the room on this draft. */
export function permits(
  view: Directory,
  grants: Grants,
  readers: readonly Reader[],
  room: string,
  action: keyof typeof controls,
  policy: (effective: string) => ControlRules,
) {
  const object = `room:${room}` as const;
  const relation = `${action}Grant` as const;
  const check = (human: Human, agent?: `agent:${string}`) => {
    const context = contextOf(view, human, room, agent);
    if (!context) return false;
    const { contextual, effective } = context;
    const subject = agent ?? human;
    if (selected(grants, subject, policy(effective)))
      contextual.push({ object, relation, subject });
    return controls[action].checkIn(grants, subject, object, { contextual })._tag === "Success";
  };
  return readers.every((reader) =>
    Reader.match(reader, {
      human: ({ id }) => check(`human:${id}`),
      agent: ({ id, owner }) =>
        check(`human:${owner}`) && check(`human:${owner}`, `agent:${encodeURIComponent(id)}`),
      program: () => false,
    }),
  );
}

/** The local host grants only this owner access, inherited by the ordinary child room. */
export function homeGate(owner: HumanId, readers: readonly Reader[]): RoomDoor["Service"] {
  const contextual: Contextual[] = [
    { object: "room:home", relation: "reader", subject: `human:${owner}` },
    { object: "room:home", relation: "writer", subject: `human:${owner}` },
    { object: "room:home-bin", relation: "parent", subject: "room:home" },
  ];
  return {
    check: (room, action) =>
      readers.every((reader) => {
        const subject = Reader.match(reader, {
          human: ({ id }) => `human:${id}` as const,
          agent: ({ id }) => `agent:${encodeURIComponent(id)}` as const,
          program: () => undefined,
        });
        if (subject === undefined) return false;
        return Result.isSuccess<unknown, unknown>(
          checks[action].checkIn(permissions.empty, subject, `room:${room}`, { contextual }),
        );
      })
        ? Result.void
        : Result.fail(new TreeRefused({ reason: "denied" })),
  };
}
