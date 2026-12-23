import { type KeyId, type Project, type ProjectId } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { type Directory } from "@kalfa/kernel";
import { type Entry, type LedgerAdmission } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Context, Effect, Layer, Result, Schema } from "effect";

import {
  agentRef,
  agentRights,
  allows,
  type Grants,
  model,
  ownerOf,
  type Right,
} from "./Access.ts";
import { Approved } from "./AccessFile.ts";
import {
  accessStream,
  apply,
  author,
  changes,
  layout,
  members as membership,
  rows,
  settled,
  stream,
  strict,
  take,
  wasSaved,
} from "./TreeLedger.ts";

class Admission extends Context.Service<Admission, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/os/TreeAdmission",
) {}

/** The right that a row gives, which its writer needs too. A `user` row lets its holder start jobs, so it is `run`. */
const access = new Map<string, Right>([
  ["agentReader", "read"],
  ["agentWriter", "write"],
  ["agentUser", "run"],
  ["reader", "read"],
  ["writer", "write"],
  ["user", "run"],
  ["readRole", "read"],
  ["writeRole", "write"],
  ["useRole", "run"],
]);
const decode = Schema.decodeUnknownOption(Permissions.Change, strict);
type Human = `human:${string}`;

/** A project role can grant rights in many rooms. Recheck each of them at membership change. */
function allowed(
  view: Directory,
  grants: Grants,
  change: Permissions.Change,
  caller: Human,
  installer: boolean,
) {
  const {
    body: { object, relation, subject },
    type,
  } = change;
  if (object.startsWith("role:")) {
    if (relation === "owner") return type === "First" && installer;
    if (
      (relation !== "member" && relation !== "agentMember") ||
      !grants.index.get(object)?.get("owner")?.has(caller)
    )
      return false;
    for (const [room, links] of grants.index) {
      if (!room.startsWith("room:")) continue;
      for (const [link, action] of access) {
        if (!links.get(link)?.has(object)) continue;
        if (
          !links.get("owner")?.has(caller) ||
          !allows(view, grants, caller, room.slice(5), action)
        )
          return false;
      }
    }
    return true;
  }
  if (!object.startsWith("room:")) return false;
  const room = object.slice(5);
  const node = view.rooms.get(room);
  if (
    !node ||
    node.detail.access !== "own" ||
    room === "root" ||
    (room === "bin" && access.get(relation) === "write")
  )
    return false;
  const rules = grants.index.get("room:" + room);
  const owner = rules?.get("owner");
  const person = personAt(view, room);
  // Under a person's folder nobody else owns a room, whoever asks.
  if (relation === "owner")
    return type === "First" && installer && (person === undefined || subject === "human:" + person);
  const action = access.get(relation);
  if (!action) return false;
  if (subject.startsWith("role:")) {
    const lender = grants.index.get(subject)?.get("owner");
    // A change of a role is checked in each room that has it. So a role gets into a person's room only by its own owner:
    // otherwise that person could keep the role's owner from changing it.
    if (!lender || (person !== undefined && !lender.has(caller))) return false;
  }
  // The installer may seed an explicit policy only until the First owner closes setup. After that it has only `welcomes`, but in
  // the rooms of the project's first person, whom its key acts for.
  return owner === undefined
    ? installer
    : owner.has(caller) && allows(view, grants, caller, room, action);
}

/**
 * The one thing the project's own key may still save in a room that has its owner: that a summoned agent may read, write and
 * use the room at `/users/<its person>/agents/<its name>`. Its person's own key signed the join, and that person has to own
 * the room and have the same right. Each grant is saved once for each agent, so one that its person took away stays away. In the
 * rooms of the project's first person the rule above lets the key in as well, and there `AgentRoom.ts` alone keeps it away.
 */
function welcomes(
  { view, grants }: { readonly view: Directory; readonly grants: Grants },
  project: Project,
  saved: readonly Entry[],
  { type, body }: Permissions.Change,
) {
  const right = agentRights.find(([relation]) => relation === body.relation)?.[1];
  const agent = project.agents.find((one) => agentRef(one.id) === body.subject);
  if (type !== "Write" || !right || agent?._tag !== "summoned") return false;
  const person: Human = `human:${agent.human}`;
  const names = [agent.human, "agents", agent.name];
  const room = names.reduce<string | undefined>(
    (at, name) => (at === undefined ? undefined : view.rooms.get(at)?.entries.get(name)?.id),
    "users",
  );
  return (
    room !== undefined &&
    body.object === "room:" + room &&
    project.agentsFor(agent.human).includes(agent) &&
    ownerOf(grants, room) === person &&
    allows(view, grants, person, room, right) &&
    !wasSaved(saved, body)
  );
}

/** The name of the person's folder that a room is in. */
function personAt(view: Directory, room: string) {
  const [, top, folder] = view.route(room);
  if (top !== "users" || folder === undefined) return undefined;
  return [...view.rooms.get(top)!.entries.values()].find((entry) => entry.id === folder)?.name;
}

const isApproval = Schema.is(Approved);
/** The host writes its own streams before the first member joins, so their rule is the writer's. */
const members = Layer.effect(
  Identity.Admission,
  Effect.map(Identity.Admission, ({ admit }) =>
    Identity.Admission.of({
      admit: (entry, tx, prefix) =>
        entry.stream === Identity.STREAM || settled.has(entry.stream)
          ? admit(entry, tx, prefix)
          : Result.void,
    }),
  ),
).pipe(Layer.provide(Identity.admission));

/**
 * Install all three rules on the same private Ledger. Only the host stamps Identity.
 * Tree.stream takes type "changed" with a TreeChange body. It and Permissions.STREAM
 * both take metadata.tree = { project, sentAt } beside the stamp.
 * Seed each own room's grants before First names its owner. Roles are project-wide and use role:<id>.
 * With no installer key, nobody changes the tree or a room's owner.
 */
export function treeAdmissions(project: ProjectId, key: KeyId | undefined) {
  const identify = (entry: LedgerAdmission.Incoming) => author(entry, project);
  const guard = Layer.succeed(
    Admission,
    Admission.of({
      admit: (entry, tx) => {
        if (!settled.has(entry.stream)) return Result.void;
        const sender = identify(entry);
        const no = Result.fail("invalid project change");
        // The host stamps a writer on what a program, a client or a room line sends. The installer has none.
        if (!sender || entry.metadata.writer !== undefined) return no;
        const installer = sender.key === key;
        const state = layout();
        const saved = changes(tx);
        const members = rows(tx, Identity.STREAM);
        if (Result.isFailure(members) || Result.isFailure(saved)) return no;
        const created = members.success[0];
        if (!created) return no;
        const initial = take(undefined, created);
        if (Result.isFailure(initial) || initial.success.id !== project) return no;
        for (const row of saved.success)
          if (Result.isFailure(state.advance(row, project))) return no;
        if (entry.stream === accessStream)
          return installer && entry.type === "approved" && isApproval(entry.body)
            ? Result.void
            : no;
        if (entry.stream === stream)
          return installer && Result.isSuccess(apply(state.view, entry)) ? Result.void : no;
        const change = decode({ type: entry.type, body: entry.body });
        if (change._tag === "None") return no;
        if (allowed(state.view, state.grants, change.value, `human:${sender.actsFor}`, installer))
          return Result.void;
        const now = installer ? Result.getOrUndefined(membership(tx))?.project : undefined;
        return now && welcomes(state, now, saved.success, change.value) ? Result.void : no;
      },
    }),
  );
  const rules = Permissions.admission(model, (entry) => {
    const sender = identify(entry);
    const change = decode({ type: entry.type, body: entry.body });
    if (!sender || change._tag === "None") return undefined;
    const subject = `human:${sender.actsFor}` as const;
    const object = change.value.body.object;
    return {
      subject,
      contextual:
        sender.key === key && object.startsWith("room:")
          ? [{ object: `room:${object.slice(5)}`, relation: "installer", subject }]
          : [],
    };
  });
  return {
    list: [Identity.Admission, Permissions.Admission, Admission] as const,
    layer: Layer.mergeAll(members, rules, guard),
  };
}
