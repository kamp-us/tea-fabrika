// Store doubles and the call that exercises memory seed validation with values past the types.
import type { Failure } from "@kalfa/ledger";
import { Effect, Layer } from "effect";

import { PermissionsUnavailable, RelationshipStore } from "./index.ts";
import * as PermissionsMemory from "./MemoryStore.ts";
import type { Loose } from "./Model.test-support.ts";

/** One kept relationship, as plain text. */
export interface Fact {
  readonly subject: string;
  readonly relation: string;
  readonly object: string;
}

/** The memory store over a loosely typed seed, as a value past the types reaches it. */
export const memory = (model: Loose, facts: ReadonlyArray<Fact>): Layer.Layer<RelationshipStore> =>
  Reflect.apply(PermissionsMemory.layer, undefined, [model, facts]);

/** A count a stand-in store keeps of its reads. */
export interface Reads {
  count: number;
}

/** A store whose every read fails `PermissionsUnavailable` with `reason`, counting the reads. */
export const failingStore = (
  reason: Failure,
  reads: Reads = { count: 0 },
): Layer.Layer<RelationshipStore> =>
  Layer.succeed(RelationshipStore, {
    change: () => Effect.fail(new PermissionsUnavailable({ reason })),
    first: () => Effect.fail(new PermissionsUnavailable({ reason })),
    read: Effect.suspend(() => {
      reads.count += 1;

      return Effect.fail(new PermissionsUnavailable({ reason }));
    }),
  });
