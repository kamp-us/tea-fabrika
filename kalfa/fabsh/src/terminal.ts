import type { Program } from "@kalfa/program";
import { Clock, Effect, Match, Queue, Stream, Terminal } from "effect";
import { TerminalCapabilities } from "effect/cli";

import { Action, Change, initial, keyboard, openEditor } from "./internal/Editor.ts";
import { format, Row, type Spoken } from "./internal/Rows.ts";
import { screen } from "./internal/Screen.ts";
import type { Reply } from "./Prompt.ts";

export { Row };
export type Action = typeof Action.Type;
/** A post reply carries the occurrence id of its authorized echo. */
export type Submit = (
  source: string,
  id: Program.DeliveryId,
) => Effect.Effect<Reply & { readonly occurrence?: string }>;
type Membership = { readonly joined: boolean; readonly revision: number };
/** A checked page. Acknowledge only after the writer has applied the rows. */
export interface RoomFrame<E, R> {
  readonly membership: Membership;
  readonly rows: readonly Row[];
  readonly peers: ReadonlySet<string>;
  readonly current: Effect.Effect<boolean, E, R>;
  readonly applied: (result: "covered" | "held" | "stale") => Effect.Effect<void>;
}
interface Options<E, R> extends Pick<Spoken, "project" | "room" | "senders"> {
  readonly label: string;
  readonly destination?: string;
  readonly frames?: Stream.Stream<RoomFrame<E, R>, E, R>;
  readonly membership?: Membership;
  readonly roomAction?: (
    action: "join" | "leave" | "history" | "resume",
    revision: number,
  ) => Effect.Effect<void>;
  readonly reader: string;
  readonly submit: Submit;
  /** After input ends, read once more behind the last reply. */
  readonly finalRead?: Effect.Effect<readonly Row[], E, R>;
}
type Entry = typeof Action.cases.entered.Type & { revision: number; at: number };

export const run = Effect.fnUntraced(function* <E, R>(
  options: Options<E, R>,
  rows: Stream.Stream<Row, E, R>,
) {
  const terminal = yield* Terminal.Terminal;
  const { canPrompt, canColor } = yield* TerminalCapabilities.TerminalCapabilities;
  const { label, reader, room, project, senders, submit } = options;
  const output = screen(label, canPrompt, canColor, options.destination);
  let membership = options.membership;
  let deferred = false;
  const render = format(canPrompt && canColor);
  const display = (bytes: string) => (bytes ? terminal.display(bytes) : Effect.void);
  const change = yield* openEditor;
  const key = keyboard();
  const keys = yield* terminal.readInput;
  const sizes = yield* terminal.size;
  yield* Effect.addFinalizer(() => display(output.close()).pipe(Effect.ignore({ log: "Debug" })));
  const commands = yield* Queue.unbounded<Entry>();
  const replies = Stream.fromQueue(commands).pipe(
    Stream.mapEffect((entry) =>
      submit(entry.source, entry.id).pipe(Effect.map((reply) => ({ entry, reply }))),
    ),
  );
  const keyboardInput = Stream.fromQueue(keys).pipe(
    Stream.map(key),
    Stream.filter((v) => v !== undefined),
    Stream.concat(Stream.succeed<Change>({ _tag: "close" })),
  );
  const changes = Stream.merge(
    keyboardInput,
    Stream.fromQueue(sizes).pipe(
      Stream.map(({ columns, rows }): Change => ({ _tag: "resize", columns, rows })),
    ),
  );
  const arrivals = rows.pipe(Stream.map((row) => ({ row })));
  const events = Stream.merge(
    Stream.merge(changes, replies),
    options.frames
      ? Stream.merge(arrivals, options.frames.pipe(Stream.map((frame) => ({ frame }))))
      : arrivals,
  );
  const seen = new Set<string>();
  const mentions = new Map<string, string>();
  const pending = new Set<string>();
  // A final reply can precede its echo or overtake an old pending snapshot.
  // It settles that attempt without consuming its row.
  const answered = new Set<string>();
  let edit = initial;
  let failed = false;
  let latest: Program.DeliveryId | undefined;
  const show = (row: Row) => {
    if (row.room !== room || row.project !== project || ("reader" in row && row.reader !== reader))
      return false;
    if (Row.guards.mention(row)) {
      const previous = mentions.get(row.id);
      if (previous === row.text) return false;
      // A new state or narrower view supersedes the old text in look-back.
      if (previous !== undefined) output.remove(row.id);
      mentions.set(row.id, row.text);
      output.append(row.id, render(row));
      return true;
    }
    if (Row.guards.removed(row)) {
      output.remove(row.id);
      pending.delete(row.id);
      seen.add(row.id);
    } else if (seen.has(row.id)) return false;
    else if (Row.guards.pending(row)) {
      if (answered.has(row.id)) return false;
      pending.add(row.id);
    } else {
      pending.delete(row.id);
      seen.add(row.id);
      output.append(row.id, render(row));
      if (Row.guards.refusal(row)) failed = true;
      if ("offset" in edit.focus) return false;
    }
    return true;
  };
  const paint = (drained: boolean) =>
    display(output.paint(edit, failed, pending.size > 0, drained, membership?.joined));
  let waiting = 0;
  let ended = false;
  yield* events.pipe(
    Stream.runForEachWhile((event) =>
      Effect.gen(function* () {
        if ("frame" in event) {
          const frame = event.frame;
          const changed = membership?.revision !== frame.membership.revision;
          membership = frame.membership;
          let held = false;
          for (const row of frame.rows) {
            if (frame.peers.has(row.id)) {
              // Leave in a different tab can overtake any prior display.
              // Keep peer words out of the log until we can print them.
              if (ended || "offset" in edit.focus || (canPrompt && (!edit.columns || !edit.rows))) {
                held = true;
                deferred = true;
                continue;
              }
              if (!(yield* frame.current)) {
                yield* frame.applied("stale");
                return true;
              }
            }
            if (show(row) && !ended) yield* paint(false);
          }
          if (changed && !ended && "offset" in edit.focus) yield* paint(false);
          yield* frame.applied(held ? "held" : "covered");
          return true;
        } else if ("row" in event) {
          if (!show(event.row)) return true;
        } else if ("reply" in event) {
          waiting--;
          const {
            entry: { source, revision, id, at },
            reply,
          } = event;
          const occurrence = reply.occurrence ?? id;
          const why = Match.valueTags(reply, {
            local: () => undefined,
            accepted: () => undefined,
            pending: () => {
              if (!seen.has(occurrence)) pending.add(occurrence);
              return undefined;
            },
            confirmationRequired: () => "Please confirm this command.",
            refused: ({ fault }) => fault.explanation + (fault.hint ? " " + fault.hint : ""),
          });
          if ("fault" in reply || "entry" in reply) {
            pending.delete(occurrence);
            answered.add(occurrence);
          }
          if (why) {
            const fields = { room, project, id, at };
            output.append(id, render({ ...fields, _tag: "line", senders, text: source }));
            output.append(id, render({ ...fields, _tag: "refusal", text: why, reader }));
            failed = latest === id;
            if (!ended && "fault" in reply && reply.fault.code === "offline")
              edit = (yield* change({ _tag: "restore", revision, text: source })).edit;
          }
        } else {
          if (ended) return true;
          if (
            options.roomAction &&
            membership &&
            deferred &&
            (Change.guards.escape(event) ||
              (Change.guards.resize(event) &&
                !("offset" in edit.focus) &&
                event.columns &&
                event.rows))
          ) {
            deferred = false;
            yield* options.roomAction("resume", membership.revision);
          }
          if ("offset" in edit.focus && options.roomAction && membership) {
            if (Change.guards.insert(event) && !event.pasted) {
              const { joined, revision } = membership;
              if (event.text === "h") {
                deferred = false;
                yield* options.roomAction("history", revision);
                edit = (yield* change({ _tag: "escape" })).edit;
                yield* paint(false);
              }
              if (event.text === (joined ? "l" : "j"))
                yield* options.roomAction(joined ? "leave" : "join", revision);
              return true;
            }
          }
          const frame = yield* change(
            Change.guards.history(event)
              ? { ...event, rows: output.historyRows(edit, membership?.joined) }
              : event,
          );
          edit = frame.edit;
          if (Action.guards.closed(frame.action)) ended = true;
          if (Action.guards.entered(frame.action)) {
            waiting++;
            failed = false;
            latest = frame.action.id;
            yield* Queue.offer(commands, {
              ...frame.action,
              revision: edit.revision,
              at: yield* Clock.currentTimeMillis,
            });
          }
        }
        const drained = ended && waiting === 0;
        if (ended && !drained) return true;
        if (drained && options.finalRead) for (const row of yield* options.finalRead) show(row);
        yield* paint(drained);
        return !drained;
      }),
    ),
  );
}, Effect.scoped);
