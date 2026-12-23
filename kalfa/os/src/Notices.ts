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
import { admission, inTime, type SendResult, told, unsent } from "./SendResult.ts";
import { rows } from "./TreeLedger.ts";

type Saved = ReturnType<typeof evidence>["saved"];
type Id = typeof Process.Id.Type;

/** What a sender hears: how the message ended, or in words of its own why it went nowhere. */
type Told = { readonly outcome: SendResult } | { readonly text: string };

interface Sent {
  readonly key: EntryId;
  readonly send: Saved["send"];
  readonly room: string;
  readonly name: typeof Process.Name.Type;
  readonly job: Id;
  outcome?: Told | undefined;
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
  /** Each message without an answer from before its job's end, and how far that job's journal was read for it. */
  unanswered: new Map<Sent, { readonly stream: string; readonly through: Revision }>(),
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
              const { send, to, decision, requester, senders, project } = record.saved;
              if (!to.id || !to.room) continue;
              if (!permitted(tx, record, requester)) continue;
              const { name, id: job, room } = to;
              const sent: Sent = { key: row.id, send, room, name, job, round: 0 };
              const refused = decision._tag === "refused";
              if (refused) {
                // It never reached a job, so nothing can change what is told of it.
                const text = unsent(tx, record.saved);
                if (!text) continue;
                sent.outcome = { text };
              } else state.byKey.set(row.id, sent);
              for (const reader of refused ? senders : [requester]) {
                const sender = senderOf(project, reader);
                const theirs = state.bySender.get(sender) ?? [];
                theirs.push(sent);
                state.bySender.set(sender, theirs);
              }
            }
            for (const { id } of next(refusals)) {
              const sent = state.byKey.get(id);
              if (sent) open(sent);
            }
          });
          const heads = new Map<string, Revision>();
          for (const [sent, { stream, through }] of state.unanswered) {
            const head = heads.get(stream) ?? tx.head(stream).revision;
            heads.set(stream, head);
            if (head === through) continue;
            open(sent);
            state.unanswered.delete(sent);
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
              const why = {
                refused: unsent(tx, {
                  ...record.saved,
                  outcome: { _tag: "refused", entry: entry.id },
                }),
                untouched: unsent(tx, { ...record.saved, outcome: { _tag: "untouched" } }),
              };
              return { sent, round: sent.round, record, entry, take, refusal, why };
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
    const found = new Map<Sent, Told>();
    for (const { id, job, size, asked, results, journal } of work) {
      const resultOf = Option.getOrUndefined(yield* results);
      for (const { sent, round, record, entry, take, refusal, why } of asked) {
        yield* verify(record);
        const result = record.message === undefined ? undefined : resultOf?.(entry, record.message);
        const end = told(entry.id, result, take, refusal);
        const text =
          end?._tag === "refused" || end?._tag === "untouched" ? why[end._tag] : undefined;
        const outcome = text ? { text } : end && { outcome: end };
        if (outcome) found.set(sent, outcome);
        if (sent.round !== round) continue;
        if (!outcome) {
          sent.checked = size;
          continue;
        }
        sent.outcome = outcome;
        if (!result?.ending) continue;
        if (state.jobs.get(id) === job) state.jobs.delete(id);
        // The runner set it aside in time, or its step said so before the job's end: nothing saved later in the journal changes that.
        const said = result.answered ?? result.refused;
        const final = inTime(refusal, result.ending) || (said && said < result.ending);
        if (!journal || final) continue;
        const [stream, known] = journal;
        const through = known.at(-1)?.revision ?? Revision.make(0);
        state.unanswered.set(sent, { stream, through });
      }
    }
    return mine.flatMap((sent) => {
      const outcome = found.get(sent) ?? sent.outcome;
      return outcome ? [{ key: sent.key, send: sent.send, job: sent.job, ...outcome }] : [];
    });
  },
  Effect.catchDefect((cause) => Effect.fail(failure("unavailable", cause))),
);
