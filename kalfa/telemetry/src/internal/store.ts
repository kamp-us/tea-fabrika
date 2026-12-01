import type { Effect } from "effect";
import type { FinishedSpan } from "../FinishedSpan.ts";

export interface Store<E = never> {
  readonly write: (span: FinishedSpan) => Effect.Effect<void, E>;
}
