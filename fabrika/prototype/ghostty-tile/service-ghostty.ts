/**
 * `TerminalCore` over Ghostty's core, through `core.mjs`. The terminal and the call's scratch memory
 * are acquired in scopes, so closing the layer frees them. The layer owns every marker.
 */
import { Effect, Layer, Option, PubSub, Stream } from "effect";

import type { loadGhostty } from "./core.mjs";
import { type Line, type OscSequence, TerminalCore, TerminalError } from "./service.ts";

type Binding = Awaited<ReturnType<typeof loadGhostty>>;
type Mark = ReturnType<ReturnType<Binding["terminal"]>["track"]>;

interface Options {
  readonly cols: number;
  readonly rows: number;
  /** The most lines of history kept, as xterm.js's option of the same name. */
  readonly scrollback: number;
}

/** An OSC the write loop heard: what a watcher gets, and the number it was watching for. */
interface Heard extends OscSequence {
  readonly ident: number;
}

/** The most bytes of one OSC the loop keeps. A longer one is dropped, whole. */
const OSC_MAX_BYTES = 512;

/** An OSC's content is its number, then maybe a semicolon and the data. */
const CONTENT = /^(\d+)(?:;(.*))?$/s;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const failure = (reason: TerminalError["reason"]) => Effect.fail(TerminalError.make({ reason }));
const binding = (cause: unknown) => TerminalError.make({ reason: "binding", cause });
const topic = <A>() => Effect.acquireRelease(PubSub.unbounded<A>(), PubSub.shutdown);

/**
 * Layer that provides `TerminalCore` over one new Ghostty terminal.
 *
 * **Details**
 *
 * `write` is a loop over `ghostty_terminal_vt_write_until`, which stops the library at the start and
 * the end of every OSC. At the end of an OSC someone watches, the loop registers a marker on the
 * cursor's row, then writes the rest. No callback runs and nothing is noted for later. The loop
 * keeps the bytes of a sequence cut by the end of a write until the next write finishes it. After
 * each write and resize the layer asks every marker whether it still has a row, because the library
 * never says so: it only answers when asked.
 *
 * @category layers
 */
export const layer = (
  ghostty: Binding,
  options: Options,
): Layer.Layer<TerminalCore, TerminalError> =>
  Layer.effect(
    TerminalCore,
    Effect.gen(function* () {
      const osc = yield* topic<Heard>();
      const parsed = yield* topic<void>();
      const resized = yield* topic<{ readonly cols: number; readonly rows: number }>();
      const gone = yield* topic<number>();

      // Plain variables, not Refs: a write is one synchronous run, and Effect state would need an
      // Effect in the middle of it.
      let disposed = false;
      let nextId = 0;
      const markers = new Map<number, Mark>();
      const watched = new Map<number, number>();
      const open = { yes: false, parts: [] as Array<Uint8Array>, size: 0, over: false };

      // The library describes its own layout: boundaries, ends, results and the stop's fields.
      const boundary = ghostty.types.GhosttyTerminalBoundary.values;
      const ends = ghostty.types.GhosttyTerminalStringEnd.values;
      const result = ghostty.types.GhosttyResult.values;
      const stopType = ghostty.types.GhosttyTerminalWriteStop;
      const stopAt = stopType.fields;

      // core.mjs has no wrapper for the stop struct, so the layer owns the memory for one.
      const stop = yield* Effect.acquireRelease(
        Effect.sync(() => ghostty.x.ghostty_wasm_alloc(stopType.size) as number),
        (ptr) => Effect.sync(() => ghostty.x.ghostty_wasm_free(ptr, stopType.size)),
      );

      const term = yield* Effect.acquireRelease(
        Effect.try({
          try: () =>
            ghostty.terminal({
              cols: options.cols,
              rows: options.rows,
              scrollbackLines: options.scrollback,
            }),
          catch: binding,
        }),
        (t) =>
          Effect.sync(() => {
            disposed = true;
            markers.clear();
            // Frees every marker still open, then the terminal.
            t.free();
          }),
      );

      /** One call of the library's `write_until` on bytes already in wasm memory. */
      const until = (ptr: number, len: number) => {
        ghostty.dv.setUint32(stop + stopAt.size.offset, stopType.size, true);
        const code: number = ghostty.x.ghostty_terminal_vt_write_until(
          term.ptr,
          ptr,
          len,
          boundary.OSC_START | boundary.OSC_END,
          stop,
        );
        const dv = ghostty.dv;
        return {
          code,
          consumed: dv.getUint32(stop + stopAt.consumed.offset, true),
          reached: dv.getUint32(stop + stopAt.reached.offset, true),
          end: dv.getUint32(stop + stopAt.end.offset, true),
        };
      };

      /** Keep the part of the open sequence that is in `bytes[from, to)`, up to the cap. */
      const keep = (bytes: Uint8Array, from: number, to: number) => {
        if (to <= from) return;
        const room = OSC_MAX_BYTES - open.size;
        if (from + room < to) open.over = true;
        if (room <= 0) return;
        const piece = bytes.slice(from, Math.min(to, from + room));
        open.parts.push(piece);
        open.size += piece.length;
      };

      const forget = () => {
        open.parts = [];
        open.size = 0;
        open.over = false;
      };

      /**
       * The open sequence has ended. Returns what to tell the watchers, after pinning its row. No
       * write is running, so the terminal may be touched freely here.
       */
      const finish = (end: number): Heard | undefined => {
        const clean = end === ends.ST_ESC || end === ends.ST_C1 || end === ends.BEL;
        const joined = new Uint8Array(open.size);
        let at = 0;
        for (const part of open.parts) {
          joined.set(part, at);
          at += part.length;
        }
        const dropped = open.over || !clean;
        open.yes = false;
        forget();
        const found = dropped ? null : CONTENT.exec(decoder.decode(joined));
        if (found === null) return undefined;
        const ident = Number(found[1]);
        if (!watched.has(ident) || term.activeScreen === "alternate") return undefined;
        const markerId = nextId++;
        markers.set(markerId, term.track("active", 0, term.cursor.y));
        return {
          ident,
          data: found[2] ?? "",
          terminator: end === ends.BEL ? "BEL" : "ST",
          markerId,
        };
      };

      /** Write `bytes`, already at `base` in wasm memory, stopping at every OSC boundary. */
      const feed = (bytes: Uint8Array, base: number): Array<Heard> => {
        const heard: Array<Heard> = [];
        let off = 0;
        let from = 0; // where this write's part of an open sequence starts
        while (off < bytes.length) {
          const s = until(base + off, bytes.length - off);
          if (s.code === result.NO_VALUE) {
            // All consumed, no boundary: not an error. A sequence cut by the end is carried on.
            if (open.yes) keep(bytes, from, bytes.length);
            break;
          }
          if (s.code !== result.SUCCESS) throw new Error(`write_until failed: ${s.code}`);
          const at = off + s.consumed;
          if (s.reached & boundary.OSC_END && open.yes) {
            keep(bytes, from, at - 1); // the ending byte is at at-1, and is not content
            const found = finish(s.end);
            if (found !== undefined) heard.push(found);
          }
          if (s.reached & boundary.OSC_START) {
            open.yes = true;
            forget();
            from = at;
          }
          off = at;
        }
        return heard;
      };

      /** Markers that lost their row. Free them and forget them. */
      const sweep = (): Array<number> => {
        const lost: Array<number> = [];
        for (const [id, mark] of markers) {
          if (mark.hasValue) continue;
          markers.delete(id);
          mark.free();
          lost.push(id);
        }
        return lost;
      };

      /** Run a call on the terminal. Refused once the terminal is freed. */
      const guarded = <A>(call: () => A): Effect.Effect<A, TerminalError> =>
        Effect.suspend(() =>
          disposed ? failure("disposed") : Effect.try({ try: call, catch: binding }),
        );

      return {
        write: (data) =>
          Effect.suspend(() => {
            if (disposed) return failure("disposed");
            const bytes = typeof data === "string" ? encoder.encode(data) : data;
            const size = Math.max(bytes.length, 1);
            return Effect.acquireUseRelease(
              Effect.sync(() => {
                const ptr = ghostty.x.ghostty_wasm_alloc(size) as number;
                ghostty.u8.set(bytes, ptr); // after alloc: memory may have grown
                return ptr;
              }),
              (ptr) =>
                Effect.try({
                  try: () => ({ heard: feed(bytes, ptr), lost: sweep() }),
                  catch: binding,
                }),
              (ptr) => Effect.sync(() => ghostty.x.ghostty_wasm_free(ptr, size)),
            ).pipe(
              Effect.flatMap(({ heard, lost }) =>
                PubSub.publishAll(osc, heard).pipe(
                  Effect.andThen(PubSub.publishAll(gone, lost)),
                  Effect.andThen(PubSub.publish(parsed, undefined)),
                  Effect.asVoid,
                ),
              ),
            );
          }),
        resize: (cols, rows) =>
          guarded(() => {
            term.resize(cols, rows);
            return {
              lost: sweep(),
              size: { cols: term.cols as number, rows: term.rows as number },
            };
          }).pipe(
            Effect.flatMap(({ lost, size }) =>
              PubSub.publishAll(gone, lost).pipe(
                Effect.andThen(PubSub.publish(resized, size)),
                Effect.asVoid,
              ),
            ),
          ),
        cols: guarded(() => term.cols as number),
        rows: guarded(() => term.rows as number),
        scrollbackRows: guarded(() => term.historyLength as number),
        getLine: (tag, y) =>
          guarded((): Option.Option<Line> => {
            // The library's `history` space does not stop at the end of history, so the layer does.
            if (y < 0 || (tag === "history" && y >= term.historyLength)) return Option.none();
            const row = term.row(tag, y);
            return row === null
              ? Option.none()
              : Option.some({
                  wrap: row.wrap,
                  wrapContinuation: row.wrapContinuation,
                  translateToString: (trimRight = false) => (trimRight ? row.text : row.full),
                });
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
          guarded(() => {
            const point = markers.get(id)?.point("screen");
            return point === undefined || point === null ? Option.none() : Option.some(point.y);
          }),
        disposeMarker: (id) =>
          guarded(() => {
            const mark = markers.get(id);
            if (mark === undefined) return false;
            markers.delete(id);
            mark.free();
            return true;
          }).pipe(
            Effect.flatMap((did) => (did ? Effect.asVoid(PubSub.publish(gone, id)) : Effect.void)),
          ),
        onWriteParsed: Effect.map(PubSub.subscribe(parsed), Stream.fromSubscription),
        onResize: Effect.map(PubSub.subscribe(resized), Stream.fromSubscription),
        onMarkerDispose: Effect.map(PubSub.subscribe(gone), Stream.fromSubscription),
      };
    }),
  );
