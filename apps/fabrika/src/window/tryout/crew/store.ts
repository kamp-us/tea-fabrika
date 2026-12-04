import { useSyncExternalStore } from "react";
import { CREW, type Member, NOW, SEVEN_ASK, type Step } from "./crew.ts";

// The tryout's stand-in for the host: what the pipe `crew | inbox | trace` carries, and the one
// answer a person can give. The crew writes its pick; the inbox passes it on, or its own pick of a
// question once you make one; the trace reads what reaches it. In the app these are the host's:
// each window sends down the pipe, and the answer is a fact on the ledger every window reads back.

export type Answer = "approve" | "no";

/** Who picked last on the pipe: the trace shows the crew's member, or the inbox's question's. */
type From = { readonly by: "crew"; readonly member: string } | { readonly by: "inbox"; readonly question: string };

interface Shared {
  readonly from: From;
  /** The crew's pick: the row it marks, whatever the inbox does downstream. */
  readonly picked: string;
  readonly answer: Answer | null;
  /** Later: the question stays yours and stays in the inbox; it only stops asking for now. */
  readonly later: boolean;
  /** How many inboxes are drawn: with none on screen, the crew's row keeps the your-turn accent. */
  readonly inboxes: number;
}

let shared: Shared = {
  from: { by: "crew", member: "you" },
  picked: "you",
  answer: null,
  later: false,
  inboxes: 0,
};

const listeners = new Set<() => void>();

const set = (next: Shared) => {
  shared = next;
  for (const fn of listeners) {
    fn();
  }
};

/** An inbox says it is drawn while it is mounted, as a pipe's reader is known to its writer. */
export const drawn = (): (() => void) => {
  set({ ...shared, inboxes: shared.inboxes + 1 });
  return () => set({ ...shared, inboxes: shared.inboxes - 1 });
};

export const pick = (id: string) => set({ ...shared, picked: id, from: { by: "crew", member: id } });
export const pickQuestion = (id: string) => set({ ...shared, from: { by: "inbox", question: id } });
export const answer = (a: Answer) => set({ ...shared, answer: a });
export const putOff = () => set({ ...shared, later: true });

/** The member the trace shows: what reached the end of the pipe. */
export const shownOf = (s: Shared): string =>
  s.from.by === "crew" ? s.from.member : s.from.question === SEVEN_ASK.id ? SEVEN_ASK.about : s.picked;

/** Start the page on another pick: the shots script sets it before the first draw. */
export const startAt = (id: string, said: Answer | null = null) => {
  shared = { ...shared, picked: id, from: { by: "crew", member: id }, answer: said };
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
