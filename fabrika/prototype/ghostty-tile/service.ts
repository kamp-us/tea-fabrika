/**
 * A terminal core as a service: bytes in, rows and markers out, and a stream of what happened. This
 * file is the contract only. It says nothing about WebAssembly, so a drawing that depends on it can
 * run over Ghostty's core (`service-ghostty.ts`) or over anything else that fills it
 * (`service-fake.ts`). Throwaway prototype for ticket 3633.
 */
import { Context, Schema } from "effect";
import type { Effect, Option, Scope, Stream } from "effect";

/**
 * Error for a call the terminal could not answer.
 *
 * **Details**
 *
 * `closed`: the terminal's scope has closed, so its memory is gone. `marker_released`: the marker's
 * scope has closed, or the terminal it sat in has. `stale_place`: the place was read before a resize
 * and the rows have moved since. `binding`: the layer under the service threw.
 *
 * @category errors
 */
export class TerminalError extends Schema.TaggedError<TerminalError>()("TerminalError", {
  reason: Schema.Literals(["closed", "marker_released", "stale_place", "binding"]),
  /** The failure this error translates, kept in memory for diagnosis. */
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * A cell in the whole screen, history first and then the active rows. `epoch` counts the resizes
 * the terminal has had: a place from an older epoch may name a different row now, so `mark` refuses
 * it.
 *
 * @category models
 */
export const Place = Schema.Struct({ x: Schema.Int, y: Schema.Int, epoch: Schema.Int });

export type Place = typeof Place.Type;

/** `screen` is history then the active rows. `history` is only the rows that have scrolled off. */
export type Space = "screen" | "history";

/**
 * One row as plain data. `wraps` is true when the text goes on in the next row, and `continues`
 * when this row goes on from the one above.
 *
 * @category models
 */
export interface Row {
  readonly text: string;
  readonly wraps: boolean;
  readonly continues: boolean;
}

/**
 * A pin on a row that stays on it. A marker is read through itself, never against a terminal, so a
 * marker from one terminal cannot be read against another: no call takes a marker and a terminal
 * together. It is made in a scope. Once that scope closes, or the terminal's does, every read fails
 * with `marker_released`.
 *
 * @category models
 */
export interface Marker {
  readonly id: number;
  /** None: the row it sat on was pruned. */
  readonly where: Effect.Effect<Option.Option<Place>, TerminalError>;
  /** None: the same reason. */
  readonly row: Effect.Effect<Option.Option<Row>, TerminalError>;
}

/**
 * What a terminal tells its watchers. `heard` is an OSC sequence the terminal does not know, with
 * the cell the cursor was on when it arrived. `changed` follows each write and resize. `markerLost`
 * names a marker whose row was pruned.
 *
 * @category models
 */
export const TerminalEvent = Schema.TaggedUnion({
  heard: {
    content: Schema.String,
    terminator: Schema.Literals(["ST", "BEL"]),
    truncated: Schema.Boolean,
    at: Place,
  },
  changed: { cause: Schema.Literals(["write", "resize"]) },
  markerLost: { marker: Schema.Int },
});

export type TerminalEvent = typeof TerminalEvent.Type;

/**
 * Service that is one terminal: write bytes, resize, read rows from the screen and from history,
 * watch events, and pin rows.
 *
 * **Details**
 *
 * `events` subscribes. A watcher sees the events from the moment its Effect ran, in order, so it
 * subscribes before it writes. `mark` takes a place from an event read in the current epoch.
 *
 * @category services
 */
export class TerminalCore extends Context.Service<
  TerminalCore,
  {
    readonly write: (bytes: string | Uint8Array) => Effect.Effect<void, TerminalError>;
    readonly resize: (cols: number, rows: number) => Effect.Effect<void, TerminalError>;
    readonly size: Effect.Effect<{ readonly cols: number; readonly rows: number }, TerminalError>;
    /** Rows that have scrolled off the active area. */
    readonly historyLength: Effect.Effect<number, TerminalError>;
    /** History plus the active rows. */
    readonly totalRows: Effect.Effect<number, TerminalError>;
    /** None when there is no such row. A `history` row never reaches into the active rows. */
    readonly row: (space: Space, y: number) => Effect.Effect<Option.Option<Row>, TerminalError>;
    readonly events: Effect.Effect<Stream.Stream<TerminalEvent>, never, Scope.Scope>;
    readonly mark: (at: Place) => Effect.Effect<Marker, TerminalError, Scope.Scope>;
  }
>()("@kampus/prototype-ghostty-tile/service.TerminalCore") {}
