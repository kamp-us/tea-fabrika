/**
 * A parked wait: a wait the Ledger object keeps as one row, with nothing running, until its stream grows past `after`. Ready and parked are words of
 * `@kalfa/ledger/cloudflare` only: a caller of the Ledger's `wait` sees neither.
 */
import { Context, type Effect, Schema } from "effect";

import { Revision } from "../Entry.ts";
import type { Failure } from "../Errors.ts";

/**
 * What a wait in the Ledger object answers at once: `Ready` with the head when the stream is already past `after`, or `Parked` when it is not, and the
 * reader is woken once it is.
 *
 * @category models
 */
export const Waited = Schema.Union([
  Schema.TaggedStruct("Ready", { revision: Revision }),
  Schema.TaggedStruct("Parked", {}),
]);

export type Waited = typeof Waited.Type;

/**
 * A wait that never holds anything running in the Ledger object. `reader` is the object the wake goes to, by its name; a wait on a stream no append would
 * take answers `Parked` and keeps nothing, since that stream never grows.
 *
 * @category services
 */
export class ParkedWaits extends Context.Service<
  ParkedWaits,
  {
    readonly wait: (
      reader: string,
      stream: string,
      after: Revision,
    ) => Effect.Effect<Waited, Failure>;
  }
>()("@kalfa/ledger/cloudflare/ParkedWaits") {}
