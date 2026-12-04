import type { Store } from "@demlik/tea";
import { memoryJournal } from "@demlik/tea/mem";
import { eventSourcedStore, type FencedJournal, type Journal as TextJournal } from "@demlik/tea/persistence";
import type { Schema } from "effect";
import type { Opened, OpenedTypeId } from "../Journal.ts";
import { logged, type Model } from "./machine.ts";

/** The states a process keeps: one key per state name, each holding that state's value in its JSON form. */
export type Saved = Readonly<Record<string, Schema.Json>>;

/**
 * What runs each call a life makes on its store, when a place brings one: it calls, and answers what the call answered, or throws. A journal
 * that can read again and try again does it here, inside the one call, so the engine never sees a try that did not take.
 */
export type Guard = <A>(call: () => Promise<A>) => Promise<A>;

/** What one opened place holds: a text journal, the key of this process's log inside it, and the guard around each store call, if any. */
class Log implements Opened {
  declare readonly [OpenedTypeId]: true;
  readonly journal: TextJournal | FencedJournal;
  readonly key: string;
  readonly guard: Guard | undefined;

  constructor(journal: TextJournal | FencedJournal, key: string, guard: Guard | undefined) {
    this.journal = journal;
    this.key = key;
    this.guard = guard;
  }
}

/**
 * An opened place: the log under `key` in a text journal. A journal's open makes its places with this. A fenced journal writes each record only
 * where the log's head still is, and a guard runs each store call of a life.
 */
export const fromJournal = (journal: TextJournal | FencedJournal, key: string, guard?: Guard): Opened =>
  new Log(journal, key, guard);

/** The text journal and the key an opened place holds. A place made by anything else is a defect. */
export const logOf = (opened: Opened): Log => {
  if (opened instanceof Log) {
    return opened;
  }

  throw new Error("a journal opened a place this package did not make");
};

/**
 * A fresh durable store over the place, one for each life, so each life reads the log from its journal: a message is written before its step
 * runs, and the step's answer and its confirmation after.
 */
export const storeFor = (opened: Opened): Store<Model> => lifeOn(opened).store;

const isFenced = (journal: TextJournal | FencedJournal): journal is FencedJournal =>
  "fenced" in journal && journal.fenced;

const fencedStore = (journal: FencedJournal, key: string) =>
  eventSourcedStore(journal, { ...logged, key, fenced: true });

/** The store tea builds over a fenced journal, as the guard wraps it. */
type FencedLog = ReturnType<typeof fencedStore>;

/**
 * The store with each call it makes on its journal run through the guard. Only the members the engine calls are kept, so a call the store makes
 * past them, its own read of what it owes, goes through `readLog` and the guard too.
 */
const guarded = (store: FencedLog, guard: Guard): FencedLog => ({
  logged: store.logged,
  fenced: store.fenced,
  migrate: store.migrate,
  save: (state, msg) => store.save(state, msg),
  saveFenced: (state, version, msg) => store.saveFenced(state, version, msg),
  checkpoint: () => guard(() => store.checkpoint()),
  load: () => guard(() => store.load()),
  loadFenced: () => guard(() => store.loadFenced()),
  readLog: () => guard(() => store.readLog()),
  appendMessage: (message) => guard(() => store.appendMessage(message)),
  commitStep: (step) => guard(() => store.commitStep(step)),
  confirmEffect: (id) => guard(() => store.confirmEffect(id)),
});

/**
 * One life's store over the place, and whether the life found anything on the log when it read it at boot: work run at boot on a log that held
 * records is work run again.
 */
export const lifeOn = (opened: Opened): { readonly store: Store<Model>; readonly found: () => boolean } => {
  const log = logOf(opened);
  const journal = log.journal;
  let found = false;

  const read: TextJournal["read"] = async (stream, after) => {
    const answer = await journal.read(stream, after);

    found ||= answer._tag === "read" && answer.entries.length > 0;

    return answer;
  };

  if (isFenced(journal)) {
    const store = fencedStore(
      {
        fenced: true,
        read,
        append: (stream, records) => journal.append(stream, records),
        appendFenced: (stream, records, expected) => journal.appendFenced(stream, records, expected),
        close: () => journal.close(),
      },
      log.key,
    );

    return { store: log.guard === undefined ? store : guarded(store, log.guard), found: () => found };
  }

  const watched: TextJournal = {
    read,
    append: (stream, records) => journal.append(stream, records),
    close: () => journal.close(),
  };

  return { store: eventSourcedStore(watched, { ...logged, key: log.key }), found: () => found };
};

/** A text journal in memory, lost when the app stops. */
export const memoryText = (): TextJournal => memoryJournal();
