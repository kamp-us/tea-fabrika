import { useSyncExternalStore } from "react";
import { MOMENT, type World, worldA, worldB } from "./data.ts";

// The tryout's stand-in for the host: what the two lines carry, and the one answer a person gives.
//
//   tracker | ticket | trace    the tracker sends the picked ticket's number; the ticket shows it
//                               and sends it on; the trace shows that ticket's lanes
//   who | trace                 who sends the ticket of the row picked; its trace shows that one
//
// In the app these are the host's: each window sends down its pipe, and the answer is a fact on
// the ledger every window reads back. Here the answer changes the moment's world, the same way.

export type Moment = "a" | "b";

interface Shared {
  readonly moment: Moment;
  readonly now: number;
  readonly answered: number | null;
  /** The tracker's pick: the ticket line A carries. */
  readonly ticket: number;
  /** The row `who` has picked, by id. */
  readonly who: string;
}

let shared: Shared = { moment: "a", now: MOMENT.ask.now, answered: null, ticket: 1952, who: "you" };

const listeners = new Set<() => void>();

const set = (next: Shared) => {
  shared = next;
  for (const fn of listeners) {
    fn();
  }
};

export const pickTicket = (n: number) => set({ ...shared, ticket: n });
export const pickWho = (id: string) => set({ ...shared, who: id });

/** A person's answer, saved: the ledger's fact, which every window reads back. */
export const answer = () => set({ ...shared, answered: MOMENT.answeredAt, now: MOMENT.answeredAt });

/** Start the page on a moment: the shots script sets it before the first draw. */
export const startAt = (s: Partial<Shared>) => {
  shared = { ...shared, ...s };
};

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useShared = (): Shared => useSyncExternalStore(subscribe, () => shared);

/** The world as the moment and the answer make it. Kept per state, so a draw reads one object. */
const worlds = new Map<string, World>();

export const worldOf = (s: Shared): World => {
  const key = `${s.moment}/${s.now}/${s.answered}`;
  const known = worlds.get(key);

  if (known !== undefined) {
    return known;
  }

  const w = s.moment === "b" ? worldB() : worldA(s.now, s.answered);
  worlds.set(key, w);
  return w;
};

/** The ticket `who | trace` carries: the picked row's. */
export const whoTicket = (s: Shared): number | null => worldOf(s).who.find((r) => r.id === s.who)?.ticket ?? null;
