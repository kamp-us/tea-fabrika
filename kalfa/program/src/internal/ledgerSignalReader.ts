import {
  AdmissionRefused,
  child,
  type Entry,
  EntryId,
  EntryName,
  type RemoteLedger,
  Revision,
} from "@kalfa/ledger";
import {
  Cause,
  type Duration,
  Effect,
  ErrorReporter,
  Equal,
  Option,
  Queue,
  Result,
  Schema,
  Stream,
} from "effect";

import { LiveNameAdmission } from "../InboxLedger.ts";
import type { ProgramUnavailable } from "../JournalLedger.ts";
import * as facts from "./facts.ts";
import { factsIn, inboxOf, processesOf, unavailable } from "./ledgerFacts.ts";
import { scopedId } from "./ledgerInbox.ts";
import { type Event, History, type Notice, readSignals, signalsIn } from "./ledgerSignalHistory.ts";
import type { SignalRecipient } from "./registry.ts";
import type { Down, Exit, Name } from "./schemas.ts";
import { SIGNALS } from "./streams.ts";

type Ledger = RemoteLedger["Service"];

export interface Mail {
  readonly id: EntryId;
  readonly source: Pick<Entry, "stream" | "id">;
  readonly body: Down | Exit;
  /** The saved operation this message answers: a monitor, a link or an exit. A stop from the host answers none. */
  readonly operation?: EntryId;
}

const route = (self: SignalRecipient, queue: Queue.Queue<Mail>, notice: Notice) => {
  const { source, operation } = notice;
  if (notice._tag === "down") {
    const id = child(EntryName.make("down"), EntryId.make(notice.message.ref));
    return Effect.asVoid(Queue.offer(queue, { id, source, body: notice.message, operation }));
  }
  return self.arrive(notice, notice.from, (body) => {
    const id =
      notice._tag === "link"
        ? scopedId("linked", JSON.stringify([source.stream, self.pid]), source.id)
        : child(EntryName.make("exit"), source.id);
    return Effect.asVoid(Queue.offer(queue, { id, source, body, operation }));
  });
};

/** Retry the same inbox id, preserving order. Only the separate writer waits on admission. */
export const writeSignal = (
  ledger: Ledger,
  self: SignalRecipient,
  mail: Mail,
  mode: { recheck: Duration.Duration } | { inbox: ReadonlyMap<EntryId, Entry> },
) =>
  Effect.gen(function* () {
    const { source, body, operation } = mail;
    let id = mail.id;
    const type = body._tag === "down" ? "down:" + self.id : "exit:" + self.pid;
    const signal = {
      stream: source.stream,
      id: source.id,
      ...("inbox" in mode ? { pid: self.pid } : {}),
    };
    for (;;) {
      const prior = "inbox" in mode && mode.inbox.get(id);
      if (prior) {
        if (
          prior.type === type &&
          Equal.equals(prior.body, body) &&
          Equal.equals(prior.metadata["signal"], signal)
        )
          return prior.revision;
        id = child(EntryName.make("signal"), id);
        continue;
      }
      const append = ledger.append(inboxOf(self.name), id, {
        type,
        body,
        metadata: { signal, ...(self.guarded && operation ? { operation } : {}) },
      });
      const result = yield* Effect.result(append);
      if (Result.isSuccess(result)) return result.success.revision;
      const error = result.failure;
      if (
        Schema.is(AdmissionRefused)(error) &&
        error.admission === LiveNameAdmission.key &&
        error.reason === "no process"
      )
        return;
      // A legal app send may already own any candidate id. Ledger compares type
      // and body on replay, so the same walk always reaches the original delivery.
      if (error._tag === "IdReused") {
        id = child(EntryName.make("signal"), id);
        continue;
      }
      if ("inbox" in mode) return yield* unavailable(Effect.fail(error));
      yield* ErrorReporter.report(Cause.fail(error));
      if (error._tag === "BadRow") return yield* Effect.never;
      yield* Effect.sleep(mode.recheck);
    }
  });

const factTypes: ReadonlySet<string> = new Set(facts.TYPES);

/** A wait wakes on every revision, including unrelated entries. Validate only
 * Program facts but advance the reader over every row in the complete prefix. */
const readPeer = Effect.fnUntraced(function* (
  ledger: Ledger,
  process: Name,
  prefix: readonly Entry[],
) {
  const stream = processesOf(process);
  const after = prefix.at(-1)?.revision ?? Revision.make(0);
  const suffix = yield* unavailable(Stream.runCollect(ledger.read(stream, after)));
  const entries = [...prefix, ...suffix];
  const checked = factsIn(
    entries.filter((e) => factTypes.has(e.type)),
    process,
    stream,
  );
  if (Result.isFailure(checked)) return yield* Effect.die(new Error(checked.failure));
  return entries;
});

/** Keep validated prefixes, but read only the suffix of each relevant stream after a wake. */
export const scanOn = (
  ledger: Ledger,
  self: SignalRecipient,
  queue: Queue.Queue<Mail>,
  hosted = false,
) => {
  const history = new History(self, hosted);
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
        return { process, prefix, entries: yield* readPeer(ledger, process, prefix) };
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
      read.entries = yield* readPeer(ledger, process, read.entries);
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
        if (!factTypes.has(entry.type)) continue;
        rows.push({ entry, process, fact: Option.getOrThrow(facts.decode(entry.body)) });
      }
    }
    cursor = head;
    for (const notice of history.apply(rows.sort((a, b) => a.entry.position - b.entry.position))) {
      yield* route(self, queue, notice);
    }
    if (next !== undefined) return [];
    const waits = [{ stream: SIGNALS, after: cursor }];
    const active = history.peers([]);
    for (const process of prefixes.keys()) {
      if (!active.has(process)) {
        prefixes.delete(process);
        history.lives.delete(process);
      }
    }
    for (const process of active) {
      waits.push({
        stream: processesOf(process),
        after: prefixes.get(process)?.at(-1)?.revision ?? Revision.make(0),
      });
    }
    return waits;
  });
};

/** The reader and its ordered outbox live only as long as the ready pid. A restart reconstructs both. */
export const receiveSignals = (ledger: Ledger, recheck: Duration.Duration, self: SignalRecipient) =>
  Effect.gen(function* () {
    const queue = yield* Queue.make<Mail>();
    yield* Effect.forkChild(
      Effect.andThen(
        self.ready,
        Effect.forever(
          Effect.flatMap(Queue.take(queue), (mail) =>
            writeSignal(ledger, self, mail, { recheck }).pipe(Effect.orDie),
          ),
        ),
      ),
    );
    const scan = Effect.flatMap(scanOn(ledger, self, queue), (streams) => {
      const waits = streams.map(({ stream, after }) => ledger.wait(stream, after));
      return waits.length
        ? unavailable(Effect.timeoutOption(Effect.raceAllFirst(waits), recheck)).pipe(Effect.asVoid)
        : Effect.void;
    });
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
