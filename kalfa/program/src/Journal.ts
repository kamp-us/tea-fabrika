/**
 * The journal: where a process's steps are saved, so a confirmed step never runs twice.
 *
 * **Details**
 *
 * It is a plain service with no default, so a program run without one does not compile. The app picks its backend with a layer:
 * `Journal.layerMemory` keeps steps for the app's life and is lost when the app stops, and `@kalfa/program/ledger` keeps them on the Ledger.
 */
import { Context, type Effect, Layer, type Scope } from "effect";

import { memoryText, onceMore, openOn } from "./internal/journal.ts";
import { TakenOver as TakenOverError } from "./internal/owned.ts";

/**
 * A save refused because the journal was opened again since this copy opened it: the newest open owns it, counted by opens and never by clock.
 * Nothing of the save was written. A life that dies of it ends with the exit reason `taken_over`, and is never restarted.
 *
 * @category errors
 */
export const TakenOver = TakenOverError;

export type TakenOver = TakenOverError;

/**
 * The key of an opened journal. It is named by this package's own files only, so no code outside it can write one by hand.
 *
 * @category models
 */
export declare const OpenedTypeId: unique symbol;

/**
 * One process's opened journal. It is opaque: only this package reads it.
 *
 * @category models
 */
export interface Opened {
  readonly [OpenedTypeId]: true;
}

/**
 * The journal service. Every process opens its own journal, under its journal key.
 *
 * @category services
 */
export class Journal extends Context.Service<
  Journal,
  {
    /**
     * Opens the journal under `key`, for as long as the scope lasts, and counts the open on the journal itself: the newest open owns it, and an
     * older copy's next save is refused with `TakenOver`. A restart on the same open is no new open. A raw run call's key is its program's name;
     * a started child's is its process name, `#` and its start, the same across a supervised child's restarts and new each time the name is
     * started.
     */
    readonly open: (key: string) => Effect.Effect<Opened, never, Scope.Scope>;
  }
>()("@kalfa/program/Journal") {
  /** A save refused because the journal was opened again: the newest open owns it. */
  static readonly TakenOver = TakenOver;

  /**
   * A journal in memory: one log per key, all of it lost when the app stops. A second open of a key takes it over; a process started again on a
   * journal it opened recovers from it.
   */
  static readonly layerMemory: Layer.Layer<Journal> = Layer.sync(Journal, () => {
    const text = memoryText();

    return Journal.of({
      open: (key) => {
        const stream = `journal/${key}`;

        return openOn(text, stream, key, onceMore(stream));
      },
    });
  });
}
