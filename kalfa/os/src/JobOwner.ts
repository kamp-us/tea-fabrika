/** Which job a step works for. A paid turn and an agent session's files both ask here, so they never name two jobs. */
import type { Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Result } from "effect";

import type { Binding, Scope } from "./PaidTurns.ts";
import { registration, roomName } from "./Pause.ts";
import { roomStarter } from "./RoomFlow.ts";
import { stamp } from "./Send.ts";
import { rows } from "./TreeLedger.ts";
import { projectOf } from "./Writers.ts";

/** The outermost job a step works for, and the person who started it: none for a job of the start file. */
export function ownerOf(
  tx: Transaction,
  { root, computer }: Scope,
  step: Pick<Binding, "name" | "id">,
) {
  const seen = new Set<string>();
  let current = { name: step.name, id: step.id };
  for (;;) {
    if (seen.has(current.id)) throw new Error("cyclic process owner");
    seen.add(current.id);
    const { holder, claimed, starts, effective } = registration(tx, current);
    const parent = holder?.parent;
    if (!holder || holder.id !== current.id || holder.place !== computer || !parent?.id)
      throw new Error("missing process owner");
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
        throw new Error("missing start");
      if (projectOf(row.metadata)._tag === "Some") return { job: current.id, person: null };
      const chain = stamp(row.metadata.identity);
      if (chain._tag === "None") throw new Error("missing starter");
      return { job: current.id, person: chain.value.senders[0].actsFor };
    }
    const flow = registration(tx, above).holder;
    if (flow?.room && flow.role === "flow" && above.name === roomName(flow.room)) {
      const room = { ...above, room: flow.room, computer };
      const starter = Result.getOrThrow(roomStarter(tx, room, current));
      return { job: current.id, person: starter.actsFor };
    }
    current = above;
  }
}
