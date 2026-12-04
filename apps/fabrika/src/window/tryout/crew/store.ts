import { useSyncExternalStore } from "react";
import { CREW, type Member, NOW, type Step } from "./crew.ts";

// The tryout's stand-in for the host: what the pipe `crew | trace` carries (the member picked)
// and the one answer a person can give here. In the app these are the host's: the crew sends its
// pick down the pipe, and the answer is a fact on the ledger that both windows read back.

export type Answer = "approve" | "no";

interface Shared {
  readonly picked: string;
  readonly answer: Answer | null;
  /** Later: the ask stays yours and stays here; it only stops asking for now. */
  readonly later: boolean;
  /** How many trace windows follow the pick: with none, the crew is alone and keeps the accent. */
  readonly followers: number;
}

let shared: Shared = { picked: "you", answer: null, later: false, followers: 0 };

/** A trace that follows the pick says so while it is open, as a pipe's reader is known to its writer. */
export const follow = (): (() => void) => {
  set({ ...shared, followers: shared.followers + 1 });
  return () => set({ ...shared, followers: shared.followers - 1 });
};
const listeners = new Set<() => void>();

const set = (next: Shared) => {
  shared = next;
  for (const fn of listeners) {
    fn();
  }
};

export const pick = (id: string) => set({ ...shared, picked: id });
export const answer = (a: Answer) => set({ ...shared, answer: a });
export const putOff = () => set({ ...shared, later: true });

/** Start the page on another pick: the shots script sets it before the first draw. */
export const startAt = (id: string, said: Answer | null = null) => {
  shared = { ...shared, picked: id, answer: said };
};

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useShared = (): Shared => useSyncExternalStore(subscribe, () => shared);

/** The crew after the person's answer, if any: the answer is a fact both members' lines read. */
export const crewAfter = (a: Answer | null): readonly Member[] => {
  if (a === null) {
    return CREW;
  }

  const said: Step =
    a === "approve"
      ? { at: NOW, by: "you", mark: "done", text: "approved plan v1" }
      : { at: NOW, by: "you", mark: "refused", text: "said no to plan v1" };
  const next: Step =
    a === "approve"
      ? { at: NOW, by: "@lead", mark: "started", text: "build started, task 1 of 2" }
      : { at: NOW, by: "@lead", mark: "started", text: "plan v2 started" };

  return CREW.map((m) => {
    if (m.id === "you") {
      return {
        ...m,
        state:
          a === "approve"
            ? { tag: "done", did: "approved plan v1 on #7", at: NOW }
            : { tag: "refused", why: "said no to plan v1 on #7", at: NOW },
        steps: [...m.steps, said],
      };
    }

    if (m.id === "lead") {
      return {
        ...m,
        state: { tag: "started", what: a === "approve" ? "building task 1 of 2" : "writing plan v2", since: NOW },
        steps: [...m.steps, said, next],
      };
    }

    return m;
  });
};
