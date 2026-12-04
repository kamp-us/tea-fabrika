import type { Store } from "@demlik/tea";
import { memoryJournal } from "@demlik/tea/mem";
import { eventSourcedStore, type Journal as TextJournal } from "@demlik/tea/persistence";
import type { Schema } from "effect";
import type { Opened, OpenedTypeId } from "../Journal.ts";
import { logged, type Model } from "./machine.ts";

/** The states a process keeps: one key per state name, each holding that state's value in its JSON form. */
export type Saved = Readonly<Record<string, Schema.Json>>;

/** What one opened place holds: a text journal, and the key of this process's log inside it. */
class Log implements Opened {
  declare readonly [OpenedTypeId]: true;
  readonly journal: TextJournal;
  readonly key: string;

  constructor(journal: TextJournal, key: string) {
    this.journal = journal;
    this.key = key;
  }
}

/** An opened place: the log under `key` in a text journal. A journal's open makes its places with this. */
export const fromJournal = (journal: TextJournal, key: string): Opened => new Log(journal, key);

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

/**
 * One life's store over the place, and whether the life found anything on the log when it read it at boot: work run at boot on a log that held
 * records is work run again.
 */
export const lifeOn = (opened: Opened): { readonly store: Store<Model>; readonly found: () => boolean } => {
  const log = logOf(opened);
  let found = false;

  const watched: TextJournal = {
    read: async (stream, after) => {
      const read = await log.journal.read(stream, after);

      found ||= read._tag === "read" && read.entries.length > 0;

      return read;
    },
    append: (stream, records) => log.journal.append(stream, records),
    close: () => log.journal.close(),
  };

  return { store: eventSourcedStore(watched, { ...logged, key: log.key }), found: () => found };
};

/** A text journal in memory, lost when the app stops. */
export const memoryText = (): TextJournal => memoryJournal();
