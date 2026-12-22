import { type Entry, type EntryId, type RemoteLedger, Revision } from "@kalfa/ledger";
import { Cause, Effect, ErrorReporter, Option, Schema, Stream } from "effect";

import * as facts from "./facts.ts";
import { readFacts, unavailable } from "./ledgerFacts.ts";
import type { SignalRecipient } from "./registry.ts";
import { type Down, type ExitSignal, Name, type Observed, type Pid, type Ref } from "./schemas.ts";
import { Operation, Sender } from "./signalEntry.ts";
export type { Operation, Sender } from "./signalEntry.ts";
import { SIGNALS } from "./streams.ts";

const operationOf = Schema.decodeUnknownOption(Operation);
const senderOf = Schema.decodeUnknownOption(Sender, { onExcessProperty: "error" });
const isName = Schema.is(Name);

export const readSignals = (ledger: RemoteLedger["Service"], after = Revision.make(0)) =>
  unavailable(Stream.runCollect(ledger.read(SIGNALS, after)));

export const decodeSignal = (entry: Entry) => {
  const body = Option.getOrUndefined(operationOf(entry.body));
  const sender = Option.getOrUndefined(senderOf(entry.metadata["signal"]));
  if (!body || entry.type !== body._tag || !sender) return;
  if (
    body._tag !== "exit" &&
    body._tag !== "noproc" &&
    (sender._tag !== "process" || !isName(sender.name) || sender.id === undefined)
  )
    return;
  return { entry, body, sender };
};
type Signal = NonNullable<ReturnType<typeof decodeSignal>>;

/** A bad operation cannot stop a process or hide valid operations after it. */
export const signalsIn = Effect.fnUntraced(function* (entries: readonly Entry[]) {
  const signals: Signal[] = [];
  for (const entry of entries) {
    const signal = decodeSignal(entry);
    if (signal === undefined)
      yield* ErrorReporter.report(
        Cause.die(new Error("invalid signal at revision " + entry.revision)),
      );
    else signals.push(signal);
  }
  return signals;
});

const nameOf = (target: Observed) => (typeof target === "string" ? target : target.name);

/** Use the holder immediately before the operation, even if the current summary is empty. */
export const bound = (entries: readonly Entry[], target: Observed, position: number) => {
  let life = facts.empty;
  for (const entry of entries) {
    if (entry.position >= position) break;
    life = facts.advance(life, Option.getOrThrow(facts.decode(entry.body)));
  }
  return life.fate._tag === "live" && (typeof target === "string" || target.pid === life.fate.pid)
    ? life.fate.pid
    : undefined;
};

/** Only a live watch has an owner who can object to cancellation. */
export const ownerOf = Effect.fnUntraced(function* (ledger: RemoteLedger["Service"], ref: Ref) {
  const rows = yield* signalsIn(yield* readSignals(ledger));
  const watch = rows.find(({ body }) => body._tag === "monitor" && body.ref === ref);
  if (
    !watch ||
    watch.sender._tag !== "process" ||
    watch.body._tag !== "monitor" ||
    !isName(watch.sender.name)
  )
    return;
  const owner = watch.sender.id;
  if (
    rows.some(
      ({ body, sender, entry }) =>
        body._tag === "demonitor" &&
        body.ref === ref &&
        sender._tag === "process" &&
        sender.id === owner &&
        entry.position > watch.entry.position,
    )
  )
    return;
  const { target } = watch.body;
  const { entries } = yield* readFacts(ledger, nameOf(target));
  const pid = bound(entries, target, watch.entry.position);
  if (
    !pid ||
    entries.some((e) => {
      const fact = Option.getOrThrow(facts.decode(e.body));
      return e.position > watch.entry.position && fact._tag === "exited" && fact.pid === pid;
    })
  )
    return;
  const { holder } = yield* readFacts(ledger, watch.sender.name);
  return holder?.id === owner ? owner : undefined;
});

type Fact = {
  readonly entry: Entry;
  readonly process: Name;
  readonly fact: facts.RegisteredFact | facts.Registration;
};
export type Event = Fact | Signal;
/** `operation` is the saved row that began the watch. */
type Watch = { readonly process: Name; readonly pid: Pid; readonly operation: EntryId };
/** `own`: this process made the link itself. */
type Link = { readonly process: Name; readonly operation: EntryId; readonly own: boolean };
export type Notice =
  | {
      readonly _tag: "down";
      readonly message: Down;
      readonly source: Entry;
      readonly operation: EntryId;
    }
  | {
      readonly _tag: "link";
      readonly from: Pid;
      readonly reason: facts.Ended;
      readonly source: Entry;
      readonly operation: EntryId;
    }
  | {
      readonly _tag: "exit";
      readonly from: Pid | undefined;
      readonly signal: ExitSignal;
      readonly source: Entry;
      readonly operation: EntryId;
    };

/** One side of each unordered pair. A life reads both directions. A watch belongs to the whole start. */
export class History {
  readonly watches = new Map<Ref, Watch>();
  readonly links = new Map<Pid, Link>();
  readonly lives = new Map<Name, facts.Life>();
  readonly self: SignalRecipient;
  readonly hosted: boolean;
  constructor(self: SignalRecipient, hosted = false) {
    this.hosted = hosted;
    this.self = self;
  }

  peers(signals: readonly Signal[]) {
    const names = new Set([
      ...Array.from(this.links.values(), (l) => l.process),
      ...Array.from(this.watches.values(), (w) => w.process),
    ]);
    for (const { sender, body } of signals) {
      if (sender._tag !== "process") continue;
      if (
        body._tag === "monitor" &&
        sender.id === this.self.id &&
        (!this.hosted || sender.pid === this.self.pid)
      )
        names.add(nameOf(body.target));
      if (body._tag === "link") {
        if (sender.pid === this.self.pid) names.add(body.process);
        if (body.process === this.self.name && isName(sender.name)) {
          names.add(sender.name);
          names.add(this.self.name);
        }
      }
    }
    return names;
  }

  apply(rows: readonly Event[]) {
    const notices: Notice[] = [];
    for (const row of rows) {
      const source = row.entry;
      if ("fact" in row) {
        const { fact, process } = row;
        this.lives.set(process, facts.advance(this.lives.get(process) ?? facts.empty, fact));
        if (fact._tag !== "exited") continue;
        const { pid, reason } = fact;
        const link = this.links.get(pid);
        if (link?.process === process) {
          this.links.delete(pid);
          const { operation } = link;
          notices.push({ _tag: "link", from: pid, reason, source, operation });
        }
        for (const [ref, watch] of this.watches) {
          if (watch.pid !== pid || watch.process !== process) continue;
          this.watches.delete(ref);
          notices.push({
            _tag: "down",
            message: {
              _tag: "down",
              ref,
              pid,
              reason,
              process,
              ...(fact.decision || fact.local
                ? { owed: (fact.decision ?? fact.local)?._tag === "restart" }
                : {}),
            },
            source,
            operation: watch.operation,
          });
        }
        continue;
      }
      const { body, sender } = row;
      const { name, id, pid } = this.self;
      if (body._tag === "noproc") continue;
      if (body._tag === "exit") {
        // The installed consumer joins this signal to the same final operation.
        if (!this.hosted && source.metadata.jobEnding !== undefined) continue;
        if (
          body.pid === pid &&
          body.process === name &&
          (body.id === undefined || body.id === id)
        ) {
          notices.push({
            _tag: "exit",
            signal: body.signal,
            from: sender._tag === "app" ? undefined : sender.pid,
            source,
            operation: source.id,
          });
        }
        continue;
      }
      if (sender._tag !== "process") continue;
      switch (body._tag) {
        case "monitor": {
          if (sender.id !== id || sender.name !== name || (this.hosted && sender.pid !== pid))
            break;
          const { ref, target } = body;
          const process = nameOf(target);
          const fate = this.lives.get(process)?.fate;
          if (fate?._tag === "live" && (typeof target === "string" || target.pid === fate.pid))
            this.watches.set(ref, { process, pid: fate.pid, operation: source.id });
          else
            notices.push({
              _tag: "down",
              message: { _tag: "down", process, ref, reason: { _tag: "noproc" } },
              source,
              operation: source.id,
            });
          break;
        }
        case "demonitor":
          if (sender.id === id && sender.name === name) this.watches.delete(body.ref);
          break;
        case "link": {
          const fate = this.lives.get(body.process)?.fate;
          if (fate?._tag !== "live" || sender.pid === fate.pid) break;
          // A linked pair has one link. The first operation from this process's own side stands for it, else the first from the other side.
          if (sender.pid === pid && sender.name === name && !this.links.get(fate.pid)?.own)
            this.links.set(fate.pid, { process: body.process, operation: source.id, own: true });
          if (
            fate.pid === pid &&
            body.process === name &&
            isName(sender.name) &&
            !this.links.has(sender.pid)
          )
            this.links.set(sender.pid, { process: sender.name, operation: source.id, own: false });
          break;
        }
        case "unlink":
          if (sender.pid === pid) this.links.delete(body.pid);
          if (body.pid === pid) this.links.delete(sender.pid);
          break;
      }
    }
    return notices;
  }
}
