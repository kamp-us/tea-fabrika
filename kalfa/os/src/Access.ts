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
      viewer: Relation.many(["human"]),
      participant: Relation.many(["human"]),
    },
    permissions: {
      manage: (r) => r.union("owner", "installer"),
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
      use: (r) =>
        r.union(
          "user",
          "participant",
          r.arrow("participant", "agent"),
          r.arrow("parent", "use"),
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
const checks = { read: MayRead, write: MayWrite, use: MayUse };
export const permissions = Permissions.replay(model);
export type Grants = typeof permissions.empty;

export const Reader = Schema.TaggedUnion({
  human: { id: HumanId },
  agent: { id: AgentId, owner: HumanId },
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

/** Context belongs to this walk only. No stored relation can change the link or claim membership. */
export function allows(
  view: Directory,
  grants: Grants,
  human: Human,
  room: string,
  action: Access,
  agent?: `agent:${string}`,
) {
  const contextual: Contextual[] = [];
  if (agent) contextual.push({ object: human, relation: "agent", subject: agent });
  let id = room;
  while (true) {
    const node = view.rooms.get(id);
    if (!node) return false;
    const object = `room:${id}` as const;
    if (node.parent === undefined || node.parent === "root") {
      contextual.push({ object, subject: human, relation: "viewer" });
      if (id === "public") contextual.push({ object, subject: human, relation: "participant" });
    }
    if (node.detail.access === "own" || !node.parent) break;
    contextual.push({ object, relation: "parent", subject: `room:${node.parent}` });
    id = node.parent;
  }
  return (
    checks[action].checkIn(grants, agent ?? human, `room:${room}`, { contextual })._tag ===
    "Success"
  );
}

export const present = (project: Project, readers: readonly Reader[]) =>
  readers.every((reader) =>
    Reader.match(reader, {
      human: ({ id }) => Option.isSome(project.human(id)),
      agent: ({ id, owner }) => project.agentsFor(owner).some((agent) => agent.id === id),
    }),
  );

/** The caller already verified this chain against the membership stream. */
export function door(
  view: Directory,
  grants: Grants,
  readers: Array.NonEmptyReadonlyArray<Reader>,
): RoomDoor["Service"] {
  return {
    check: (room, action) =>
      readers.every((reader) =>
        Reader.match(reader, {
          human: ({ id }) => allows(view, grants, `human:${id}`, room, action),
          agent: ({ id, owner }) =>
            allows(view, grants, `human:${owner}`, room, action, `agent:${encodeURIComponent(id)}`),
        }),
      )
        ? Result.void
        : Result.fail(new TreeRefused({ reason: "denied" })),
  };
}
