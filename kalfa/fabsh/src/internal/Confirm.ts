/** The one rule for every answer: what was drawn in full when Enter was pressed is what Enter confirms. */
import type { Program } from "@kalfa/program";
import { Effect, Equal } from "effect";

import type { Kind, Question, Reply } from "../Prompt.ts";
import type { Change } from "./Editor.ts";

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
/**
 * What was on the screen when a key came. `unsure` names what may be there: the pane changed, or a frame is being
 * written, with the question before it and its own. It confirms nothing, and it is not the same as no question.
 */
export type Stamp =
  | { readonly _tag: "full"; readonly shown: Shown }
  | { readonly _tag: "unsure"; readonly questions: readonly [Offer, ...Offer[]] }
  | { readonly _tag: "none" };
/** A key or a new size, and what was on the screen when it came. */
export interface Press {
  readonly change: Change;
  readonly stamp: Stamp;
}
/** The questions a person may have had before them, in full or not. A draft that answers one belongs to it. */
export const onScreen = (stamp: Stamp): readonly Offer[] => {
  switch (stamp._tag) {
    case "full":
      return [stamp.shown.question];
    case "unsure":
      return stamp.questions;
    case "none":
      return [];
  }
};

export const confirms = ({ stamp }: Pick<Press, "stamp">, now: Offer | undefined) =>
  stamp._tag === "full" && now && same(stamp.shown.question, now) ? new Confirmed(now) : undefined;

/** A post reply carries the occurrence id of its authorized echo. */
export type Submit = (
  source: string,
  id: Program.DeliveryId,
  question?: string,
  kind?: Kind,
) => Effect.Effect<Reply & { readonly occurrence?: string }>;
/** Send a line. It answers a question only when an Enter confirmed that question. */
export const deliver =
  (submit: Submit) => (source: string, id: Program.DeliveryId, answer?: Confirmed) =>
    answer ? submit(source, id, answer.question.id, answer.question.kind) : submit(source, id);

/** What the person can see right now. */
export const glass = () => {
  let stamp: Stamp = { _tag: "none" };
  const doubt = (...next: Offer[]) => {
    const [first, ...others] = [...onScreen(stamp), ...next];
    if (first) stamp = { _tag: "unsure", questions: [first, ...others] };
  };
  // The pane changes before its frame does. Until a frame for the last size is written, nothing is known to be in full.
  let size: Change | undefined;
  let drawn: Change | undefined;
  return {
    /** Mark a key as it arrives. A slow read or write may keep it waiting for long after. */
    press: (change: Change): Press => {
      if (change._tag === "resize") {
        size = change;
        doubt();
      }
      return { change, stamp };
    },
    resized: (change: Change) => {
      drawn = change;
    },
    /** Write a frame that has this question in full, or none. */
    frame: <A, E, R>(question: Offer | undefined, write: Effect.Effect<A, E, R>) =>
      Effect.suspend(() => {
        const next = question ? [question] : [];
        if (stamp._tag !== "full" || !question || !same(stamp.shown.question, question))
          doubt(...next);
        return Effect.tap(write, () =>
          Effect.sync(() => {
            if (!question) stamp = { _tag: "none" };
            else if (size === drawn) stamp = { _tag: "full", shown: new Shown(question) };
            else stamp = { _tag: "unsure", questions: [question] };
          }),
        );
      }),
  };
};
