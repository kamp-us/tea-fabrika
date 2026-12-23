import { HumanId, Presence } from "@kalfa/identity";
import { JobRequest } from "@kalfa/kernel";
import { EntryId, Position, Revision, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Option, Result, Schema } from "effect";

import { Reader } from "./Access.ts";
import { Claim } from "./ControlAdmission.ts";
import { roomName, stepName, Rules } from "./Pause.ts";
import { Read } from "./Read.ts";
import { rows, strict } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
type Reads = Pick<Transaction, "read" | "head" | "get">;
const common = {
  id: Schema.NonEmptyString,
  revision: Schema.NonEmptyString,
  room: Schema.NonEmptyString,
};
export const Outside = Schema.TaggedUnion({
  handoff: common,
  turn: {
    ...common,
    payer: Schema.NonEmptyString,
    active: Schema.Boolean,
    amount: Schema.NullOr(Schema.Finite),
  },
  build: {
    ...common,
    change: Schema.NonEmptyString,
    head: Schema.NonEmptyString,
    state: Schema.NonEmptyString,
  },
  queue: {
    ...common,
    change: Schema.NonEmptyString,
    head: Schema.NonEmptyString,
    /** over: it can no longer merge, and nobody took it out. */
    state: Schema.Literals(["queued", "withdrawing", "withdrawn", "unknown", "merged", "over"]),
    /** The merge commit. */
    merged: Schema.optionalKey(Schema.NonEmptyString),
    /** The host account that took it out. Null: the host does not say who. Absent: the project took out its own entry. */
    account: Schema.optionalKey(Schema.NullOr(Schema.NonEmptyString)),
    /** The entry belongs to a job that goes on or to a person, so a stop leaves it there. */
    theirs: Schema.optionalKey(Schema.Literal(true)),
  },
});
export type Outside = typeof Outside.Type;
export const ConfirmationPolicy = Schema.TaggedUnion({
  typed: { revision: Schema.NonEmptyString },
  passkey: { revision: Schema.NonEmptyString, human: HumanId, policy: Presence.Policy },
});
export type ConfirmationPolicy = typeof ConfirmationPolicy.Type;
const Member = Schema.Struct({
  name: Process.Name,
  id: Process.Id,
  parent: Process.Id,
  position: Position,
  room: Schema.optionalKey(Schema.NonEmptyString),
  version: Schema.optionalKey(Schema.NonEmptyString),
  shutdown: Schema.Finite,
});
type Member = typeof Member.Type;
const Child = Schema.Struct({
  name: Process.Name,
  id: Process.Id,
  parent: Process.Id,
  position: Position,
});
const childIndex = "os/children";
export const jobClaim = Schema.Struct({ ...Claim.fields, request: JobRequest });
export type JobClaim = typeof jobClaim.Type;
export const Choice = Schema.Struct({
  claim: jobClaim,
  readers: Schema.NonEmptyArray(Reader),
  read: Read,
  /** Absent for a job from the start file: no person started it. */
  starter: Schema.optionalKey(Reader),
  target: Member,
  owned: Schema.Array(Member),
  generation: Position,
  waiting: Schema.Array(
    Schema.Struct({
      key: EntryId,
      entry: EntryId,
      position: Position,
      revision: Revision,
      job: Process.Id,
      taken: Schema.Boolean,
      requester: Reader,
    }),
  ),
  journals: Schema.Array(Revision),
  outside: Schema.Array(Outside),
  visible: Schema.Array(Read),
  rules: Rules,
  policy: ConfirmationPolicy,
});
export type Choice = typeof Choice.Type;

export function indexChild(tx: Transaction, start: ProcessLedger.Starting, position: number) {
  const { process: name, id, parent } = start;
  if (!parent?.id || parent.process === "root") return;
  const body = Child.make({ name, id, parent: parent.id, position: Position.make(position) });
  const key = EntryId.make(id);
  const prior = Option.getOrUndefined(tx.get(childIndex, key));
  if (prior) {
    if (prior.type !== "child" || !Equal.equals(prior.body, body))
      throw new Error("inconsistent child index");
    return;
  }
  Result.getOrThrow(tx.append(childIndex, key, { type: "child", body }));
}
const registration = (tx: Reads, name: Member["name"], id?: Id) =>
  Result.getOrThrow(ProcessLedger.registration(tx, name, id));

/** The job that a typed name means: a step of the room, then the process of that name, if one can have it. */
export function resolveJob(tx: Reads, room: string, name: string, root: Id) {
  const flow = registration(tx, roomName(room)).holder;
  if (
    flow &&
    flow.role === "flow" &&
    flow.room === room &&
    flow.parent?.id === root &&
    flow.parent.process === "root"
  ) {
    const local = registration(tx, stepName(flow.id, name)).holder;
    if (local) return local;
  }
  return Schema.is(Process.Name)(name) ? registration(tx, name).holder : undefined;
}

export function member(start: ProcessLedger.Starting, position: number): Member {
  if (!start.parent?.id) throw new Error("missing owner");
  return {
    name: start.process,
    id: start.id,
    parent: start.parent.id,
    position: Position.make(position),
    ...(start.room ? { room: start.room } : {}),
    ...(start.version ? { version: start.version } : {}),
    shutdown: start.shutdown,
  };
}
export function descendants(tx: Reads, target: Member) {
  const owned: Member[] = [];
  const parents = new Map([[target.id, target]]);
  let generation = target.position;
  const entries = Result.getOrThrow(rows(tx, childIndex))
    .map((row) => {
      const data = Schema.decodeUnknownSync(Child, strict)(row.body);
      if (
        row.type !== "child" ||
        row.id !== EntryId.make(data.id) ||
        row.position <= data.position ||
        !Equal.equals(row.metadata.writer, { _tag: "runner" })
      )
        throw new Error("bad child index");
      return data;
    })
    .sort((a, b) => a.position - b.position);
  for (const { id, parent, name, position } of entries) {
    const owner = parents.get(parent);
    if (!owner) continue;
    const { original, holder, claimed, released } = registration(tx, name, id);
    if (
      !original ||
      original.parent?.id !== parent ||
      original.parent.process !== owner.name ||
      parents.has(id) ||
      owner.position >= position
    )
      throw new Error("invalid ownership");
    generation = position;
    if (released) continue;
    if (holder?.id !== id || claimed !== position) throw new Error("lost child");
    const child = member(holder, position);
    parents.set(id, child);
    owned.push(child);
  }
  return { owned, generation };
}
