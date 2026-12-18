/**
 * Two drawings, each written once against `TerminalCore`. Neither imports a layer or `core.mjs`,
 * and neither knows what is under the service.
 */
import { Effect, Option, Ref, Stream } from "effect";
import type { Scope } from "effect";

import { TerminalCore, type TerminalError } from "./service.ts";

/** Drawing one: the last `count` lines of the screen as plain text, one per line, with their numbers. */
export const lastRows = Effect.fn("drawings.lastRows")(function* (count: number) {
  const core = yield* TerminalCore;
  const total = (yield* core.scrollbackRows) + (yield* core.rows);
  const out: Array<string> = [];

  for (let y = Math.max(0, total - count); y < total; y++) {
    const line = yield* core.getLine("screen", y);
    out.push(
      `${String(y).padStart(4)} | ${Option.match(line, { onNone: () => "(no row)", onSome: (l) => l.translateToString(true) })}`,
    );
  }

  return out.join("\n");
});

/** What drawing two reads from a block: its number and the text of the line its marker is on now. */
export interface BlockLine {
  readonly block: number;
  /** None: the marker is gone, for whatever reason. */
  readonly text: Option.Option<string>;
}

export interface Blocks {
  /** How many blocks the drawing has seen so far. */
  readonly count: Effect.Effect<number>;
  readonly read: Effect.Effect<ReadonlyArray<BlockLine>, TerminalError>;
  readonly render: Effect.Effect<string, TerminalError>;
}

const BLOCK = /^block=(\d+)$/;

const show = ({ block, text }: BlockLine): string =>
  Option.match(text, {
    onNone: () => `block ${block}: (gone)`,
    onSome: (t) =>
      `block ${block}: ${t.length > 44 ? `${t.slice(0, 44)}...` : t} (${t.length} chars)`,
  });

/**
 * Drawing two: a list of blocks. It watches OSC 7770. For each `block=N` the terminal reports it
 * keeps the block's number and the id of the marker the terminal made, and nothing else. When read,
 * it asks the terminal where each marker is and what is on that line. It never makes a marker and
 * never frees one.
 */
export const blocks: Effect.Effect<Blocks, TerminalError, TerminalCore | Scope.Scope> = Effect.gen(
  function* () {
    const core = yield* TerminalCore;
    const seen = yield* Ref.make<
      ReadonlyArray<{ readonly block: number; readonly markerId: number }>
    >([]);
    const stream = yield* core.registerOscHandler(7770);

    yield* stream.pipe(
      Stream.runForEach(({ data, markerId }) => {
        const found = BLOCK.exec(data);
        return found === null
          ? Effect.void
          : Ref.update(seen, (all) => [...all, { block: Number(found[1]), markerId }]);
      }),
      Effect.forkScoped,
    );

    const read: Effect.Effect<ReadonlyArray<BlockLine>, TerminalError> = Effect.gen(function* () {
      const all = yield* Ref.get(seen);
      return yield* Effect.forEach(all, ({ block, markerId }) =>
        core.markerLine(markerId).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.succeed(Option.none<string>()),
              onSome: (y) =>
                core
                  .getLine("screen", y)
                  .pipe(Effect.map((line) => Option.map(line, (l) => l.translateToString(true)))),
            }),
          ),
          Effect.map((text): BlockLine => ({ block, text })),
        ),
      );
    });

    return {
      count: Effect.map(Ref.get(seen), (all) => all.length),
      read,
      render: Effect.map(read, (lines) => lines.map(show).join("\n")),
    };
  },
);
