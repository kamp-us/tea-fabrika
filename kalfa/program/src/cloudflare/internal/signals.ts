import { type Entry, EntryId, type RemoteLedger, Revision } from "@kalfa/ledger";
import type { ParkedWaits } from "@kalfa/ledger/cloudflare";
import { Effect, Queue, Schema, Stream } from "effect";

import { forReader } from "../../internal/addressed.ts";
import { inboxOf, unavailable } from "../../internal/ledgerFacts.ts";
import { scopedId } from "../../internal/ledgerInbox.ts";
import { type Mail, scanOn, writeSignal } from "../../internal/ledgerSignalReader.ts";
import type { SignalRecipient } from "../../internal/registry.ts";
import type { Ended, Id, Pid } from "../../internal/schemas.ts";
import { land, traps } from "../../internal/signal.ts";
import { shutdown, stopsOf } from "./children.ts";
import type { Live } from "./hosted.ts";

const stamped = Schema.is(Schema.Struct({ pid: Schema.String }));
export const forLife = (entry: Entry, id?: Id, pid?: Pid) => {
  if (!id) return forReader(entry, id);
  if (entry.type.startsWith("exit:")) return entry.type === "exit:" + pid;
  if (entry.type.startsWith("down:")) {
    const signal = entry.metadata["signal"];
    return entry.type === "down:" + id && stamped(signal) && signal.pid === pid;
  }
  return forReader(entry, id);
};

interface Work {
  end?: Ended;
  stop?: number;
  ready: boolean;
}

export const scan = Effect.fnUntraced(function* (
  ledger: RemoteLedger["Service"],
  parked: ParkedWaits["Service"],
  row: Live,
  input: Schema.Top | undefined,
) {
  const work: Work = { ready: false };
  const start = row.registration;
  if (!start) return work;
  const { id } = start;
  const trapping = traps(input);
  const self: SignalRecipient = {
    id,
    name: row.process,
    pid: row.pid,
    guarded: false,
    ready: Effect.void,
    arrive: (arrival, from, trap) => {
      const action = land(arrival, trapping);
      if (action._tag === "end") work.end ??= action.reason;
      if (action._tag !== "trap" || work.end) return Effect.void;
      return trap({ _tag: "exit", reason: action.reason, ...(from ? { pid: from } : {}) });
    },
  };
  const queue = yield* Queue.make<Mail>();
  const streams = yield* scanOn(ledger, self, queue, true);
  const inbox = yield* Effect.cached(
    Effect.map(
      unavailable(Stream.runCollect(ledger.read(inboxOf(row.process), Revision.make(0)))),
      (entries) => new Map(entries.map((entry) => [entry.id, entry])),
    ),
  );
  if ((yield* Queue.size(queue)) > 0)
    for (const mail of yield* Queue.takeAll(queue))
      yield* writeSignal(ledger, self, mail, { inbox: yield* inbox });
  if (work.end) return work;
  work.ready = !streams.length;
  const stop = yield* shutdown(ledger, start);
  if (stop) {
    if (stop.signal === "kill") work.end = { _tag: "killed" };
    else if (!trapping) work.end = { _tag: "shutdown" };
    else {
      const revision = yield* writeSignal(
        ledger,
        self,
        {
          id: scopedId("shutdown", id, EntryId.make(row.pid)),
          source: { stream: stopsOf(id), id: EntryId.make("operation") },
          body: { _tag: "exit", pid: stop.pid, reason: { _tag: "shutdown" } },
        },
        { inbox: yield* inbox },
      );
      if (revision !== undefined) work.stop = revision;
    }
  } else streams.push({ stream: stopsOf(id), after: Revision.make(0) });
  for (const { stream, after } of streams) {
    if ((yield* parked.wait(id, stream, after))._tag === "Ready") work.ready = true;
  }
  return work;
});
