import type { Entry, Revision, Transaction } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Result } from "effect";

import { readersOf } from "./Access.ts";
import { sendRow } from "./ExportRows.ts";
import { frozen } from "./FollowLedger.ts";
import { unavailable } from "./PostLedger.ts";
import type { Read } from "./Read.ts";
import { evidence, keyOf, permitted, readSaved, stamp, verify } from "./Send.ts";
import { admission, inTime, sentence, settle } from "./SendResult.ts";
import { rows } from "./TreeLedger.ts";

type Sent = {
  row: Entry;
  record: ReturnType<typeof evidence>;
  mail: Entry;
  job: { name: typeof Process.Name.Type; id: typeof Process.Id.Type };
  accepted: number;
  take: Entry | undefined;
  refusal: Entry | undefined;
  facts: readonly Entry[];
  journal: readonly Entry[];
};
export type Sends = { found: Sent[]; heads: ReadonlyMap<string, Revision> };

const runner = { _tag: "runner" };

/** Copy what settles this reader's own sends to one room. A second read stops each stream
 * where the first one did, so a later result can neither join the file nor change it. */
export function ownSends(
  tx: Transaction,
  read: Read,
  issuer: typeof Process.Id.Type | undefined,
  previous?: Sends,
): Sends {
  const requester = read.readers[0];
  const heads = new Map<string, Revision>();
  const copies = new Map<string, readonly Entry[]>();
  const load = (stream: string) => {
    const prior = copies.get(stream);
    if (prior) return prior;
    const through = previous ? previous.heads.get(stream) : tx.head(stream).revision;
    if (through === undefined) throw unavailable();
    heads.set(stream, through);
    const all = Result.getOrThrow(rows(tx, stream, through));
    copies.set(stream, all);
    return all;
  };
  const found: Sent[] = [];
  for (const row of load("os/sends")) {
    const saved = readSaved(row.body);
    const senders = Option.getOrUndefined(stamp(row.metadata.identity))?.senders;
    const chain = senders && readersOf(senders);
    // Either name makes the row this reader's to prove. Another reader's broken row says nothing here.
    if (!Equal.equals(saved.requester, requester) && !Equal.equals(chain?.[0], requester)) continue;
    const { to, decision, send } = saved;
    if (
      decision._tag !== "accepted" ||
      saved.project !== read.project ||
      saved.home !== read.computer ||
      to.computer !== read.computer ||
      to.room !== read.room ||
      (issuer && send.issuer !== issuer)
    )
      continue;
    const record = evidence(tx, row);
    // A post or a mention has its own reply already.
    if (!permitted(tx, record, saved.requester)) continue;
    const mail = Option.getOrThrow(tx.get(decision.stream, decision.entry));
    if (
      !to.id ||
      !Equal.equals(chain, saved.senders) ||
      !Equal.equals(row.metadata.writer, runner) ||
      !Equal.equals(mail.metadata.writer, runner) ||
      !Equal.equals(mail.metadata.identity, row.metadata.identity)
    )
      throw unavailable();
    const job = { name: to.name, id: to.id };
    const facts = load(ProcessLedger.streamOf(job.name));
    const { original, starts } = Result.getOrThrow(
      ProcessLedger.registration(frozen(facts), job.name, job.id),
    );
    const start = starts.find((s) => s.start.id === job.id);
    if (
      !original ||
      !start ||
      original.room !== read.room ||
      original.place !== read.computer ||
      start.position >= decision.position
    )
      throw unavailable();
    const journal = load("journal/" + original.journal);
    const key = keyOf(send);
    const take = load("os/takes").find((r) => r.id === key);
    const refusal = load("os/refusals").find((r) => r.id === key);
    admission(row, saved, mail, take, refusal);
    found.push({
      row,
      record,
      mail,
      job,
      accepted: decision.position,
      take,
      refusal,
      facts,
      journal,
    });
  }
  return { found, heads };
}

/** One row for each settled send, at the saved entry that settled it. */
export const sendRows = Effect.fnUntraced(function* ({ found }: Sends) {
  const output: ReturnType<typeof sendRow>[] = [];
  for (const { record, mail, job, accepted, take, refusal, facts, journal } of found) {
    const { send } = yield* verify(record);
    if (record.message === undefined) return yield* unavailable();
    const delivery = Option.getOrUndefined(
      yield* ProcessLedger.deliveryResult(
        frozen(facts, journal),
        job.name,
        job.id,
        mail,
        record.message,
      ),
    );
    // Without the whole journal nothing shows that a send was never taken.
    if (!delivery || (delivery.ending && delivery.ending <= accepted)) return yield* unavailable();
    // Only a message the runner took can have a step. A script may set such a message aside later.
    // History from before takes were saved has only the journal's own entry to say so.
    const { taken, takenAt, answered, refused: rejected } = delivery;
    if (refusal && !take && (taken || answered || rejected))
      if (!takenAt || refusal.position <= takenAt) return yield* unavailable();
    const refused = inTime(refusal, delivery.ending);
    if (refused) {
      output.push(sendRow(send, refused, sentence(send, { _tag: "refused" }), accepted));
      continue;
    }
    const result = settle(delivery, !!inTime(take, delivery.ending));
    if (!result) continue;
    const saved = [...facts, ...journal].find((r) => r.position === result.position);
    if (!saved) return yield* unavailable();
    output.push(sendRow(send, saved, sentence(send, result), accepted));
  }
  return output;
});
