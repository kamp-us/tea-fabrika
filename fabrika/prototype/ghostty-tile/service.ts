/**
 * A terminal core as a service: bytes in, lines and markers out, and a few events. This file is the
 * contract only. It says nothing about WebAssembly, so a drawing that depends on it can run over
 * Ghostty's core (`service-ghostty.ts`) or over anything else that fills it (`service-fake.ts`).
 * Names are xterm.js's where xterm.js has one, and libghostty's for the rest (`service-NOTES.md` has
 * the table). Throwaway prototype for ticket 3633.
 */
import { Context, Schema } from "effect";
import type { Effect, Option, Scope, Stream } from "effect";

/**
 * Error for a call the terminal could not answer.
 *
 * **Details**
 *
 * `disposed`: the terminal's scope has closed, so its memory is gone. `binding`: the layer under the
 * service threw. A marker that is gone is not an error: asking for it gives none.
 *
 * @category errors
 */
export class TerminalError extends Schema.TaggedError<TerminalError>()("TerminalError", {
  reason: Schema.Literals(["disposed", "binding"]),
  /** The failure this error translates, kept in memory for diagnosis. */
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * Which rows a `y` counts in, libghostty's point tags. `screen` is history then the active rows.
 * `history` is only the rows that have scrolled off. `active` is the rows the cursor can reach.
 * `viewport` is the rows on show.
 *
 * @category models
 */
export type PointTag = "active" | "viewport" | "screen" | "history";

/**
 * One line, read now. `wrap` is true when the text goes on in the next line, and `wrapContinuation`
 * when this line goes on from the one above. (xterm.js's `isWrapped` means `wrapContinuation`.)
 *
 * @category models
 */
export interface Line {
  readonly wrap: boolean;
  readonly wrapContinuation: boolean;
  /** The line's text. With `trimRight` the blank cells at the end are left off. */
  readonly translateToString: (trimRight?: boolean) => string;
}

/**
 * An OSC sequence the terminal heard, for a number someone asked to watch.
 *
 * **Details**
 *
 * `data` is what follows the number and its semicolon, as xterm.js hands it over. `markerId` is the
 * marker the terminal registered on the row the cursor was on when the sequence ended. It is made
 * during the write, so it is on the right row whatever happens next.
 *
 * @category models
 */
export interface OscSequence {
  readonly data: string;
  readonly terminator: "ST" | "BEL";
  readonly markerId: number;
}

/**
 * Service that is one terminal: write bytes, resize, read lines, watch OSC numbers, and ask where
 * a marker is.
 *
 * **Details**
 *
 * The terminal makes and owns every marker. A caller holds only an id, which is plain data.
 * `markerLine` gives the marker's line in `screen` space, or none when the marker is gone, whether
 * its line was pruned, it was disposed, or the id never existed. Every call fails with `disposed`
 * once the terminal's scope has closed. An event stream sees events from the moment its Effect ran,
 * in order, so a caller subscribes before it writes. An OSC heard on the alternate screen is not
 * reported, as xterm.js adds markers to the normal buffer only.
 *
 * @category services
 */
export class TerminalCore extends Context.Service<
  TerminalCore,
  {
    readonly write: (data: string | Uint8Array) => Effect.Effect<void, TerminalError>;
    readonly resize: (cols: number, rows: number) => Effect.Effect<void, TerminalError>;
    readonly cols: Effect.Effect<number, TerminalError>;
    readonly rows: Effect.Effect<number, TerminalError>;
    /** The lines that have scrolled off the active area. */
    readonly scrollbackRows: Effect.Effect<number, TerminalError>;
    /** None when there is no such line. A `history` line never reaches into the active rows. */
    readonly getLine: (
      tag: PointTag,
      y: number,
    ) => Effect.Effect<Option.Option<Line>, TerminalError>;
    /** Watch OSC `ident`. The watch ends when the scope closes. */
    readonly registerOscHandler: (
      ident: number,
    ) => Effect.Effect<Stream.Stream<OscSequence>, TerminalError, Scope.Scope>;
    /** The marker's line in `screen` space, or none. */
    readonly markerLine: (id: number) => Effect.Effect<Option.Option<number>, TerminalError>;
    /** Does nothing for a marker that is gone. */
    readonly disposeMarker: (id: number) => Effect.Effect<void, TerminalError>;
    /** Once after each write. */
    readonly onWriteParsed: Effect.Effect<Stream.Stream<void>, never, Scope.Scope>;
    readonly onResize: Effect.Effect<
      Stream.Stream<{ readonly cols: number; readonly rows: number }>,
      never,
      Scope.Scope
    >;
    /** The id of each marker that goes: pruned or disposed. Once per marker. */
    readonly onMarkerDispose: Effect.Effect<Stream.Stream<number>, never, Scope.Scope>;
  }
>()("@kampus/prototype-ghostty-tile/service.TerminalCore") {}
