/**
 * `TerminalCore` over Ghostty's core, through `core.mjs`. The terminal, the callback's scratch
 * memory and each marker are acquired in scopes, so closing the layer frees them.
 */
import { Effect, Layer, Option, PubSub, Stream } from "effect";

import type { loadGhostty } from "./core.mjs";
import {
  type Marker,
  type Place,
  type Row,
  type Space,
  TerminalCore,
  TerminalError,
  TerminalEvent,
} from "./service.ts";

type Binding = Awaited<ReturnType<typeof loadGhostty>>;

interface Options {
  readonly cols: number;
  readonly rows: number;
  readonly scrollbackLines: number;
}

/** What the callback saw. It cannot publish: it is a plain function running inside a write. */
interface Heard {
  readonly content: string;
  readonly terminator: "ST" | "BEL";
  readonly truncated: boolean;
  readonly at: Place;
}

/** The layer's own record of one marker. `lost` is set once, when the row is pruned. */
interface Pin {
  readonly id: number;
  readonly mark: ReturnType<ReturnType<Binding["terminal"]>["track"]>;
  released: boolean;
  lost: boolean;
}

const failure = (reason: TerminalError["reason"], cause?: unknown) =>
  Effect.fail(TerminalError.make({ reason, cause }));

/**
 * Layer that provides `TerminalCore` over one new Ghostty terminal.
 *
 * **Details**
 *
 * The callback runs inside `write`. It copies the sequence and the cursor's place into a list and
 * touches nothing else. `write` publishes the list after the library call returns. After each
 * write and resize the layer asks every live marker whether it still has a row, because the
 * library never says so: it only answers when asked.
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
      const bus = yield* Effect.acquireRelease(PubSub.unbounded<TerminalEvent>(), PubSub.shutdown);
      // Plain variables, not Refs: the callback reads them from inside a synchronous wasm call.
      let closed = false;
      let epoch = 0;
      let nextId = 0;
      const pins = new Map<number, Pin>();
      const heard: Array<Heard> = [];

      // core.mjs has no cursor getter, so the layer owns 8 bytes of wasm memory and calls the
      // library's own getter.
      const slot = yield* Effect.acquireRelease(
        Effect.sync(() => ghostty.x.ghostty_wasm_alloc(8) as number),
        (ptr) => Effect.sync(() => ghostty.x.ghostty_wasm_free(ptr, 8)),
      );

      const term = yield* Effect.acquireRelease(
        Effect.try({
          try: () => ghostty.terminal(options),
          catch: (cause) => TerminalError.make({ reason: "binding", cause }),
        }),
        (t) =>
          Effect.sync(() => {
            closed = true;
            t.free();
          }),
      );

      const cursor = (name: "CURSOR_X" | "CURSOR_Y"): number => {
        ghostty.x.ghostty_terminal_get(
          term.ptr,
          ghostty.enumValue("GhosttyTerminalData", name),
          slot,
        );
        return ghostty.dv.getUint16(slot, true);
      };

      term.onUnknownSequence(
        (seq: {
          kind: string;
          content?: string;
          terminator?: "ST" | "BEL";
          truncated?: boolean;
        }) => {
          if (seq.kind !== "osc") return;
          heard.push({
            content: seq.content ?? "",
            terminator: seq.terminator ?? "ST",
            truncated: seq.truncated ?? false,
            // Screen space: the rows already in history, then the cursor's row in the active area.
            at: { x: cursor("CURSOR_X"), y: term.historyLength + cursor("CURSOR_Y"), epoch },
          });
        },
      );

      /** Run a call on the terminal. Refused once the terminal is freed. */
      const guarded = <A>(call: () => A): Effect.Effect<A, TerminalError> =>
        Effect.suspend(() =>
          closed
            ? failure("closed")
            : Effect.try({
                try: call,
                catch: (cause) => TerminalError.make({ reason: "binding", cause }),
              }),
        );

      /** Publish what the last call caused, in the order it happened. */
      const announce = (cause: "write" | "resize") =>
        Effect.suspend(() => {
          const events: Array<TerminalEvent> = heard
            .splice(0)
            .map((h) => TerminalEvent.cases.heard.make(h));
          events.push(TerminalEvent.cases.changed.make({ cause }));
          for (const pin of pins.values()) {
            if (!pin.lost && !pin.mark.hasValue) {
              pin.lost = true;
              events.push(TerminalEvent.cases.markerLost.make({ marker: pin.id }));
            }
          }
          return PubSub.publishAll(bus, events);
        });

      const rowOf = (space: Space, y: number): Option.Option<Row> => {
        if (space === "history" && y >= term.historyLength) return Option.none();
        const row = term.row(space, y);
        return row === null
          ? Option.none()
          : Option.some({ text: row.text, wraps: row.wrap, continues: row.wrapContinuation });
      };

      const alive = (pin: Pin) =>
        Effect.suspend(() => (pin.released || closed ? failure("marker_released") : Effect.void));

      const where = (pin: Pin) =>
        alive(pin).pipe(
          Effect.andThen(
            guarded((): Option.Option<Place> => {
              const point = pin.mark.point("screen");
              return point === null || !pin.mark.hasValue
                ? Option.none()
                : Option.some({ x: point.x, y: point.y, epoch });
            }),
          ),
        );

      const markerOf = (pin: Pin): Marker => ({
        id: pin.id,
        where: where(pin),
        row: where(pin).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.succeed(Option.none<Row>()),
              onSome: (place) => guarded(() => rowOf("screen", place.y)),
            }),
          ),
        ),
      });

      return {
        write: (bytes) => guarded(() => term.write(bytes)).pipe(Effect.andThen(announce("write"))),
        resize: (cols, rows) =>
          guarded(() => term.resize(cols, rows)).pipe(
            Effect.andThen(
              Effect.sync(() => {
                epoch += 1;
              }),
            ),
            Effect.andThen(announce("resize")),
          ),
        size: guarded(() => ({ cols: term.cols as number, rows: term.rows as number })),
        historyLength: guarded(() => term.historyLength as number),
        totalRows: guarded(() => term.totalRows as number),
        row: (space, y) => guarded(() => rowOf(space, y)),
        events: Effect.map(PubSub.subscribe(bus), Stream.fromSubscription),
        mark: (at) =>
          Effect.acquireRelease(
            Effect.suspend(() =>
              at.epoch !== epoch
                ? failure("stale_place")
                : guarded(() => {
                    const pin: Pin = {
                      id: nextId++,
                      mark: term.track("screen", at.x, at.y),
                      released: false,
                      lost: false,
                    };
                    pins.set(pin.id, pin);
                    return pin;
                  }),
            ),
            (pin) =>
              Effect.sync(() => {
                if (pin.released) return;
                pin.released = true;
                pins.delete(pin.id);
                // After the terminal is freed the library has already freed every marker.
                if (!closed) pin.mark.free();
              }),
          ).pipe(Effect.map(markerOf)),
      };
    }),
  );
