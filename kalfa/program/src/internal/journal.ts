import type { Store } from "@demlik/tea";
import { memoryStore } from "@demlik/tea/mem";
import type { Opened } from "../Journal.ts";

/** The Model a process keeps: one key per state name, each holding that state's encoded value. */
export type Saved = Readonly<Record<string, unknown>>;

/** What one process's place in a journal holds: the store its Model is saved in. */
class Place implements Opened {
  declare readonly "~@kalfa/program/Opened": "~@kalfa/program/Opened";
  readonly store: Store<Saved>;

  constructor(store: Store<Saved>) {
    this.store = store;
  }
}

/** An opened place, made around a store. A journal's open makes its places with this. */
export const fromStore = (store: Store<Saved>): Opened => new Place(store);

/** The store an opened place holds. A place made by anything else is a defect. */
export const storeIn = (opened: Opened): Store<Saved> => {
  if (opened instanceof Place) {
    return opened.store;
  }

  throw new Error("a journal opened a place this package did not make");
};

/** A new, empty place in memory, lost when the process ends. */
export const openMemory = (): Opened => fromStore(memoryStore<Saved>());
