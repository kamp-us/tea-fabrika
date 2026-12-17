import { Effect } from "effect";

import type { FinishedSpan, Store } from "./index.ts";

export interface Memory {
  readonly store: Store;
  readonly read: Effect.Effect<ReadonlyArray<FinishedSpan>>;
}

export const make = (): Memory => {
  const finished: Array<FinishedSpan> = [];
  return {
    store: {
      write: (span) =>
        Effect.sync(() => {
          finished.push(structuredClone(span));
        }),
    },
    read: Effect.sync(() => structuredClone(finished)),
  };
};
