/**
 * Two drawings, each written once against `TerminalCore`. Neither imports a layer or `core.mjs`,
 * and neither knows what is under the service.
 */
import { Effect, Option, Ref, Result, Scope, Stream } from "effect";

import { type Marker, TerminalCore, type TerminalError, TerminalEvent } from "./service.ts";

/** Drawing one: the last `count` rows of the screen as plain text, one per line, with their row numbers. */
export const lastRows = Effect.fn("drawings.lastRows")(function* (count: number) {
  const core = yield* TerminalCore;
  const total = yield* core.totalRows;
  const out: Array<string> = [];

  for (let y = Math.max(0, total - count); y < total; y++) {
    const row = yield* core.row("screen", y);
    out.push(
      `${String(y).padStart(4)} | ${Option.match(row, { onNone: () => "(no row)", onSome: (r) => r.text })}`,
    );
  }

  return out.join("\n");
});

/** One block the drawing heard: its id, and the marker it pinned, or why it could not. */
interface Entry {
  readonly id: number;
  readonly marker: Result.Result<Marker, TerminalError>;
}

/** What drawing two reads from a block: its id and the text of the row its marker is on now. */
export interface BlockLine {
  readonly id: number;
  /** `lost`: the marker's row was pruned. `unpinned`: the marker could not be made. */
  readonly text: Result.Result<Option.Option<string>, TerminalError>;
}

export interface Blocks {
  /** Waits until `count` blocks have been heard and pinned. */
  readonly caughtUp: (count: number) => Effect.Effect<void>;
  readonly read: Effect.Effect<ReadonlyArray<BlockLine>>;
  readonly render: Effect.Effect<string>;
}

const BLOCK = /^7770;block=(\d+)$/;

const show = (line: BlockLine): string =>
  Result.match(line.text, {
    onFailure: (error) => `block ${line.id}: (cannot read: ${error.reason})`,
    onSuccess: Option.match({
      onNone: () => `block ${line.id}: (row pruned)`,
      onSome: (text) =>
        `block ${line.id}: ${text.length > 44 ? `${text.slice(0, 44)}...` : text} (${text.length} chars)`,
    }),
  });

/**
 * Drawing two: a list of blocks. For each `OSC 7770;block=N` the terminal hears, it pins the row
 * the cursor was on and, when read, prints the block's id and the text of the row the pin is on
 * now. The pins live in the scope this runs in.
 */
export const blocks: Effect.Effect<Blocks, never, TerminalCore | Scope.Scope> = Effect.gen(
  function* () {
    const core = yield* TerminalCore;
    const scope = yield* Scope.Scope;
    const entries = yield* Ref.make<ReadonlyArray<Entry>>([]);
    const stream = yield* core.events;

    yield* stream.pipe(
      Stream.runForEach((event) =>
        TerminalEvent.matchOrElse(
          event,
          {
            heard: Effect.fnUntraced(function* ({ content, at }) {
              const found = BLOCK.exec(content);
              if (found === null) return;
              // The place is only good in the epoch it was heard in: `mark` refuses a stale one.
              const marker = yield* Effect.result(Scope.provide(core.mark(at), scope));
              yield* Ref.update(entries, (all) => [...all, { id: Number(found[1]), marker }]);
            }),
          },
          () => Effect.void,
        ),
      ),
      Effect.forkScoped,
    );

    const read: Effect.Effect<ReadonlyArray<BlockLine>> = Effect.gen(function* () {
      const all = yield* Ref.get(entries);
      return yield* Effect.forEach(all, (entry) =>
        Result.match(entry.marker, {
          onFailure: (error) =>
            Effect.succeed<BlockLine>({ id: entry.id, text: Result.fail(error) }),
          onSuccess: (marker) =>
            marker.row.pipe(
              Effect.map((row) => Option.map(row, (r) => r.text)),
              Effect.result,
              Effect.map((text): BlockLine => ({ id: entry.id, text })),
            ),
        }),
      );
    });

    return {
      caughtUp: (count) =>
        Effect.gen(function* () {
          while ((yield* Ref.get(entries)).length < count) yield* Effect.yieldNow;
        }),
      read,
      render: Effect.map(read, (lines) => lines.map(show).join("\n")),
    };
  },
);
