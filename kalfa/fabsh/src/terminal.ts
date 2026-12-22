import type { Program } from "@kalfa/program";
import { Clock, Effect, Equal, Match, Queue, Schema, Stream, Terminal } from "effect";
import { TerminalCapabilities } from "effect/cli";

import { complete, Preferences, type Visible } from "./internal/Completion.ts";
import {
  Action,
  Change,
  type Edit,
  graphemes,
  initial,
  keyboard,
  openEditor,
} from "./internal/Editor.ts";
import { exportMenu, type Save } from "./internal/Export.ts";
import type { Selection } from "./internal/LookBack.ts";
import { privateChoice, type Questions } from "./internal/Questions.ts";
import { parse } from "./internal/read.ts";
import { after, type Reminder, type Reminders } from "./internal/Reminders.ts";
import { format, Row, type Spoken, stepLine } from "./internal/Rows.ts";
import { screen } from "./internal/Screen.ts";
import type { Reply } from "./Prompt.ts";
import { Line } from "./Syntax.ts";

export type { Question, Questions } from "./internal/Questions.ts";
export type { Reminder, Reminders } from "./internal/Reminders.ts";
export { Row, Preferences, type Visible };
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
type Completion<R> =
  | { refresh: Effect.Effect<Visible | undefined, never, R> }
  | { invalidate: true };
interface Options<E, R> extends Pick<Spoken, "project" | "room" | "senders"> {
  readonly label: string;
  readonly saveHistory?: Save;
  readonly destination?: string;
  readonly frames?: Stream.Stream<RoomFrame<E, R> | Completion<R>, E, R>;
  readonly membership?: Membership;
  readonly roomAction?: (
    action: "join" | "leave" | "history" | "resume",
    revision: number,
  ) => Effect.Effect<void>;
  readonly reader: string;
  readonly submit: Submit;
  readonly inspect?: (job?: string) => Effect.Effect<readonly Selection[], E, R>;
  readonly readPosts?: Effect.Effect<readonly Row[], E, R>;
  readonly questions?: Questions | undefined;
  readonly reminders?: Reminders | undefined;
  readonly preferences?: Partial<typeof Preferences.Type>;
  /** After input ends, read once more behind the last reply. */
  readonly finalRead?: Effect.Effect<readonly Row[], E, R>;
}
type Entry = typeof Action.cases.entered.Type & {
  revision: number;
  at: number;
  kind: Line["_tag"] | undefined;
};

/** The host serializes changes to visible names with the rows they belong to. */
export const runWithCompletion = Effect.fnUntraced(function* <E, R>(
  options: Options<E, R>,
  rows: Stream.Stream<Row | Completion<R>, E, R>,
) {
  const terminal = yield* Terminal.Terminal;
  const { canPrompt, canColor } = yield* TerminalCapabilities.TerminalCapabilities;
  const { label, reader, room, project, senders, submit } = options;
  const output = screen(label, canPrompt, canColor, options.destination);
  let membership = options.membership;
  let deferred = false;
  const { look } = output;
  const { render, actor } = format(canPrompt && canColor);
  const display = (bytes: string) => (bytes ? terminal.display(bytes) : Effect.void);
  const change = yield* openEditor;
  const files = yield* exportMenu(canPrompt ? options.saveHistory : undefined);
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
  const questions = canPrompt ? options.questions : undefined;
  const choice = privateChoice(canColor, options.preferences?.waiting);
  const input = Stream.merge(changes, replies);
  const updates =
    questions &&
    Stream.succeed(undefined).pipe(
      Stream.concat(questions.changes),
      Stream.mapEffect(() => questions.read.pipe(Effect.map((items) => ({ items })))),
    );
  const reminders = canPrompt ? options.reminders : undefined;
  let reminder: Reminder | undefined;
  const snapshots = yield* Queue.unbounded<{ generation: number; visible: Visible | undefined }>();
  const arrivals = rows.pipe(Stream.map((row) => ({ row })));
  const events = Stream.merge(
    Stream.merge(
      updates ? Stream.merge(updates, input) : input,
      Stream.merge(
        Stream.fromQueue(snapshots),
        reminders
          ? Stream.merge(
              files.replies,
              reminders.changes.pipe(Stream.map((reminder) => ({ reminder }))),
            )
          : files.replies,
      ),
    ),
    options.frames
      ? Stream.merge(
          arrivals,
          options.frames.pipe(
            Stream.map((frame) => ("rows" in frame ? { frame } : { row: frame })),
          ),
        )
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
  let warning: string | undefined;
  let reused: Selection | undefined;
  let visible: Visible | undefined;
  let generation = 0;
  let imports = 0;
  let refresh: Effect.Effect<Visible | undefined, never, R> | undefined;
  const update = Effect.fnUntraced(function* () {
    const stamp = ++generation;
    visible = undefined;
    if (!refresh || imports || !canPrompt) return;
    yield* refresh.pipe(
      Effect.flatMap((visible) => Queue.offer(snapshots, { generation: stamp, visible })),
      Effect.forkScoped,
    );
  });
  const history = new Map<string, Spoken>();
  const speakers = new Map<string, Pick<Spoken, "senders" | "at">>();
  const { guess = "room", place = "below", open = "tab" } = options.preferences ?? {};
  let before: Edit | undefined;
  let openedAt: number | undefined;
  let list = false;
  let dismissed = false;
  let showingAdvice = false;
  let advice: ReturnType<typeof complete> | undefined;
  const next = (event: Change): Change => {
    if ("offset" in edit.focus) return event;
    const { revision, cursor, text } = edit;
    const replace = (range: { start: number; end: number }, text: string): Change => ({
      _tag: "replace",
      revision,
      cursor,
      range,
      text,
    });
    if (!Change.guards.resize(event)) dismissed = false;
    if (Change.guards.tab(event) && text.trim() && advice) {
      openedAt = undefined;
      before ??= edit;
      list = !advice.replacement;
      return advice.replacement ? replace(advice.range, advice.replacement) : event;
    }
    if (Change.guards.escape(event) && before) {
      const old = before;
      dismissed = true;
      before = undefined;
      openedAt = undefined;
      list = false;
      return { _tag: "restore", revision, text: old.text, cursor: old.cursor };
    }
    if (!Change.isAnyOf(["insert", "backspace", "resize"])(event)) {
      before = undefined;
      openedAt = undefined;
      list = false;
    }
    const suffix = output.shownGuess();
    if (Change.guards.right(event) && suffix)
      return replace({ start: text.length, end: text.length }, suffix);
    return event;
  };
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
      output.append({ id: row.id, text: row.text, post: true }, render(row));
      return true;
    }
    if (Row.guards.removed(row)) {
      output.remove(row.id);
      history.delete(row.id);
      speakers.delete(row.id);
      pending.delete(row.id);
      seen.add(row.id);
    } else if (seen.has(row.id)) return false;
    else if (Row.guards.pending(row)) {
      if (answered.has(row.id)) return false;
      pending.add(row.id);
    } else {
      pending.delete(row.id);
      seen.add(row.id);
      if ("senders" in row) speakers.set(row.id, { senders: row.senders, at: row.at });
      if (Row.guards.line(row)) history.set(row.id, row);
      const text = Row.guards.talk(row)
        ? "#" + row.text
        : Row.guards.step(row)
          ? stepLine(row).join("")
          : row.text;
      output.append(
        {
          id: row.id,
          text,
          ...(Row.guards.talk(row)
            ? { source: text, post: true }
            : Row.guards.line(row)
              ? { source: text }
              : {}),
        },
        render(row),
        Row.guards.question(row),
      );
      if (Row.guards.refusal(row)) failed = true;
      if ("offset" in edit.focus) return false;
    }
    return true;
  };
  // Only the post read may revalidate post content. A final read releases pending events.
  const recheck = Effect.fnUntraced(function* (item: Selection) {
    if (item.local) return item;
    if (item.post) {
      if (!options.readPosts) return item;
      const posts = yield* options.readPosts;
      if (
        posts.some(
          (row) =>
            row.id === item.id &&
            (Row.guards.talk(row)
              ? "#" + row.text === item.text
              : Row.guards.mention(row) && row.text === item.text),
        )
      )
        return item;
      output.remove(item.id);
      return;
    }
    if (!options.inspect) return options.readPosts ? undefined : item;
    const fresh = yield* options.inspect();
    return fresh.find(
      (entry) =>
        entry.source === item.source &&
        entry.text === item.text &&
        (entry.id === item.id || entry.occurrences?.includes(item.id)),
    );
  });
  const reminding = () => (membership?.joined ? reminder : undefined);
  const paint = (drained: boolean, refreshing = false, ring = false) => {
    advice = visible
      ? complete(
          edit,
          visible,
          [...history.values()].reverse().sort((a, b) => b.at - a.at),
          senders,
          guess,
          [...speakers.values()].reverse().sort((a, b) => b.at - a.at),
        )
      : undefined;
    const automatic =
      advice &&
      !dismissed &&
      open !== "tab" &&
      advice.range.start < advice.range.end &&
      (open === "word" || edit.text[advice.range.start] === "@");
    const matches = advice?.words ?? [];
    if (openedAt !== undefined && advice && openedAt !== advice.range.start) {
      before = undefined;
      openedAt = undefined;
    }
    if (automatic && matches.length && !before) {
      openedAt = advice?.range.start;
      before = edit;
    }
    const menu =
      (list || automatic) && matches.length
        ? matches.join("  ") + "  (" + matches.length + ")"
        : list
          ? (advice?.hint ?? "")
          : "";
    const faint = advice?.guess;
    // A refresh with nothing to change cannot repaint a blank prompt
    // ahead of the pending marker for the same submission.
    if (refreshing && !showingAdvice && !menu && !faint) return Effect.void;
    showingAdvice = !!menu || !!faint;
    const label = faint?.senders ? "  " + faint.senders.map(actor).join(" + ") : "";
    const bytes = output.paint(
      edit,
      failed,
      pending.size > 0,
      drained,
      place,
      menu,
      faint ? { suffix: faint.suffix, label } : undefined,
      membership?.joined,
      warning,
      choice.view(edit),
      files.controls(),
      reminding(),
    );
    return display((ring ? "\x07" : "") + bytes).pipe(
      Effect.tap(() => Effect.sync(() => look.painted(bytes))),
    );
  };
  let waiting = 0;
  let ended = false;
  const obscured = () =>
    ended ||
    choice.reviewing() ||
    "offset" in edit.focus ||
    (canPrompt && (!edit.columns || !edit.rows));
  const resume = () => {
    if (!deferred || !membership || !options.roomAction || obscured()) return Effect.void;
    deferred = false;
    return options.roomAction("resume", membership.revision);
  };
  yield* events.pipe(
    Stream.runForEachWhile((event) =>
      Effect.gen(function* () {
        if ("saved" in event) {
          if (!ended && files.complete(event)) yield* paint(false);
          return true;
        }
        if ("frame" in event) {
          const frame = event.frame;
          const changed = membership?.revision !== frame.membership.revision;
          membership = frame.membership;
          let held = false;
          for (const row of frame.rows) {
            if (frame.peers.has(row.id)) {
              // Leave in a different tab can overtake any prior display.
              // Keep peer words out of the log until we can print them.
              if (obscured()) {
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
        }
        if ("reminder" in event) {
          const old = reminder;
          // The reason stays until the next key, whatever the count does meanwhile.
          reminder = event.reminder && {
            ...event.reminder,
            gap: event.reminder.gap ?? old?.gap,
          };
          if (!ended && (reminder?.alert || !Equal.equals(old, reminder)))
            yield* paint(false, false, reminder?.alert);
          return true;
        }
        const refreshing = "generation" in event || ("row" in event && !("_tag" in event.row));
        if ("items" in event) {
          if (ended) return true;
          choice.refresh(event.items, yield* Clock.currentTimeMillis);
          yield* resume();
        } else if ("generation" in event) {
          if (event.generation !== generation || ended) return true;
          visible = event.visible;
        } else if ("row" in event) {
          if ("_tag" in event.row) {
            if (!show(event.row)) return true;
          } else {
            refresh = "refresh" in event.row ? event.row.refresh : undefined;
            yield* update();
          }
        } else if ("reply" in event) {
          waiting--;
          const {
            entry: { source, revision, id, at, kind },
            reply,
          } = event;
          const occurrence = reply.occurrence ?? id;
          if (kind === "imports") {
            imports--;
            if (!ended) yield* update();
          }
          const remember = () => {
            if (!kind || kind === "post" || seen.has(occurrence)) return;
            speakers.set(occurrence, { senders, at });
            history.set(occurrence, {
              _tag: "line",
              id: occurrence,
              text: source,
              at,
              project,
              room,
              senders,
            });
          };
          const why = Match.valueTags(reply, {
            local: () => {
              if (kind === "imports") remember();
              return undefined;
            },
            accepted: () => {
              remember();
              return undefined;
            },
            pending: () => {
              if (!seen.has(occurrence)) pending.add(occurrence);
              return undefined;
            },
            confirmationRequired: () => "Please confirm this command.",
            refused: ({ fault }) => {
              const why = fault.explanation + (fault.hint ? " " + fault.hint : "");
              if (!visible || fault.hint) return why;
              const at = graphemes(source.slice(0, fault.range.end)).length;
              const { words, range } = complete(
                { ...initial, text: source, cursor: at },
                visible,
                [],
                senders,
                "off",
              );
              const typed = source.slice(range.start, range.end);
              const matches = words.filter((name) => name.toLowerCase() === typed.toLowerCase());
              return matches.length === 1 && matches[0] !== typed
                ? why + " Did you mean " + matches[0] + "?"
                : why;
            },
          });
          if ("fault" in reply || "entry" in reply) {
            pending.delete(occurrence);
            answered.add(occurrence);
          }
          if (why) {
            const fields = { room, project, id, at };
            output.append(
              { id, text: source, source, local: true },
              render({ ...fields, _tag: "line", senders, text: source }),
            );
            output.append(
              { id, text: why, local: true },
              render({ ...fields, _tag: "refusal", text: why, reader }),
            );
            failed = latest === id;
            if (!ended && "fault" in reply && reply.fault.code === "offline")
              edit = (yield* change({ _tag: "restore", revision, text: source })).edit;
          }
        } else {
          if (ended) return true;
          if (reminder?.gap && !Change.guards.resize(event))
            reminder = { ...reminder, gap: undefined };
          if (
            "offset" in edit.focus &&
            !look.filtering() &&
            !look.inspecting() &&
            (yield* files.handle(event))
          ) {
            yield* paint(false);
            return true;
          }
          if (questions && choice.key(event, edit)) {
            const answer = choice.answer();
            if (answer) choice.done(yield* questions.answer(answer.offer, answer.action));
            yield* resume();
            yield* paint(false);
            return true;
          }
          if (Change.guards.tab(event) && event.back) return true;
          if (
            "offset" in edit.focus &&
            options.roomAction &&
            membership &&
            !look.filtering() &&
            !look.inspecting()
          ) {
            if (Change.guards.insert(event) && !event.pasted) {
              const { joined, revision } = membership;
              if (event.text === "h") {
                deferred = false;
                yield* options.roomAction("history", revision);
                edit = (yield* change({ _tag: "escape" })).edit;
                yield* paint(false);
                return true;
              }
              if (event.text === (joined ? "l" : "j")) {
                yield* options.roomAction(joined ? "leave" : "join", revision);
                return true;
              }
              const now = reminding();
              if (reminders && now && (event.text === "A" || event.text === "M")) {
                const choice = look.choice();
                const mode = event.text === "A" ? after(now.mode) : now.mode;
                if (event.text === "A") yield* reminders.act({ mode });
                else if (choice) yield* reminders.act({ ...choice, revision });
                else return true;
                reminder = { ...now, mode, alert: false, waiting: true, gap: undefined };
                yield* paint(false);
                return true;
              }
            }
          }
          if (
            canPrompt &&
            "offset" in edit.focus &&
            !["escape", "resize", "close", "clear", "eof"].includes(event._tag)
          ) {
            const action = look.move(
              event,
              output.historyRows(edit, membership?.joined, files.controls(), reminding()),
            );
            if (action === "inspect")
              look.show(
                options.inspect
                  ? yield* options.inspect(look.job())
                  : [{ id: "unavailable", text: "Request history unavailable" }],
              );
            else if (action === "copy" || action === "reuse") {
              let item = look.selected();
              if (look.inspecting() && options.inspect)
                item = look.show(yield* options.inspect(look.job()), true);
              else if (item) item = yield* recheck(item);
              if (item && action === "copy" && look.copy())
                yield* display(
                  "\x1b]52;c;" + Schema.encodeSync(Schema.StringFromBase64)(look.copy()) + "\x07",
                );
              if (item?.source !== undefined && action === "reuse") {
                edit = (yield* change({
                  _tag: "reuse",
                  revision: edit.revision,
                  text: item.source,
                })).edit;
                warning = item.warning;
                reused = item;
                yield* resume();
              }
            }
            yield* paint(false);
            return true;
          }
          if (event._tag === "enter" && reused) {
            const old = reused;
            const fresh = yield* recheck(old);
            if (!fresh || fresh.binding !== old.binding) {
              if (fresh) reused = fresh;
              warning = fresh ? "name changed" : "unavailable";
              yield* paint(false);
              return true;
            }
          }
          if (event._tag === "clear" || event._tag === "enter") {
            warning = undefined;
            reused = undefined;
          }
          const frame = yield* change(
            next(
              Change.guards.history(event)
                ? {
                    ...event,
                    rows: output.historyRows(
                      edit,
                      membership?.joined,
                      files.controls(),
                      reminding(),
                    ),
                  }
                : event,
            ),
          );
          edit = frame.edit;
          if (Action.guards.closed(frame.action)) ended = true;
          if (Change.guards.escape(event) || Change.guards.resize(event)) yield* resume();
          if (Action.guards.entered(frame.action)) {
            const node = parse(frame.action.source, "prompt").reading.nodes[0];
            if (node && Line.guards.imports(node)) {
              imports++;
              yield* update();
            }
            waiting++;
            failed = false;
            latest = frame.action.id;
            yield* Queue.offer(commands, {
              ...frame.action,
              kind: node?._tag,
              revision: edit.revision,
              at: yield* Clock.currentTimeMillis,
            });
          }
        }
        const drained = ended && waiting === 0;
        if (ended && !drained) return true;
        if (drained && options.finalRead) for (const row of yield* options.finalRead) show(row);
        yield* paint(drained, refreshing);
        return !drained;
      }),
    ),
  );
}, Effect.scoped);

/** Keep the public row stream usable by adapters that inspect Parameters<typeof run>. */
export const run: <E, R>(
  options: Options<E, R>,
  rows: Stream.Stream<Row, E, R>,
) => ReturnType<typeof runWithCompletion<E, R>> = runWithCompletion;
