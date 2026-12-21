import { type KeyId, type ProjectId } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { type Access, type Directory } from "@kalfa/kernel";
import { type LedgerAdmission } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Context, Layer, Result, Schema } from "effect";

import { allows, type Grants, model } from "./Access.ts";
import { apply, author, changes, layout, rows, stream, strict, take } from "./TreeLedger.ts";

class Admission extends Context.Service<Admission, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/os/TreeAdmission",
) {}

const access = new Map<string, Access>([
  ["agentReader", "read"],
  ["agentWriter", "write"],
  ["agentUser", "use"],
  ["reader", "read"],
  ["writer", "write"],
  ["user", "use"],
  ["readRole", "read"],
  ["writeRole", "write"],
  ["useRole", "use"],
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
  if (relation === "owner") return type === "First" && installer;
  const action = access.get(relation);
  if (!action) return false;
  if (subject.startsWith("role:") && !grants.index.get(subject)?.has("owner")) return false;
  // The installer may seed an explicit policy only until the First owner closes setup.
  return owner === undefined
    ? installer
    : owner.has(caller) && allows(view, grants, caller, room, action);
}

/**
 * Install all three rules on the same private Ledger. Only the host stamps Identity.
 * Tree.stream takes type "changed" with a TreeChange body. It and Permissions.STREAM
 * both take metadata.tree = { project, sentAt } beside the stamp.
 * Seed each own room's grants before First names its owner. Roles are project-wide and use role:<id>.
 */
export function treeAdmissions(project: ProjectId, key: KeyId) {
  const identify = (entry: LedgerAdmission.Incoming) => author(entry, project);
  const guard = Layer.succeed(
    Admission,
    Admission.of({
      admit: (entry, tx) => {
        if (entry.stream !== stream && entry.stream !== Permissions.STREAM) return Result.void;
        const sender = identify(entry);
        const no = Result.fail("invalid project change");
        if (!sender) return no;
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
        if (entry.stream === stream)
          return installer && Result.isSuccess(apply(state.view, entry)) ? Result.void : no;
        const change = decode({ type: entry.type, body: entry.body });
        return change._tag === "Some" &&
          allowed(state.view, state.grants, change.value, `human:${sender.actsFor}`, installer)
          ? Result.void
          : no;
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
    layer: Layer.mergeAll(Identity.admission, rules, guard),
  };
}
