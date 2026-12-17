/**
 * What one page knows of one pane: the newest output it heard, its own presses still waiting, and the latest refusal of one of them.
 *
 * **Details**
 *
 * A page mints each press's id before it sends, so it knows which `shown` or `refused` entry answers it, and a resend after a dropped socket is
 * one inbox entry. The page folds what it sends and what it hears, and reads no inbox: only the page that sent a press shows it waiting, and a
 * page forgets its waiting presses when it closes.
 */
import { Effect, Option, Schema } from "effect";

import { mint } from "./internal/delivery.ts";
import type { Any } from "./Program.ts";
import type { DeliveryId } from "./Step.ts";
import { type Pressable, pressCodec, type View } from "./ViewDefine.ts";
import type { Heard } from "./ViewEntry.ts";

/**
 * One press this page sent: the id it minted, which is the inbox entry id, and the input.
 *
 * @category models
 */
export interface Press<In> {
  readonly id: DeliveryId;
  readonly input: In;
  /** The input's JSON form, the inbox entry's body. */
  readonly body: Schema.Json;
}

/**
 * What one page knows of one pane.
 *
 * @category models
 */
export interface Page<In, Out> {
  /** The value of the newest `shown` entry it heard, or none before the first. */
  readonly data: Option.Option<Out>;
  /** Its presses that no entry has answered yet, in the order sent. */
  readonly waiting: ReadonlyArray<Press<In>>;
  /** The latest refusal of one of its presses, until it sends again or a `shown` answers one of its presses. */
  readonly refusal: Option.Option<{ readonly press: Press<In>; readonly error: string }>;
}

/**
 * A page that has heard nothing and sent nothing.
 *
 * @category constructors
 */
export const page = <In, Out>(): Page<In, Out> => ({
  data: Option.none(),
  waiting: [],
  refusal: Option.none(),
});

/**
 * A new press: a random UUID for its id, from Effect's `WebCrypto` reference, so it needs nothing, and its body in the inputs' JSON form.
 *
 * @category constructors
 */
export const press = <P extends Any, Node>(
  view: View<P, Node>,
  input: Pressable<P>,
): Effect.Effect<Press<Pressable<P>>> =>
  Effect.gen(function* () {
    const codec = pressCodec(view);

    if (codec === undefined) {
      return yield* Effect.die(new Error("the program reads no input, so a page presses nothing"));
    }

    const body = yield* Effect.orDie(Schema.encodeEffect(codec)(input));
    const id = yield* mint;

    return { id, input, body };
  });

/**
 * This page sent `press`: it waits, and the refusal clears.
 *
 * @category combinators
 */
export const sent = <In, Out>(page: Page<In, Out>, press: Press<In>): Page<In, Out> => ({
  ...page,
  waiting: [...page.waiting, press],
  refusal: Option.none(),
});

/**
 * This page heard one output entry. A `shown` sets the data and answers every waiting press it lists, clearing the refusal when it answers
 * one; a `refused` that names a waiting press of this page answers it and becomes the refusal; any other `refused` changes nothing. Hearing
 * one entry twice gives what hearing it once gave.
 *
 * @category combinators
 */
export const heard = <In, Out>(page: Page<In, Out>, entry: Heard<Out>): Page<In, Out> => {
  if (entry._tag === "shown") {
    const answered = new Set<string>(entry.answers);
    const waiting = page.waiting.filter((one) => !answered.has(one.id));

    return {
      data: Option.some(entry.value),
      waiting,
      refusal: waiting.length < page.waiting.length ? Option.none() : page.refusal,
    };
  }

  const named = page.waiting.find((one) => one.id === entry.answers);

  return named === undefined
    ? page
    : {
        ...page,
        waiting: page.waiting.filter((one) => one.id !== named.id),
        refusal: Option.some({ press: named, error: entry.error }),
      };
};
