// The checkpointing step of a replacement, fabrika/ (ticket 2996): what moves from the old process's
// checkpoint to its successor's, reading a checkpoint only where the step uses it.
import { type Context, Effect, Option, Schema, Stream } from "effect";
import * as Match from "effect/Match";

import type { History, ProcessStore } from "../../coordination/index.ts";
import type { Origin } from "./supervisor.ts";

/** @internal The turn a crash may cut: an input stepped and about to be appended. */
export const Turn = Schema.TaggedUnion({ prepared: { id: Schema.NonEmptyString } });

type Store = Context.Service.Shape<typeof ProcessStore>;

/**
 * @internal Hands the old process's checkpoint on. A manual restart indexes the old process's
 * accepted turn under it, read from the inbox past `saved.after`. A crash copies the checkpoint to
 * a successor that has none, and reads nothing when the successor already holds one.
 */
export const handOver = <E>(
  origin: Origin,
  previous: Store,
  next: Store,
  inbox: (after: number) => Stream.Stream<History, E>,
) =>
  Match.valueTags(origin, {
    manual: () =>
      Effect.gen(function* () {
        const checkpoint = yield* previous.load;
        // Keep the accepted turn in the index without carrying its rejected model.
        const prepared = Schema.decodeUnknownOption(Turn)(checkpoint?.turn);

        if (
          checkpoint === null ||
          Option.isNone(prepared) ||
          (yield* previous.placedByAny(prepared.value.id)) !== null
        ) {
          return;
        }

        const accepted = yield* Stream.runHead(
          inbox(checkpoint.saved.after).pipe(
            Stream.filter((letter) => letter.id === prepared.value.id),
          ),
        );

        if (Option.isSome(accepted)) {
          const { id, rev, pos } = accepted.value;
          yield* previous.save(checkpoint, [{ id, rev, pos }]);
        }
      }),
    crash: () =>
      Effect.gen(function* () {
        // A successor that already holds a checkpoint keeps it, and neither checkpoint is read.
        if (yield* next.exists) {
          return;
        }

        const checkpoint = yield* previous.load;

        // The turn is the acceptance marker until its letter is indexed.
        if (checkpoint !== null) {
          yield* next.save({ ...checkpoint, cmds: [] });
        }
      }),
  });
