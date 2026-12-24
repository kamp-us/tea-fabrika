/** The one rule for every answer: what was drawn in full when Enter was pressed is what Enter confirms. */
import type { Program } from "@kalfa/program";
import { Effect, Equal } from "effect";

import type { Kind, Question, Reply } from "../Prompt.ts";
import type { Change } from "./Editor.ts";
import type { Sent } from "./Unanswered.ts";

/** A line that answers a waiting question. A restart is one row: its line, then in `tail` who may answer and for how long it waits. */
export type Offer = Question & { readonly kind: Kind; readonly tail?: string };
/** Which question it is. A script's id also says, behind the dot, which facts its person read. */
export const keyOf = ({ kind, id }: Pick<Offer, "kind" | "id">) =>
  kind === "script" ? id.split(".")[0]! : id;
/** The same question with the same facts. How long it has waited by now is none of them, and a restart has only its line. */
export const same = (a: Offer, b: Offer) =>
  a.kind === b.kind &&
  a.id === b.id &&
  a.line === b.line &&
  (a.kind === "restart" || Equal.equals(a.details, b.details));

/** A question that is on the screen in full. Only `glass` makes one. */
class Shown {
  readonly #question: Offer;
  constructor(question: Offer) {
    this.#question = question;
  }
  get question() {
    return this.#question;
  }
}
/** A question that its person saw in full when they pressed Enter, and that still says the same. Only `confirms` makes one. */
class Confirmed {
  readonly #question: Offer;
  constructor(question: Offer) {
    this.#question = question;
  }
  get question() {
    return this.#question;
  }
}
export type { Confirmed, Shown };
/** A key or a new size, and what was on the screen when it came. */
export interface Press {
  readonly change: Change;
  /** The question that was there in full. Only that one can be confirmed. */
  readonly shown: Shown | undefined;
  /** Every question that may have been listed there, the marked one first. A draft that answers one belongs to it. */
  readonly listed: readonly Offer[];
}

export const confirms = ({ shown }: Pick<Press, "shown">, now: Offer | undefined) =>
  shown && now && same(shown.question, now) ? new Confirmed(now) : undefined;

/** A post reply carries the occurrence id of its authorized echo, and the reply to a start that left carries its send. */
export type Submit = (
  source: string,
  id: Program.DeliveryId,
  question?: string,
  kind?: Kind,
) => Effect.Effect<Reply & { readonly occurrence?: string; readonly sent?: Sent }>;
/** Send a line. It answers a question only when an Enter confirmed that question. */
export const deliver =
  (submit: Submit) => (source: string, id: Program.DeliveryId, answer?: Confirmed) =>
    answer ? submit(source, id, answer.question.id, answer.question.kind) : submit(source, id);

/** What the person can see right now. */
export const glass = () => {
  let shown: Shown | undefined;
  let listed: readonly Offer[] = [];
  // The pane changes before its frame does. Until a frame for the last size is written, nothing is known to be in full.
  let size: Change | undefined;
  let drawn: Change | undefined;
  return {
    /** Mark a key as it arrives. A slow read or write may keep it waiting for long after. */
    press: (change: Change): Press => {
      if (change._tag === "resize") {
        size = change;
        shown = undefined;
      }
      return { change, shown, listed };
    },
    resized: (change: Change) => {
      drawn = change;
    },
    /** Write a frame that lists these questions, and has this one in full, or none. */
    frame: <A, E, R>(
      question: Offer | undefined,
      list: readonly Offer[],
      write: Effect.Effect<A, E, R>,
    ) =>
      Effect.suspend(() => {
        if (!shown || !question || !same(shown.question, question)) shown = undefined;
        // Until it is written, the frame before it may be there still.
        listed = [...listed, ...list];
        return Effect.tap(write, () =>
          Effect.sync(() => {
            listed = list;
            if (question && size === drawn) shown = new Shown(question);
          }),
        );
      }),
  };
};
