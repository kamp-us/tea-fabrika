import { AgentId, HumanId, type Project, Sender } from "@kalfa/identity";
import { type Access, type Directory, type RoomDoor, TreeRefused } from "@kalfa/kernel";
import { Model, Permission, Relation } from "@kalfa/permissions";
import * as Permissions from "@kalfa/permissions/ledger";
import { Array, Option, Result, Schema } from "effect";

const change = { change: "manage" } as const;
const member = Relation.many(["human", "agent"]);
const grant = Relation.many(["human", "agent"], change);
const management = {
  owner: Relation.one(["human"], change),
  installer: Relation.one(["human"]),
};
const role = Relation.many(["role"], change);

export const model = Model.make("os")
  .type("human", {})
  .type("agent", {})
  .type("role", {
    relations: { ...management, member: grant },
    permissions: { manage: (r) => r.union("owner", "installer") },
  })
  .type("room", {
    relations: {
      ...management,
      reader: grant,
      writer: grant,
      user: grant,
      readRole: role,
      writeRole: role,
      useRole: role,
      parent: Relation.one(["room"]),
      viewer: member,
      participant: member,
    },
    permissions: {
      manage: (r) => r.union("owner", "installer"),
      read: (r) =>
        r.union("reader", "viewer", r.arrow("readRole", "member"), r.arrow("parent", "read")),
      write: (r) =>
        r.union(
          "writer",
          "participant",
          r.arrow("writeRole", "member"),
          r.arrow("parent", "write"),
        ),
      use: (r) =>
        r.union("user", "participant", r.arrow("useRole", "member"), r.arrow("parent", "use")),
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

const subjects = (reader: Reader) =>
  Reader.match(reader, {
    human: ({ id }) => [`human:${id}`] as const,
    agent: ({ id, owner }) => [`human:${owner}`, `agent:${encodeURIComponent(id)}`] as const,
  });

type Contextual = NonNullable<Parameters<typeof MayRead.checkIn>[3]>["contextual"][number];
type Subject = `human:${string}` | `agent:${string}`;

/** Context belongs to this walk only. No stored relation can change the link or claim membership. */
export function allows(
  view: Directory,
  grants: Grants,
  subject: Subject,
  room: string,
  action: Access,
) {
  const contextual: Contextual[] = [];
  let id = room;
  while (true) {
    const node = view.rooms.get(id);
    if (!node) return false;
    const object = `room:${id}` as const;
    if (node.parent === undefined || node.parent === "root") {
      contextual.push({ object, subject, relation: "viewer" });
      if (id === "public") contextual.push({ object, subject, relation: "participant" });
    }
    if (node.detail.access === "own" || !node.parent) break;
    contextual.push({ object, relation: "parent", subject: `room:${node.parent}` });
    id = node.parent;
  }
  return checks[action].checkIn(grants, subject, `room:${room}`, { contextual })._tag === "Success";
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
  const all = readers.flatMap((reader) => [...subjects(reader)]);
  return {
    check: (room, action) =>
      all.every((subject) => allows(view, grants, subject, room, action))
        ? Result.void
        : Result.fail(new TreeRefused({ reason: "denied" })),
  };
}
