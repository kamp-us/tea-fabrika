/**
 * `TerminalCore` with no WebAssembly: lines in an array. It wraps nothing, prunes nothing and knows
 * one escape code, an OSC (`ESC ]` up to `ESC \` or BEL), which it reports when watched. Everything
 * else is text. Its only job is to show that the contract can be filled another way.
 */
import { Effect, Layer, Option, PubSub, Stream } from "effect";

import { type Line, type OscSequence, TerminalCore, TerminalError } from "./service.ts";

interface Heard extends OscSequence {
  readonly ident: number;
}

const failure = (reason: TerminalError["reason"]) => Effect.fail(TerminalError.make({ reason }));
const topic = <A>() => Effect.acquireRelease(PubSub.unbounded<A>(), PubSub.shutdown);
const CONTENT = /^(\d+)(?:;(.*))?$/s;

/**
 * Layer that provides `TerminalCore` over an array of lines.
 *
 * **Details**
 *
 * A write splits on `\n`, drops `\r`, and appends to the last line. The terminal always has at
 * least `rows` rows, as Ghostty's active area does. A marker is a line number, and lines never move
 * or go, so a resize moves nothing and only `disposeMarker` makes a marker gone. A sequence cut by
 * the end of a write is held until the next write.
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
      const osc = yield* topic<Heard>();
      const parsed = yield* topic<void>();
      const resized = yield* topic<{ readonly cols: number; readonly rows: number }>();
      const gone = yield* topic<number>();
      let disposed = false;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          disposed = true;
        }),
      );
      let size = { cols: options.cols, rows: options.rows };
      let nextId = 0;
      let held = "";
      const lines: Array<string> = [""];
      const markers = new Map<number, number>();
      const watched = new Map<number, number>();
      const total = () => Math.max(lines.length, size.rows);
      const history = () => total() - size.rows;

      const open = <A>(read: () => A): Effect.Effect<A, TerminalError> =>
        Effect.suspend(() => (disposed ? failure("disposed") : Effect.sync(read)));

      const lineOf = (text: string): Line => ({
        wrap: false,
        wrapContinuation: false,
        translateToString: (trimRight = false) => (trimRight ? text : text.padEnd(size.cols)),
      });

      return {
        write: (data) =>
          Effect.suspend(() => {
            if (disposed) return failure("disposed");
            const text = held + (typeof data === "string" ? data : new TextDecoder().decode(data));
            held = "";
            const heard: Array<Heard> = [];
            for (let i = 0; i < text.length; i++) {
              const ch = text.charAt(i);
              if (ch === "\x1b" && i === text.length - 1) {
                held = ch; // a bare ESC at the end: wait for the next write
              } else if (ch === "\x1b" && text.charAt(i + 1) === "]") {
                const st = text.indexOf("\x1b\\", i);
                const bel = text.indexOf("\x07", i);
                const useBel = bel >= 0 && (st < 0 || bel < st);
                const end = useBel ? bel : st;
                if (end < 0) {
                  held = text.slice(i);
                  break;
                }
                const found = CONTENT.exec(text.slice(i + 2, end));
                const ident = found === null ? -1 : Number(found[1]);
                if (found !== null && watched.has(ident)) {
                  const markerId = nextId++;
                  markers.set(markerId, lines.length - 1);
                  heard.push({
                    ident,
                    data: found[2] ?? "",
                    terminator: useBel ? "BEL" : "ST",
                    markerId,
                  });
                }
                i = end + (useBel ? 0 : 1);
              } else if (ch === "\n") {
                lines.push("");
              } else if (ch !== "\r") {
                lines[lines.length - 1] += ch;
              }
            }
            return PubSub.publishAll(osc, heard).pipe(
              Effect.andThen(PubSub.publish(parsed, undefined)),
              Effect.asVoid,
            );
          }),
        resize: (cols, rows) =>
          Effect.suspend(() => {
            if (disposed) return failure("disposed");
            size = { cols, rows };
            return PubSub.publish(resized, size).pipe(Effect.asVoid);
          }),
        cols: open(() => size.cols),
        rows: open(() => size.rows),
        scrollbackRows: open(history),
        getLine: (tag, y) =>
          open(() => {
            // Nothing scrolls, so the viewport is the active area.
            const [from, until] =
              tag === "screen"
                ? [0, total()]
                : tag === "history"
                  ? [0, history()]
                  : [history(), total()];
            const line = from + y;
            return y < 0 || line >= until ? Option.none() : Option.some(lineOf(lines[line] ?? ""));
          }),
        registerOscHandler: (ident) =>
          Effect.suspend(() =>
            disposed
              ? failure("disposed")
              : Effect.gen(function* () {
                  const subscription = yield* PubSub.subscribe(osc);
                  yield* Effect.acquireRelease(
                    Effect.sync(() => watched.set(ident, (watched.get(ident) ?? 0) + 1)),
                    () =>
                      Effect.sync(() => {
                        const left = (watched.get(ident) ?? 1) - 1;
                        if (left > 0) watched.set(ident, left);
                        else watched.delete(ident);
                      }),
                  );
                  return Stream.fromSubscription(subscription).pipe(
                    Stream.filter((heard) => heard.ident === ident),
                    Stream.map(({ data, terminator, markerId }): OscSequence => ({
                      data,
                      terminator,
                      markerId,
                    })),
                  );
                }),
          ),
        markerLine: (id) =>
          open(() => {
            const line = markers.get(id);
            return line === undefined ? Option.none() : Option.some(line);
          }),
        disposeMarker: (id) =>
          open(() => markers.delete(id)).pipe(
            Effect.flatMap((did) => (did ? Effect.asVoid(PubSub.publish(gone, id)) : Effect.void)),
          ),
        onWriteParsed: Effect.map(PubSub.subscribe(parsed), Stream.fromSubscription),
        onResize: Effect.map(PubSub.subscribe(resized), Stream.fromSubscription),
        onMarkerDispose: Effect.map(PubSub.subscribe(gone), Stream.fromSubscription),
      };
    }),
  );
