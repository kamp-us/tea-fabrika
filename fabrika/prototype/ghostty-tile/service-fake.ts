/**
 * `TerminalCore` with no WebAssembly: lines in an array. It wraps nothing, prunes nothing and knows
 * one escape code, an OSC (`ESC ]` up to `ESC \` or BEL), which it reports as heard. Everything else
 * is text. Its only job is to show that the contract can be filled another way.
 */
import { Effect, Layer, Option, PubSub, Stream } from "effect";

import {
  type Marker,
  type Place,
  type Row,
  type Space,
  TerminalCore,
  TerminalError,
  TerminalEvent,
} from "./service.ts";

interface Pin {
  readonly id: number;
  readonly x: number;
  readonly line: number;
  released: boolean;
}

const failure = (reason: TerminalError["reason"]) => Effect.fail(TerminalError.make({ reason }));

/**
 * Layer that provides `TerminalCore` over an array of lines.
 *
 * **Details**
 *
 * A write splits on `\n`, drops `\r`, and appends to the last line. The terminal always has at
 * least `rows` rows, as Ghostty's active area does. A marker is a line number, and lines never
 * move, so a marker never loses its row and a resize moves nothing.
 *
 * @category layers
 */
export const layer = (options: {
  readonly cols: number;
  readonly rows: number;
}): Layer.Layer<TerminalCore> =>
  Layer.effect(
    TerminalCore,
    Effect.gen(function* () {
      const bus = yield* Effect.acquireRelease(PubSub.unbounded<TerminalEvent>(), PubSub.shutdown);
      let closed = false;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          closed = true;
        }),
      );
      let size = { cols: options.cols, rows: options.rows };
      let epoch = 0;
      let nextId = 0;
      const lines: Array<string> = [""];
      const total = () => Math.max(lines.length, size.rows);

      const open = <A>(read: () => A): Effect.Effect<A, TerminalError> =>
        Effect.suspend(() => (closed ? failure("closed") : Effect.sync(read)));

      const rowOf = (space: Space, y: number): Option.Option<Row> => {
        const limit = space === "history" ? total() - size.rows : total();
        return y < 0 || y >= limit
          ? Option.none()
          : Option.some({ text: lines[y] ?? "", wraps: false, continues: false });
      };

      const alive = (pin: Pin) =>
        Effect.suspend(() => (pin.released || closed ? failure("marker_released") : Effect.void));

      const markerOf = (pin: Pin): Marker => {
        const where = alive(pin).pipe(
          Effect.andThen(Effect.sync(() => Option.some<Place>({ x: pin.x, y: pin.line, epoch }))),
        );
        return {
          id: pin.id,
          where,
          row: alive(pin).pipe(Effect.andThen(Effect.sync(() => rowOf("screen", pin.line)))),
        };
      };

      return {
        write: (bytes) =>
          Effect.suspend(() => {
            if (closed) return failure("closed");
            const text = typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes);
            const events: Array<TerminalEvent> = [];
            for (let i = 0; i < text.length; i++) {
              const ch = text.charAt(i);
              if (ch === "\x1b" && text.charAt(i + 1) === "]") {
                const st = text.indexOf("\x1b\\", i);
                const bel = text.indexOf("\x07", i);
                const useBel = bel >= 0 && (st < 0 || bel < st);
                const end = useBel ? bel : st;
                if (end < 0) break;
                events.push(
                  TerminalEvent.cases.heard.make({
                    content: text.slice(i + 2, end),
                    terminator: useBel ? "BEL" : "ST",
                    truncated: false,
                    at: { x: (lines.at(-1) ?? "").length, y: lines.length - 1, epoch },
                  }),
                );
                i = end + (useBel ? 0 : 1);
              } else if (ch === "\n") {
                lines.push("");
              } else if (ch !== "\r") {
                lines[lines.length - 1] += ch;
              }
            }
            events.push(TerminalEvent.cases.changed.make({ cause: "write" }));
            return PubSub.publishAll(bus, events).pipe(Effect.asVoid);
          }),
        resize: (cols, rows) =>
          Effect.suspend(() => {
            if (closed) return failure("closed");
            size = { cols, rows };
            epoch += 1;
            return PubSub.publish(bus, TerminalEvent.cases.changed.make({ cause: "resize" })).pipe(
              Effect.asVoid,
            );
          }),
        size: open(() => size),
        historyLength: open(() => total() - size.rows),
        totalRows: open(total),
        row: (space, y) => open(() => rowOf(space, y)),
        events: Effect.map(PubSub.subscribe(bus), Stream.fromSubscription),
        mark: (at) =>
          Effect.acquireRelease(
            Effect.suspend(() =>
              closed
                ? failure("closed")
                : at.epoch !== epoch
                  ? failure("stale_place")
                  : Effect.sync(() => ({ id: nextId++, x: at.x, line: at.y, released: false })),
            ),
            (pin) =>
              Effect.sync(() => {
                pin.released = true;
              }),
          ).pipe(Effect.map(markerOf)),
      };
    }),
  );
