// Whether a sender kept use without a break. It stands apart from the mentions, whose digest needs Node: a room's flow asks it too.
import { type HumanId, type Project } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { type Entry, Revision, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { Result } from "effect";

import { current, door, hostOf, isHere, present, readersOf } from "./Access.ts";
import type { MentionTarget } from "./MentionAccess.ts";
import type { PostAttempt } from "./RoutingLedger.ts";
import { layout, rows, stream as tree, take } from "./TreeLedger.ts";

type To = typeof ProcessLedger.Addressed.fields.to.Type;
type TargetScope = MentionTarget["scope"];
export const roomsOf = (scope: TargetScope) =>
  scope._tag === "agent" ? [scope.room, ...scope.requires] : scope.requires;
export const resources = (to: To, scope?: TargetScope) => [
  to.room,
  ...(scope ? roomsOf(scope) : []),
];

// Only a broken stream needs the search. Its complete prefix can prove a
// refusal but can never establish that use lasted until the present.
function prefix(tx: Pick<Transaction, "read" | "head">, stream: string) {
  const complete = rows(tx, stream);
  if (Result.isSuccess(complete)) return { entries: complete.success, through: Infinity };
  let entries: Entry[] = [];
  let high: number = tx.head(stream).revision;
  while (high > entries.length + 1) {
    const middle = Math.floor((high + entries.length) / 2);
    const read = rows(tx, stream, Revision.make(middle));
    if (Result.isSuccess(read) && read.success.length === middle) entries = read.success;
    else high = middle;
  }
  return { entries, through: entries.at(-1)?.position ?? 0 };
}

// Membership and grant evidence can fail independently. A proved loss on either
// side still ends the send when the other history cannot be read.
export function membership(
  tx: Pick<Transaction, "read" | "head">,
  { senders, project }: Pick<PostAttempt, "senders" | "project">,
  position: number,
  scope?: TargetScope,
  before = Infinity,
  hosts: readonly HumanId[] = [],
) {
  const members = prefix(tx, Identity.STREAM);
  if (members.through < position) return "waiting";
  let now: Project | undefined;
  const readers = readersOf(senders);
  const valid = (state: Project) =>
    state.id === project &&
    present(state, readers) &&
    hosts.every((host) => isHere(state, host)) &&
    senders.every((s) => current(state, s)) &&
    (scope?._tag !== "agent" || current(state, scope.agent));
  for (const row of members.entries) {
    if (row.position >= before) break;
    if (row.position > position && now && !valid(now)) return "denied";
    const next = take(now, row);
    if (Result.isFailure(next)) return "waiting";
    now = next.success;
  }
  if (now && !valid(now)) return "denied";
  return now && members.through === Infinity ? "allowed" : "waiting";
}
export function continuity(
  tx: Pick<Transaction, "read" | "head">,
  request: Pick<PostAttempt, "senders" | "project" | "room">,
  position: number,
  to: To,
  scope?: TargetScope,
  readPaths = false,
  before = Infinity,
) {
  const { senders, project, room } = request;
  const members = membership(tx, request, position, scope, before);
  if (members === "denied") return members;
  const readers = readersOf(senders);
  const directory = prefix(tx, tree);
  const rules = prefix(tx, Permissions.STREAM);
  const through = Math.min(directory.through, rules.through);
  if (through < position) return "waiting";
  const data = [...directory.entries, ...rules.entries].sort((a, b) => a.position - b.position);
  const state = layout();
  const ids = [room, ...resources(to, scope)];
  const allowed = () => {
    const gate = door(state.view, state.grants, readers);
    return ids.every(
      (id) =>
        Result.isSuccess(gate.check(id, "use")) &&
        (!readPaths ||
          state.view.route(id)?.every((part) => Result.isSuccess(gate.check(part, "read")))),
    );
  };
  for (const row of data) {
    if (row.position > through || row.position >= before) break;
    if (row.position > position && !allowed()) return "denied";
    if (Result.isFailure(state.advance(row, project))) return "waiting";
  }
  if (!allowed()) return "denied";
  // A room under a person's folder is open only while that person stays, whoever they let in.
  const hosts = ids.flatMap((id) => hostOf(state.view, state.grants, id) ?? []);
  const stay = membership(tx, request, position, scope, before, hosts);
  return through === Infinity || stay === "denied" ? stay : "waiting";
}
/** The saved change that ended a sender's use, however often it was given back since. It throws while those records cannot be read. */
export function breakOf(
  tx: Transaction,
  request: Pick<PostAttempt, "senders" | "project" | "room">,
  position: number,
  to: To,
) {
  const said = continuity(tx, request, position, to);
  if (said === "waiting") throw new Error("this room's access cannot be read");
  if (said === "allowed") return;
  const changes = [Identity.STREAM, tree, Permissions.STREAM]
    .flatMap((stream) => Result.getOrThrow(rows(tx, stream)))
    .filter((row) => row.position > position)
    .sort((a, b) => a.position - b.position);
  // Once use was lost it stays lost for this sender, so the change is found by halves.
  let [low, high] = [0, changes.length - 1];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const until = changes[middle]!.position + 1;
    if (continuity(tx, request, position, to, undefined, false, until) === "denied") high = middle;
    else low = middle + 1;
  }
  return changes[low];
}
