import {
  AdmissionRefused,
  child,
  type Entry,
  EntryId,
  EntryName,
  type RemoteLedger,
  Revision,
} from "@kalfa/ledger";
import { Cause, type Duration, Effect, ErrorReporter, Option, Queue, Result, Schema } from "effect";

import { LiveNameAdmission } from "../InboxLedger.ts";
import type { ProgramUnavailable } from "../JournalLedger.ts";
import * as facts from "./facts.ts";
import { inboxOf, processesOf, readFacts, unavailable } from "./ledgerFacts.ts";
import { scopedId } from "./ledgerInbox.ts";
import type { SignalRecipient } from "./registry.ts";
import type { Down, Exit, Name } from "./schemas.ts";
import { type Event, History, type Notice, readSignals, signalsIn } from "./signalHistory.ts";
import { SIGNALS } from "./streams.ts";

type Ledger = RemoteLedger["Service"];

interface Mail {
  readonly id: EntryId;
  readonly source: Entry;
  readonly body: Down | Exit;
}

const route = (self: SignalRecipient, queue: Queue.Queue<Mail>, notice: Notice) => {
  const { source } = notice;
  if (notice._tag === "down") {
    const id = child(EntryName.make("down"), EntryId.make(notice.message.ref));
    return Effect.asVoid(Queue.offer(queue, { id, source, body: notice.message }));
  }
  return self.arrive(notice, notice.from, (body) => {
    const id =
      notice._tag === "link"
        ? scopedId("linked", JSON.stringify([source.stream, self.pid]), source.id)
        : child(EntryName.make("exit"), source.id);
    return Effect.asVoid(Queue.offer(queue, { id, source, body }));
  });
};

/** Retry the same inbox id, preserving order. Only the separate writer waits on admission. */
const write = (ledger: Ledger, self: SignalRecipient, mail: Mail, recheck: Duration.Duration) =>
  Effect.gen(function* () {
    const { id, source, body } = mail;
    const type = body._tag === "down" ? "down:" + self.id : "exit:" + self.pid;
    const append = ledger.append(inboxOf(self.name), id, {
      type,
      body,
      metadata: { signal: { stream: source.stream, id: source.id } },
    });
    for (;;) {
      const result = yield* Effect.result(append);
      if (Result.isSuccess(result)) return;
      const error = result.failure;
      if (
        Schema.is(AdmissionRefused)(error) &&
        error.admission === LiveNameAdmission.key &&
        error.reason === "no process"
      )
        return;
      yield* ErrorReporter.report(Cause.fail(error));
      if (error._tag === "BadRow" || error._tag === "IdReused") return yield* Effect.never;
      yield* Effect.sleep(recheck);
    }
  });

/** Keep validated prefixes, but read only the suffix of each relevant stream after a wake. */
const scanOn = (
  ledger: Ledger,
  self: SignalRecipient,
  queue: Queue.Queue<Mail>,
  recheck: Duration.Duration,
) => {
  const history = new History(self);
  const prefixes = new Map<Name, readonly Entry[]>();
  let cursor = Revision.make(0);
  return Effect.gen(function* () {
    const entries = yield* readSignals(ledger, cursor);
    const signals = yield* signalsIn(entries);
    const head = entries.at(-1)?.revision ?? cursor;
    const peers = history.peers(signals);
    const reads = yield* Effect.forEach(peers, (process) =>
      Effect.gen(function* () {
        const prefix = prefixes.get(process) ?? [];
        const read = yield* readFacts(ledger, process, processesOf(process), prefix);
        return { process, prefix, entries: read.entries };
      }),
    );
    // A death can land on an earlier stream between two reads. Complete each stream
    // through the latest position already seen, never chasing the moving end of the log.
    const last = reads.reduce((end, read) => Math.max(end, read.entries.at(-1)?.position ?? 0), 0);
    let seen = 0;
    for (const read of reads) {
      seen = Math.max(seen, read.entries.at(-1)?.position ?? 0);
      if (seen >= last) break;
      const { process } = read;
      read.entries = (yield* readFacts(
        ledger,
        process,
        processesOf(process),
        read.entries,
      )).entries;
    }
    // A new unlink can precede an exit we just read. Defer everything from that operation onward.
    const next = reads.length === 0 ? undefined : (yield* readSignals(ledger, head))[0];
    const through = Math.min(last + 1, next?.position ?? Infinity);
    const rows: Event[] = [...signals];
    for (const read of reads) {
      const { process, prefix } = read;
      const accepted = read.entries.filter((entry) => entry.position < through);
      prefixes.set(process, accepted);
      for (const entry of accepted.slice(prefix.length)) {
        rows.push({ entry, process, fact: Option.getOrThrow(facts.decode(entry.body)) });
      }
    }
    cursor = head;
    for (const notice of history.apply(rows.sort((a, b) => a.entry.position - b.entry.position))) {
      yield* route(self, queue, notice);
    }
    if (next !== undefined) return;
    const waits = [ledger.wait(SIGNALS, cursor)];
    const active = history.peers([]);
    for (const process of prefixes.keys()) {
      if (!active.has(process)) {
        prefixes.delete(process);
        history.lives.delete(process);
      }
    }
    for (const process of active) {
      waits.push(
        ledger.wait(
          processesOf(process),
          prefixes.get(process)?.at(-1)?.revision ?? Revision.make(0),
        ),
      );
    }
    yield* unavailable(Effect.timeoutOption(Effect.raceAllFirst(waits), recheck));
  });
};

/** The reader and its ordered outbox live only as long as the ready pid. A restart reconstructs both. */
export const receiveSignals = (ledger: Ledger, recheck: Duration.Duration, self: SignalRecipient) =>
  Effect.gen(function* () {
    const queue = yield* Queue.make<Mail>();
    yield* Effect.forkChild(
      Effect.forever(
        Effect.flatMap(Queue.take(queue), (mail) => write(ledger, self, mail, recheck)),
      ),
    );
    const scan = scanOn(ledger, self, queue, recheck);
    const failed = (cause: Cause.Cause<ProgramUnavailable>) =>
      Effect.gen(function* () {
        if (Cause.hasInterruptsOnly(cause))
          return yield* Effect.failCause(cause).pipe(Effect.orDie);
        yield* ErrorReporter.report(cause);
        const error = Option.getOrUndefined(Cause.findErrorOption(cause));
        if (!error || error.reason._tag === "BadRow") return yield* Effect.never;
        yield* Effect.sleep(recheck);
      });
    return yield* Effect.forever(Effect.catchCause(scan, failed));
  });
