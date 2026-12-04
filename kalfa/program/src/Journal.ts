/**
 * The journal: where a process's steps are saved, so a confirmed step never runs twice.
 *
 * **Details**
 *
 * It is a plain service with no default, so a program run without one does not compile. The app picks its backend with a layer, and this
 * slice has one, `Journal.layerMemory`, which keeps steps for the app's life and is lost when the app stops.
 */
import { Context, Effect, Layer, type Scope } from "effect";
import { fromJournal, memoryText } from "./internal/journal.ts";

/**
 * The key of an opened place. It is named by this package's own files only, so no code outside it can write a place by hand.
 *
 * @category models
 */
export declare const OpenedTypeId: unique symbol;

/**
 * One process's place in a journal. It is opaque: only this package reads it.
 *
 * @category models
 */
export interface Opened {
  readonly [OpenedTypeId]: true;
}

/**
 * The journal service. Every process opens its own place.
 *
 * @category services
 */
export class Journal extends Context.Service<
  Journal,
  {
    /** Opens a new place for one process. Two opens never share what they hold. */
    readonly open: Effect.Effect<Opened, never, Scope.Scope>;
  }
>()("@kalfa/program/Journal") {
  /**
   * A journal in memory: each open is a new, empty place, and all of it is lost when the app stops. A process started again on a place it
   * opened recovers from it.
   */
  static readonly layerMemory: Layer.Layer<Journal> = Layer.sync(Journal, () => {
    const text = memoryText();
    let opened = 0;

    return Journal.of({
      open: Effect.sync(() => {
        opened += 1;

        return fromJournal(text, `journal/${opened}`);
      }),
    });
  });
}
