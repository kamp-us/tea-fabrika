/**
 * Which job a step works for, and whether one person typed it. A paid turn and an agent session's files both ask `ownerOf`,
 * so they never name two jobs. A program that writes in a person's own name asks `typedBy`.
 */
import type { Sender } from "@kalfa/identity";
import type { Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Result } from "effect";

import type { Binding, Scope } from "./PaidTurns.ts";
import { registration, roomName } from "./Pause.ts";
import { roomSenders, roomStarter } from "./RoomFlow.ts";
import { stamp } from "./Send.ts";
import { rows } from "./TreeLedger.ts";
import { projectOf } from "./Writers.ts";

/** The saved starts cannot say who started the outermost job. */
export class Unowned extends Error {}

/** The room whose own flow this process is, if it is one. */
function roomOf(tx: Transaction, at: Pick<Binding, "name" | "id">, computer: Scope["computer"]) {
  const { holder } = registration(tx, at);
  return holder?.room && holder.role === "flow" && at.name === roomName(holder.room)
    ? { ...at, room: holder.room, computer }
    : undefined;
}

/** The outermost job a step works for, and the person who started it: none for a job of the start file. */
export function ownerOf(
  tx: Transaction,
  { root, computer }: Scope,
  step: Pick<Binding, "name" | "id">,
) {
  const seen = new Set<string>();
  let current = { name: step.name, id: step.id };
  for (;;) {
    if (seen.has(current.id)) throw new Unowned("cyclic process owner");
    seen.add(current.id);
    const { holder, claimed, starts, effective } = registration(tx, current);
    const parent = holder?.parent;
    if (!holder || holder.id !== current.id || holder.place !== computer || !parent?.id)
      throw new Unowned("missing process owner");
    const above = { name: Process.Name.make(parent.process), id: parent.id };
    if (above.id === root) {
      const row = Result.getOrThrow(rows(tx, ProcessLedger.streamOf(current.name))).find(
        ({ position }) => position === claimed,
      );
      // A service may run a newer version since. Its row keeps the first one.
      const first = starts.find(({ position }) => position === claimed)?.start;
      if (
        !row ||
        !first ||
        !Equal.equals(row.body, first) ||
        !Equal.equals(effective(first), holder)
      )
        throw new Unowned("missing start");
      if (projectOf(row.metadata)._tag === "Some") return { job: current.id, person: null };
      const chain = stamp(row.metadata.identity);
      if (chain._tag === "None") throw new Unowned("missing starter");
      return { job: current.id, person: chain.value.senders[0].actsFor };
    }
    const room = roomOf(tx, above, computer);
    if (room) {
      const starter = roomStarter(tx, room, current);
      if (Result.isFailure(starter)) throw new Unowned("missing starter");
      return { job: current.id, person: starter.success.actsFor };
    }
    current = above;
  }
}

/** The one kind of sender that is a person at their own laptop. Any other, and any new one, is not. */
const isLaptop = (sender: Sender) => sender._tag === "computer";
/**
 * The person whose typed line this job is: one line that one person sent to a room from their own laptop. A job that a script,
 * an agent, a start file or the project's own key started is not typed, and neither is one whose saved start is in any doubt.
 * It reads the start alone, never a message. An agent with a shell on that laptop sends the very same line.
 */
export function typedBy(
  tx: Transaction,
  { computer }: Scope,
  { name, id }: Pick<Binding, "name" | "id">,
) {
  const { holder } = registration(tx, { name, id });
  const parent = holder?.parent;
  if (holder?.id !== id || holder.place !== computer || !parent?.id) return "not typed";
  const room = roomOf(tx, { name: Process.Name.make(parent.process), id: parent.id }, computer);
  if (!room) return "not typed";
  const senders = Result.getOrUndefined(roomSenders(tx, room, { name, id }));
  const [person, ...rest] = senders ?? [];
  return person && rest.length === 0 && isLaptop(person)
    ? { job: id, person: person.actsFor }
    : "not typed";
}
