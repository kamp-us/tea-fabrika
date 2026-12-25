/**
 * The same answer as a library, on the lab's kernel as it is. It needs `process.store`, which the kernel marks internal:
 * the public `process.events` never ends and gives no place, so nothing can be built on that alone.
 */
import { Effect, Exit, Schema, Stream } from "effect";

import { Process, type Program } from "../../../../candidates/joined/kalfa/index.ts";

export const said = (p: Process.Process<Program.Any>, from = 0) =>
  Effect.gen(function* () {
    const end = yield* p.store.place;
    if (end < from) return yield* Effect.die(new Error(`${p.id} has not reached ${from}`));
    // The stream never ends, so the place of the newest step is asked first and the reading stops there.
    const steps =
      end === from
        ? []
        : yield* p.store.said(from).pipe(
            Stream.takeUntil(({ at }) => at >= end),
            Stream.runCollect,
          );
    const read = (said: { readonly tag: string; readonly event: Schema.Json }) => {
      const tag = p.program.renamed[said.tag] ?? said.tag;
      const schema = p.program.events[tag];
      const exit =
        schema && Schema.decodeUnknownExit(Schema.toCodecJson(schema) as never)(said.event);
      return exit && Exit.isSuccess(exit)
        ? { _tag: tag, ...(exit.value as object) }
        : new Process.Unreadable(said);
    };
    return {
      events: steps.flatMap(({ at, events }) =>
        events.map((said, index) => ({
          at,
          index,
          tag: p.program.renamed[said.tag] ?? said.tag,
          saved: said.event,
          event: read(said),
        })),
      ),
      next: end,
    };
  });
