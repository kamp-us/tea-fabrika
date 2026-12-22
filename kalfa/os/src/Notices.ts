/**
 * What became of each message a person sent, for the notices an open prompt shows at each look.
 *
 * A message is worked out once. After that only two things can change what its sender hears, and each look follows both without reading old rows:
 *
 * - A script can answer a message, hold it, and set it aside later, when its sender lost access. That saves a row in `os/refusals`.
 * - A step's answer can be saved after its job's end. Then the job's journal has a newer row than the last one the notice was worked out from.
 *
 * Who may read is never kept. The caller asks that of the Ledger at each look.
 */
import type { ProjectId } from "@kalfa/identity";
import type { RoomDoor } from "@kalfa/kernel";
import { type Entry, type EntryId, type Ledger, Revision, type Transaction } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result } from "effect";

import type { Reader } from "./Access.ts";
import { kept } from "./Kept.ts";
import {
  canonical,
  evidence,
  failure,
  permitted,
  refusals,
  type SendFailed,
  verify,
} from "./Send.ts";
import { admission, type SendResult, told } from "./SendResult.ts";
import { rows } from "./TreeLedger.ts";

type Saved = ReturnType<typeof evidence>["saved"];
type Id = typeof Process.Id.Type;

interface Sent {
  readonly key: EntryId;
  readonly send: Saved["send"];
  readonly room: string;
  readonly name: typeof Process.Name.Type;
  readonly job: Id;
  outcome?: SendResult | undefined;
  /** How many of the job's rows were read when they left this message open. */
  checked?: number | undefined;
  /** Goes up each time the message is opened again, so an answer worked out before that is not kept. */
  round: number;
}

/** The rows of one process and its journal, as far as they were read. One answer needs the whole journal, so they stay while the process lives. */
type Job = Map<string, readonly Entry[]>;

const sends = "os/sends";
const outcomes = kept(() => ({
  byKey: new Map<string, Sent>(),
  bySender: new Map<string, Sent[]>(),
  jobs: new Map<Id, Job>(),
  /** The journal of each ended job that had not answered a message when it ended, as far as it was read, and those messages. */
  ended: new Map<Id, { stream: string; through: Revision; messages: Set<Sent> }>(),
}));

const senderOf = (project: ProjectId, requester: typeof Reader.Type) =>
  canonical([project, requester]);

const open = (sent: Sent) => {
  sent.outcome = undefined;
  sent.checked = undefined;
  sent.round++;
};

/** Reads what was saved since. Each change gets a new list, since an earlier look may still hold the old one. */
const grow = (tx: Transaction, job: Job) => {
  for (const [stream, known] of job) {
    const next = Result.getOrThrow(rows(tx, stream, undefined, known.at(-1)));
    if (next.length) job.set(stream, [...known, ...next]);
  }
};
const sizeOf = (job: Job) => [...job.values()].reduce((size, known) => size + known.length, 0);

/** What `ProcessLedger` reads of this job, from the rows held here. A stream it asks for first is read from its start. */
const reads = (tx: Transaction, job: Job): Pick<Transaction, "read"> => ({
  read: (stream, after) => {
    const known = job.get(stream) ?? Result.getOrThrow(rows(tx, stream));
    job.set(stream, known);
    return { entries: known.slice(after), next: Option.none() };
  },
});

interface Scope {
  readonly project: ProjectId;
  readonly requester: typeof Reader.Type;
  readonly room: string;
  /** Set when a process asks: it hears of its own messages alone. */
  readonly issuer: Id | undefined;
}

/** The messages this person sent in this room that have an outcome, in the order they were saved. */
export const ownOutcomes = Effect.fnUntraced(
  function* (
    ledger: Ledger["Service"],
    enter: (tx: Transaction) => Result.Result<RoomDoor["Service"], SendFailed>,
    { project, requester, room, issuer }: Scope,
  ) {
    const { state, mine, work } = yield* ledger
      .transaction((tx, prefix) =>
        Result.map(enter(tx), (gate) => {
          const state = outcomes(tx, prefix, "", [sends, refusals], (state, next) => {
            for (const row of next(sends)) {
              const record = evidence(tx, row);
              const { send, to, decision, requester, project } = record.saved;
              if (decision._tag !== "accepted" || !to.id || !to.room) continue;
              if (!permitted(tx, record, requester)) continue;
              const { name, id: job, room } = to;
              const sent: Sent = { key: row.id, send, room, name, job, round: 0 };
              state.byKey.set(row.id, sent);
              const sender = senderOf(project, requester);
              const theirs = state.bySender.get(sender) ?? [];
              theirs.push(sent);
              state.bySender.set(sender, theirs);
            }
            for (const { id } of next(refusals)) {
              const sent = state.byKey.get(id);
              if (sent) open(sent);
            }
          });
          for (const [id, { stream, through, messages }] of state.ended) {
            if (tx.head(stream).revision === through) continue;
            for (const sent of messages) open(sent);
            state.ended.delete(id);
          }
          const readable = Result.isSuccess(gate.check(room, "read"));
          const mine = (
            readable ? (state.bySender.get(senderOf(project, requester)) ?? []) : []
          ).filter((sent) => sent.room === room && (!issuer || sent.send.issuer === issuer));
          const waiting = new Map<Id, Sent[]>();
          for (const sent of mine)
            if (!sent.outcome) waiting.set(sent.job, [...(waiting.get(sent.job) ?? []), sent]);
          for (const [id, job] of state.jobs) {
            // A process that nobody waits for here may be over. Its rows are read again if a message needs them.
            const moved = [...job].some(
              ([stream, known]) =>
                stream.startsWith("processes/") &&
                tx.head(stream).revision !== (known.at(-1)?.revision ?? 0),
            );
            if (moved && !waiting.has(id)) state.jobs.delete(id);
          }
          const work = [...waiting].flatMap(([id, messages]) => {
            const job: Job = state.jobs.get(id) ?? new Map();
            state.jobs.set(id, job);
            grow(tx, job);
            const before = sizeOf(job);
            const unread = messages.filter((sent) => !before || sent.checked !== before);
            if (!unread.length) return [];
            const asked = unread.map((sent) => {
              const row = Option.getOrThrow(tx.get(sends, sent.key));
              const record = evidence(tx, row);
              const { decision } = record.saved;
              if (decision._tag !== "accepted") throw new Error("changed acceptance");
              const entry = Option.getOrThrow(
                tx.get(InboxLedger.streamOf(sent.name), decision.entry),
              );
              const take = Option.getOrUndefined(tx.get("os/takes", sent.key));
              const refusal = Option.getOrUndefined(tx.get(refusals, sent.key));
              admission(row, record.saved, entry, take, refusal);
              return { sent, round: sent.round, record, entry, take, refusal };
            });
            const results = ProcessLedger.deliveryResults(reads(tx, job), unread[0]!.name, id);
            const journal = [...job].find(([stream]) => stream.startsWith("journal/"));
            return [{ id, job, size: sizeOf(job), asked, results, journal }];
          });
          return { state, mine, work };
        }),
      )
      .pipe(
        Effect.mapError((cause) => failure("unavailable", cause)),
        Effect.flatMap(Effect.fromResult),
      );
    // What this look itself worked out. Another look can open a message again meanwhile, and the next one tells the newer answer.
    const found = new Map<Sent, SendResult>();
    for (const { id, job, size, asked, results, journal } of work) {
      const resultOf = Option.getOrUndefined(yield* results);
      for (const { sent, round, record, entry, take, refusal } of asked) {
        yield* verify(record);
        const result = record.message === undefined ? undefined : resultOf?.(entry, record.message);
        const outcome = told(entry.id, result, take, refusal);
        if (outcome) found.set(sent, outcome);
        if (sent.round !== round) continue;
        if (!outcome) {
          sent.checked = size;
          continue;
        }
        sent.outcome = outcome;
        if (!result?.ending) continue;
        if (state.jobs.get(id) === job) state.jobs.delete(id);
        const final =
          outcome._tag === "refused" ||
          (outcome._tag === "answered" && outcome.position < result.ending);
        if (!journal || final) continue;
        const [stream, known] = journal;
        const through = known.at(-1)?.revision ?? Revision.make(0);
        const before = state.ended.get(id);
        const messages = new Set(before?.messages).add(sent);
        // Two looks can end here in either order. The older point only makes the next look check once more.
        const from = before && before.through < through ? before.through : through;
        state.ended.set(id, { stream, through: from, messages });
      }
    }
    return mine.flatMap((sent) => {
      const outcome = found.get(sent) ?? sent.outcome;
      return outcome ? [{ key: sent.key, send: sent.send, job: sent.job, outcome }] : [];
    });
  },
  Effect.catchDefect((cause) => Effect.fail(failure("unavailable", cause))),
);
