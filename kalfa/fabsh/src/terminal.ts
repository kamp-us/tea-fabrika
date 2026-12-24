import type { Program } from "@kalfa/program";
import { Clock, Deferred, Effect, Equal, Match, Queue, Schema, Stream, Terminal } from "effect";
import { CliOutput, TerminalCapabilities } from "effect/cli";

import { complete, Preferences, type Visible } from "./internal/Completion.ts";
import { Action, Change, graphemes, initial, keyboard, openEditor } from "./internal/Editor.ts";
import { exportMenu, type Save } from "./internal/Export.ts";
import type { Selection } from "./internal/LookBack.ts";
import { privateChoice, type Questions } from "./internal/Questions.ts";
import { answerLine, parse, read } from "./internal/read.ts";
import { after, counts, type Reminder, type Reminders } from "./internal/Reminders.ts";
import { safe, format, Row, type Spoken, stepLine } from "./internal/Rows.ts";
import { fit, screen } from "./internal/Screen.ts";
import { type Sent, unanswered } from "./internal/Unanswered.ts";
import type { Reply } from "./Prompt.ts";
import { Line } from "./Syntax.ts";

export type { Question, Questions } from "./internal/Questions.ts";
export type { Reminder, Reminders } from "./internal/Reminders.ts";
export type { Sent } from "./internal/Unanswered.ts";
export { Row, Preferences, type Visible };
export type Action = typeof Action.Type;
/** A post reply carries the occurrence id of its authorized echo, and the reply to a start that left carries its send. */
export type Submit = (
  source: string,
  id: Program.DeliveryId,
  question?: string,
) => Effect.Effect<Reply & { readonly occurrence?: string; readonly sent?: Sent }>;
type Question = NonNullable<Extract<Reply, { _tag: "confirmationRequired" }>["question"]>;
/** A line that answers a waiting question. With `tail` it is one row by itself: the line, then who may answer and for how long it waits. */
type Offer = Question & { readonly tail?: string };
/** The same question, however long it has waited by now. */
const same = (a: Offer | undefined, b: Offer | undefined) =>
  !!a && !!b && a.id === b.id && a.line === b.line && Equal.equals(a.details, b.details);
type Membership = { readonly joined: boolean; readonly revision: number };
/** A checked page. Acknowledge only after the writer has applied the rows. */
export interface RoomFrame<E, R> {
  readonly membership: Membership;
  readonly rows: readonly Row[];
  readonly peers: ReadonlySet<string>;
  /** The send that a row answers, by the row's id. Its state leaves in the paint that prints the row. */
  readonly answers?: ReadonlyMap<string, string>;
  readonly current: Effect.Effect<boolean, E, R>;
  readonly applied: (result: "covered" | "held" | "stale") => Effect.Effect<void>;
}
type Completion<R> =
  | { sent: readonly Sent[]; lines?: readonly Row[] }
  | { refresh: Effect.Effect<Visible | undefined, never, R> }
  | { invalidate: true; recheck?: boolean };
type Notice = typeof Row.cases.notice.Type;
type Checked = readonly { id: string; actor: string; text: string }[];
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
  readonly refresh?: Submit;
  /** The host names the starts that left and have no answer, so a typed one is followed from Enter on. */
  readonly followsStarts?: boolean;
  /** Hears which lines about a start or a waiting launch are on the screen, by their ids in `sent` and `lines`. */
  readonly printed?: (ids: readonly string[]) => Effect.Effect<void>;
  readonly readNotices?: Effect.Effect<Checked | undefined, E, R>;
  readonly recovered?: Effect.Effect<readonly Offer[] | undefined, E, R>;
  readonly reminders?: Reminders | undefined;
  readonly preferences?: Partial<typeof Preferences.Type>;
  /** After input ends, read once more behind the last reply. */
  readonly finalRead?: Effect.Effect<readonly Row[], E, R>;
}
type Entry = typeof Action.cases.entered.Type & {
  revision: number;
  at: number;
  question?: string;
  kind: Line["_tag"] | undefined;
};

/** The host serializes changes to visible names with the rows they belong to. */
export const runWithCompletion = Effect.fnUntraced(function* <E, R>(
  options: Options<E, R>,
  rows: Stream.Stream<Row | Completion<R>, E, R>,
) {
  const terminal = yield* Terminal.Terminal;
  const { canPrompt, canColor } = yield* TerminalCapabilities.TerminalCapabilities;
  const { label, reader, room, project, senders, submit, readNotices } = options;
  const output = screen(label, canPrompt, canColor, options.destination ?? "", room);
  let membership = options.membership;
  let deferred = false;
  const { look } = output;
  const { render, actor } = format(canPrompt && canColor);
  // Reads run alongside the keyboard. A completed write can have held the
  // writer while a private result sat in the queue.
  let writes = 0;
  const display = (bytes: string) =>
    bytes
      ? terminal.display(bytes).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              writes++;
            }),
          ),
        )
      : Effect.void;
  const change = yield* openEditor;
  const files = yield* exportMenu(canPrompt ? options.saveHistory : undefined);
  const key = keyboard();
  const keys = yield* terminal.readInput;
  const sizes = yield* terminal.size;
  yield* Effect.addFinalizer(() => display(output.close()).pipe(Effect.ignore({ log: "Debug" })));
  const commands = yield* Queue.unbounded<Entry>();
  const replies = Stream.fromQueue(commands).pipe(
    Stream.mapEffect((entry) =>
      submit(entry.source, entry.id, entry.question).pipe(
        Effect.map((reply) => ({ entry, reply })),
      ),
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
  const starts = unanswered(options.preferences?.sentAfter, options.preferences?.waiting);
  const dues = yield* Queue.unbounded<{ due: true }>();
  let now = yield* Clock.currentTimeMillis;
  let paintedStarts: readonly string[] = [];
  /** Lines the host waits to hear of, which no frame has written yet. */
  const unwritten = new Set<string>();
  const input = Stream.merge(Stream.merge(changes, replies), Stream.fromQueue(dues));
  const updates =
    questions &&
    Stream.succeed(undefined).pipe(
      Stream.concat(questions.changes),
      Stream.mapEffect(() => questions.read.pipe(Effect.map((shares) => ({ shares })))),
    );
  const reminders = canPrompt ? options.reminders : undefined;
  let reminder: Reminder | undefined;
  const snapshots = yield* Queue.unbounded<{ generation: number; visible: Visible | undefined }>();
  const seen = new Set<string>();
  const mentions = new Map<string, string>();
  const pending = new Set<string>();
  // A final reply can precede its echo or overtake an old pending snapshot.
  // It settles that attempt without consuming its row.
  const answered = new Set<string>();
  let edit = initial;
  let failed = false;

  const offers = new Map<string, Offer>();
  const sourceOf = new Map<string, Entry>();
  const displayQuestion = ({ id, at }: Entry, offer: Offer) => {
    if (readNotices && canPrompt) return;
    output.remove(id);
    for (const text of [...offer.details, offer.line])
      output.append(
        { id, text },
        render({ project, room, id, at, senders, _tag: "question", text }),
        true,
        true,
      );
  };
  // The binding belongs to the draft, including an undo of that draft.
  // Its display and authority always come from the current offers.
  const bind = (offer: Offer | undefined) => offer && { id: offer.id, line: offer.line };
  let selected: ReturnType<typeof bind>;
  let cycling = false;
  let painted: Offer | undefined;
  const answer = () => {
    if (!offers.size) return;
    const line = answerLine(read(edit.text, "prompt"));
    if (selected?.line === line) return offers.get(selected.id);
    return [...offers.values()].find((offer) => offer.line === line);
  };
  const remove = Effect.fnUntraced(function* (offer: Offer) {
    if (before?.binding?.id === offer.id) {
      before = undefined;
      list = false;
      openedAt = undefined;
    }
    const bound = answer()?.id === offer.id;
    offers.delete(offer.id);
    const source = sourceOf.get(offer.id);
    if (source) output.remove(source.id);
    sourceOf.delete(offer.id);
    if (bound) {
      selected = undefined;
      before = undefined;
      list = false;
      openedAt = undefined;
      edit = (yield* change({ _tag: "clear" })).edit;
    }
  });
  const above = (offer: Offer) => (offer.tail === undefined ? offer.details.map(safe) : []);
  const choiceRow = (offer: Offer, marked: boolean) => {
    if (offer.tail === undefined) return (marked ? "? Tab  " : "?      ") + safe(offer.line);
    const line = (marked ? "? <tab> " : "?       ") + safe(offer.line);
    // A narrow pane loses the end of the row, never the line that answers.
    return fit(graphemes(line + "   " + safe(offer.tail)), edit.columns - 1);
  };
  const fits = (offer: Offer, rows: number) =>
    canPrompt &&
    !("offset" in edit.focus) &&
    rows >= above(offer).length + 2 &&
    [(offer.tail === undefined ? "? Tab  " : "? <tab> ") + offer.line, ...above(offer)].every(
      (line) => CliOutput.displayWidth(safe(line)) < edit.columns,
    );
  const held = (menu: string) => {
    const rows = edit.rows - (menu && place !== "inline" ? 1 : 0);
    painted = undefined;
    const offer = selected ? offers.get(selected.id) : offers.values().next().value;
    if (choice.reviewing() || !checked || !offer || rows < 2 || (menu && place === "over"))
      return [];
    if (!fits(offer, rows)) return edit.columns > 25 ? ["Enlarge to confirm."] : [];
    painted = offer;
    const list = [...offers.values()];
    const count = Math.min(3, rows - above(offer).length - 1);
    const first = Math.max(0, list.indexOf(offer) - count + 1);
    const choices = list.slice(first, first + count).map((q) => choiceRow(q, q.id === offer.id));
    const extra = list.length - first - count;
    if (extra > 0) {
      const last = choices.length - 1;
      const text = choices[last] + " +" + extra + " more";
      if (CliOutput.displayWidth(text) < edit.columns) choices[last] = text;
    }
    return [
      ...above(offer),
      ...choices.filter((line) => CliOutput.displayWidth(line) < edit.columns),
    ];
  };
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
  const snapshot = () => ({ edit, binding: selected });
  let before: ReturnType<typeof snapshot> | undefined;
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
    if (Change.guards.tab(event) && !event.back && text.trim() && advice) {
      openedAt = undefined;
      before ??= snapshot();
      list = !advice.replacement;
      return advice.replacement ? replace(advice.range, advice.replacement) : event;
    }
    if (Change.guards.escape(event) && before) {
      const old = before.edit;
      selected = before.binding;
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
  // Check just one printable outcome at a time. The next check starts
  // after the write, even when output is slower than the room reader.
  const receipts = new Map<string, { row: Notice; end: string; actor?: string }>();
  const queued = new Map<string, Notice>();
  const check = yield* Queue.unbounded<Notice>();
  const checks = Stream.fromQueue(check).pipe(
    Stream.mapEffect((notice) => {
      const before = writes;
      return Effect.map(readNotices ?? Effect.succeed(undefined), (items) => ({
        notice,
        items,
        before,
      }));
    }),
  );
  const current = (row: Notice, items: Checked | undefined) => {
    if (!items) return false;
    const receipt = receipts.get(row.id);
    if (receipt?.row === row) {
      const released = items.find((item) => item.id === receipt.end);
      // A released job supersedes a reply that still says it is ending.
      return row.id === receipt.end
        ? !!released && (!receipt.actor || released.actor === receipt.actor)
        : !released;
    }
    return items.some(
      ({ id, actor, text }) =>
        id === row.id &&
        row.senders.length === 1 &&
        actor === row.senders[0].id &&
        text === row.text,
    );
  };
  const show = (row: Row, approved = false) => {
    if (row.room !== room || row.project !== project || ("reader" in row && row.reader !== reader))
      return false;
    if (Row.guards.mention(row) || Row.guards.request(row)) {
      const previous = mentions.get(row.id);
      if (previous === row.text) return false;
      // A new state or narrower view supersedes the old text in look-back.
      if (previous !== undefined) output.remove(row.id);
      mentions.set(row.id, row.text);
      const own = Row.guards.request(row) ? { local: true } : { post: true };
      output.append({ id: row.id, text: row.text, ...own }, render(row));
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
      const transient = Row.guards.notice(row) && row.transient;
      if (transient) {
        if (
          choice.reviewing() ||
          "offset" in edit.focus ||
          (canPrompt && (!edit.columns || !edit.rows))
        )
          return false;
        if (readNotices && !approved) {
          if (!ended && !queued.has(row.id)) {
            queued.set(row.id, row);
            if (queued.size === 1) Queue.offerUnsafe(check, row);
          }
          return false;
        }
      }
      pending.delete(row.id);
      seen.add(row.id);
      receipts.delete(row.id);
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
        transient,
      );
      if (Row.guards.refusal(row)) failed = true;
      if ("offset" in edit.focus) return false;
    }
    return true;
  };
  // Only the post read may revalidate post content. A final read releases pending events.
  const recheckSelection = Effect.fnUntraced(function* (item: Selection) {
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
  // Only the writer may change the offers. A wake starts a read alongside
  // the keyboard. Discard a late result after a newer wake, reply or answer.
  let version = 0;
  let checked = true;
  const inspect = Effect.fnUntraced(function* (direct: Map<string, Entry>) {
    let recovered = options.recovered ? yield* options.recovered : [];
    // An offer may have changed in transit, even when the room is still readable.
    if (recovered?.length && readNotices && options.recovered) recovered = yield* options.recovered;
    if (!recovered) return;
    const current = new Map(recovered.map((offer) => [offer.id, offer]));
    for (const [id, source] of direct) {
      if (!options.refresh) {
        const saved = offers.get(id);
        if (saved) current.set(id, saved);
        continue;
      }
      const fresh = yield* options.refresh(source.source, source.id);
      if (fresh._tag === "pending" || (fresh._tag === "refused" && fresh.fault.code === "offline"))
        return;
      if (fresh._tag === "confirmationRequired" && fresh.question?.id === id)
        current.set(id, fresh.question);
    }
    // A delayed control reply can arrive after the original read ended.
    if (current.size && readNotices && !(yield* readNotices)) return;
    return current;
  });
  const apply = Effect.fnUntraced(function* (current: Effect.Success<ReturnType<typeof inspect>>) {
    checked = !!current;
    if (!current) {
      for (const source of sourceOf.values()) output.remove(source.id);
      return;
    }
    for (const [id, offer] of offers) if (!current.has(id)) yield* remove(offer);
    for (const [id, offer] of current) {
      const source = sourceOf.get(id);
      if (source && (!canPrompt || !Equal.equals(offers.get(id), offer)))
        displayQuestion(source, offer);
      offers.set(id, offer);
    }
  });
  // Interrupting a live exchange closes the shared connection. Let it finish
  // and keep only the newest pending read while the keyboard stays active.
  const requests = yield* Queue.sliding<{ version: number; direct: Map<string, Entry> }>(1);
  const recheck = Effect.fnUntraced(function* (invalidate = true) {
    if (!options.recovered && !sourceOf.size) return;
    if (invalidate) yield* apply(undefined);
    yield* Queue.offer(requests, { version: ++version, direct: new Map(sourceOf) });
  });
  const results = Stream.fromQueue(requests).pipe(
    Stream.mapEffect(({ version, direct }) => {
      const before = writes;
      return Effect.map(inspect(direct), (current) => ({ version, current, before }));
    }),
  );
  const arrivals = rows.pipe(Stream.map((row) => ({ row })));
  const incoming = options.frames
    ? Stream.merge(
        arrivals,
        options.frames.pipe(Stream.map((frame) => ("rows" in frame ? { frame } : { row: frame }))),
      )
    : arrivals;
  // A room page must not be acknowledged while the initial question
  // check is still keeping the first prompt off screen.
  const ready = canPrompt && options.recovered ? yield* Deferred.make<void>() : undefined;
  const events = Stream.merge(
    Stream.merge(
      Stream.merge(updates ? Stream.merge(updates, input) : input, checks),
      Stream.merge(
        results,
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
    ),
    ready ? Stream.unwrap(Effect.as(Deferred.await(ready), incoming)) : incoming,
  );
  let recovering = !!options.recovered;
  let paintedPrompt = false;
  let waiting = 0;
  let ended = false;
  const obscured = () =>
    ended ||
    choice.reviewing() ||
    "offset" in edit.focus ||
    (canPrompt && (!edit.columns || !edit.rows));
  const resume = () => {
    if (!obscured()) for (const { row } of receipts.values()) show(row);
    if (!deferred || !membership || !options.roomAction || obscured()) return Effect.void;
    deferred = false;
    return options.roomAction("resume", membership.revision);
  };
  const reminding = () => (membership?.joined ? reminder : undefined);
  let redrawing = false;
  // An alert can arrive while the first prompt waits for its questions. It rings with the next display.
  let ringing = false;
  const paint = (drained: boolean, refreshing = false, previous: Offer[] = [], fresh = false) => {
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
      before = snapshot();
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
    // The initial empty frame must not advertise a fresh yes while
    // recovery is deciding which answers need a visible question.
    if (!paintedPrompt && recovering && !edit.text && !ended) return Effect.void;
    if (
      paintedPrompt &&
      refreshing &&
      !redrawing &&
      !showingAdvice &&
      !menu &&
      !faint &&
      Equal.equals(paintedStarts, starts.due(now)) &&
      Equal.equals(previous, checked ? [...offers.values()] : [])
    )
      return Effect.void;
    const first = !paintedPrompt;
    paintedPrompt = edit.columns > 0 && edit.rows > 0;
    showingAdvice = !!menu || !!faint;
    const label = faint?.senders ? "  " + faint.senders.map(actor).join(" + ") : "";
    const privateView = choice.view(edit);
    const controls = held(menu);
    const spare =
      menu && place === "over"
        ? 0
        : Math.max(0, edit.rows - controls.length - (menu && place !== "inline" ? 2 : 1));
    const notes = "notes" in privateView ? privateView.notes.slice(0, spare) : [];
    const asking = controls.length + notes.length > 0;
    // A waiting question keeps its rows. Then come the starts with no answer, and the count takes one only when there is room.
    const sent = starts.view(now, edit.columns, spare - notes.length);
    paintedStarts = starts.due(now);
    const count = reminding();
    if (count?.flagged && notes.length + sent.length < spare)
      notes.unshift(fit(graphemes(counts(count)), edit.columns - 1));
    let lines = [...controls, ...notes, ...sent];
    const retain = !!readNotices && !drained && asking && output.retains(edit, lines);
    let redraw = false;
    if (readNotices && painted && !fresh && !retain && !drained) {
      lines = [...notes, ...sent];
      painted = undefined;
      redraw = !redrawing;
      redrawing = true;
    }
    if (fresh) redrawing = false;
    const bytes = output.paint(
      edit,
      failed,
      pending.size > 0,
      drained,
      place,
      menu,
      lines,
      faint ? { suffix: faint.suffix, label } : undefined,
      membership?.joined,
      retain,
      "detail" in privateView ? privateView.detail : undefined,
      warning,
      files.controls(),
      count,
    );
    const ring = ringing ? "\x07" : "";
    ringing = false;
    // Look-back, a private view and a window with no size leave the lines for a later frame.
    const ids = output.written() ? [...unwritten] : [];
    if (ids.length) unwritten.clear();
    const write = display(ring + bytes).pipe(
      Effect.tap(() => Effect.sync(() => look.painted(bytes))),
      Effect.tap(() => (ids.length && options.printed ? options.printed(ids) : Effect.void)),
    );
    const written =
      ready && first && paintedPrompt
        ? Effect.tap(write, () => Deferred.succeed(ready, undefined))
        : write;
    return redraw ? Effect.andThen(written, recheck(false)) : written;
  };
  yield* recheck();
  yield* events.pipe(
    Stream.runForEachWhile((event) =>
      Effect.gen(function* () {
        now = yield* Clock.currentTimeMillis;
        if ("due" in event || ("row" in event && "sent" in event.row)) {
          if (ended) return true;
          let printed = false;
          if ("row" in event && "sent" in event.row) {
            starts.list(event.row.sent);
            for (const row of event.row.lines ?? []) {
              if (show(row)) printed = true;
              unwritten.add(row.id);
            }
          }
          for (const { id, text } of starts.ended(now)) {
            const row = { id: "sent:" + id, text, project, room, at: now, reader } as const;
            if (show({ ...row, _tag: "request" })) printed = true;
            unwritten.add(id);
          }
          if (!obscured() && (printed || !Equal.equals(paintedStarts, starts.due(now))))
            yield* paint(false);
          return true;
        }
        if ("notice" in event) {
          const { notice, items } = event;
          if (event.before !== writes && items && !obscured()) {
            yield* Queue.offer(check, notice);
            return true;
          }
          if (!ended && current(notice, items) && show(notice, true)) yield* paint(false);
          else if (items && !obscured()) receipts.delete(notice.id);
          queued.delete(notice.id);
          const next = queued.values().next().value;
          if (next) yield* Queue.offer(check, next);
          return true;
        }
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
            // The state and the answer to it change places in one paint.
            const send = frame.answers?.get(row.id);
            if (send !== undefined) starts.answer(send);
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
          if (!ended && reminder?.alert) ringing = true;
          if (!ended && (reminder?.alert || !Equal.equals(old, reminder))) yield* paint(false);
          return true;
        }
        const previous = checked ? [...offers.values()] : [];
        const refreshing =
          "version" in event || "generation" in event || ("row" in event && !("_tag" in event.row));
        let fresh = false;
        if ("shares" in event) {
          if (ended) return true;
          choice.refresh(event.shares, yield* Clock.currentTimeMillis);
          yield* resume();
        } else if ("version" in event) {
          if (event.version !== version || ended) return true;
          if (readNotices && event.current?.size && event.before !== writes) {
            yield* recheck(false);
            return true;
          }
          recovering = false;
          fresh = true;
          yield* apply(event.current);
        } else if ("generation" in event) {
          if (event.generation !== generation || ended) return true;
          visible = event.visible;
        } else if ("row" in event) {
          if ("_tag" in event.row) {
            if (!show(event.row)) return true;
          } else {
            if ("invalidate" in event.row) {
              if (event.row.recheck !== false) yield* recheck();
              if (!obscured()) for (const { row } of receipts.values()) show(row);
            }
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
          const open = reply._tag === "accepted" || (reply._tag === "pending" && !reply.request);
          starts.replied(id, reply.sent, !open);
          if (!open && reply.sent) unwritten.add(reply.sent.id);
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
          const receipt = (id: string, entry: string, text: string, actor?: string) => {
            if (seen.has(id)) return;
            const row: Notice = {
              project,
              room,
              id,
              at,
              senders,
              _tag: "notice",
              transient: true,
              text,
            };
            if (readNotices)
              receipts.set(id, { row, end: "end:" + entry, ...(actor ? { actor } : {}) });
            show(row);
          };
          const fields = { room, project, id, at };
          /** For a line the room gets no row of. */
          const showTyped = () =>
            output.append(
              {
                id,
                text: source,
                source,
                local: true,
                ...(event.entry.question ? { question: event.entry.question } : {}),
              },
              render({ ...fields, _tag: "line", senders, text: source }),
            );
          const why = Match.valueTags(reply, {
            local: ({ said }) => {
              if (said || kind === "imports") remember();
              if (said) {
                showTyped();
                for (const text of said)
                  output.append(
                    { id, text, local: true },
                    render({ ...fields, _tag: "notice", senders, text }),
                  );
              }
              return undefined;
            },
            accepted: () => {
              remember();
              return undefined;
            },
            canceled: ({ id: said, text }) => {
              remember();
              for (const [n, line] of text.split("\n").entries()) {
                const id = n ? JSON.stringify([said, n]) : said;
                // A repeated cancel is answered again.
                mentions.delete(id);
                show({ id, text: line, _tag: "request", project, room, at, reader });
              }
              return undefined;
            },
            pending: ({ request }) => {
              if (request) {
                remember();
                show({ ...request, _tag: "request", project, room, at, reader });
                return undefined;
              }
              // A start that left says above the prompt where it stands.
              if (!seen.has(occurrence) && !reply.sent) pending.add(occurrence);
              return undefined;
            },
            confirmationRequired: ({ question }) => {
              if (!question) return "Please confirm this command.";
              version++;
              const old = sourceOf.get(question.id);
              if (old) output.remove(old.id);
              offers.set(question.id, question);
              sourceOf.set(question.id, event.entry);
              if (!readNotices) displayQuestion(event.entry, question);
              return undefined;
            },
            ending: ({ entry, name }) => receipt("ending:" + entry, entry, "Ending @" + name + "."),
            ended: ({ name, actor, entry }) =>
              receipt(
                "end:" + entry,
                entry,
                (actor ? actor + " ended @" : "Ended @") + name + ". The name is free.",
                actor,
              ),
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
          if (
            reply._tag === "confirmationRequired" &&
            reply.question &&
            (!checked || readNotices)
          ) {
            if (ended) yield* apply(yield* inspect(new Map(sourceOf)));
            else yield* recheck();
          }
          if ("fault" in reply || "entry" in reply) {
            pending.delete(occurrence);
            answered.add(occurrence);
          }
          if (why) {
            showTyped();
            output.append(
              { id, text: why, local: true },
              render({ ...fields, _tag: "refusal", text: why, reader }),
            );
            failed = latest === id;
            if (
              !ended &&
              "fault" in reply &&
              reply.fault.code === "offline" &&
              edit.revision === revision
            ) {
              // Restore an answer only with its original, still authorized question.
              const original = event.entry.question;
              if (!original || offers.has(original)) {
                selected = original ? bind(offers.get(original)) : undefined;
                edit = (yield* change({ _tag: "restore", revision, text: source })).edit;
              }
            }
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
          if (questions) {
            // Traverse the job answers, then the private previews. Reverse
            // traversal starts at the last preview. A draft is never a choice.
            const jobs = checked && offers.size > 0;
            const tab = Change.guards.tab(event);
            const firstJob = tab && !event.back && jobs && !edit.text && !choice.reviewing();
            const afterJob =
              tab &&
              !event.back &&
              cycling &&
              selected &&
              jobs &&
              [...offers.keys()].at(-1) === selected.id;
            if (!firstJob && choice.key(event, afterJob ? { ...edit, text: "" } : edit)) {
              if (afterJob) {
                edit = (yield* change({ _tag: "clear" })).edit;
                selected = undefined;
                cycling = false;
              }
              const answer = choice.answer();
              if (answer) choice.done(yield* questions.answer(answer.offer, answer.action));
              yield* resume();
              if (!(tab && event.back && jobs && !choice.reviewing())) {
                yield* paint(false);
                return true;
              }
            }
          }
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
              else if (item) item = yield* recheckSelection(item);
              if (item && action === "copy" && look.copy())
                yield* display(
                  "\x1b]52;c;" + Schema.encodeSync(Schema.StringFromBase64)(look.copy()) + "\x07",
                );
              if (item?.source !== undefined && action === "reuse") {
                // Only an explicit new line may use the fresh --yes shortcut.
                // A recalled answer needs its original, still visible offer.
                const reading = read(item.source, "prompt");
                const node = reading.nodes[0];
                const offer = checked && item.question ? offers.get(item.question) : undefined;
                if (
                  node &&
                  Line.guards.control(node) &&
                  node.yes &&
                  offer?.line !== answerLine(reading)
                )
                  return true;
                selected = bind(offer);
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
            const fresh = yield* recheckSelection(old);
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
          if (event._tag !== "tab" && event._tag !== "resize") cycling = false;
          let input: Change = event;
          const node =
            event._tag === "enter" && !("offset" in edit.focus)
              ? read(edit.text, "prompt").nodes[0]
              : undefined;
          // A question in one row is a restart, which its line answers here. A script's question is shown here and answered by `exec`.
          const waited = node?._tag === "input" && answer()?.tail !== undefined;
          const confirming = (node?._tag === "control" && node.yes) || waited;
          if (confirming && checked) {
            // A synchronous authorization at Enter supersedes any observation
            // that began before this answer.
            version++;
            yield* apply(yield* inspect(new Map(sourceOf)));
            fresh = true;
          }
          const offered = confirming ? answer() : undefined;
          if (
            checked &&
            event._tag === "tab" &&
            !("offset" in edit.focus) &&
            (!edit.text || (cycling && selected))
          ) {
            cycling = true;
            const items = [...offers.values()];
            const index = selected
              ? items.findIndex((offer) => offer.id === selected?.id)
              : event.back
                ? items.length
                : -1;
            selected = bind(items[index + (event.back ? -1 : 1)]);
            input = { _tag: "restore", revision: edit.revision, text: selected?.line ?? "" };
            // Tab only fills an already visible line. Its optional follow-up
            // read must not keep the editor from processing the next key.
            if (sourceOf.size && options.refresh) yield* recheck(false);
          } else if (confirming && !checked) {
            input = { _tag: "tab", back: false };
          } else if (event._tag === "escape" && !before && selected && !("offset" in edit.focus)) {
            selected = undefined;
            input = { _tag: "clear" };
          } else if (
            confirming &&
            selected &&
            !offers.has(selected.id) &&
            selected.line === answerLine(read(edit.text, "prompt"))
          ) {
            input = { _tag: "clear" };
          } else if (event._tag === "enter" && offered && !same(painted, offered)) {
            selected = bind(offered);
            before = undefined;
            openedAt = undefined;
            list = false;
            dismissed = true;
            input = { _tag: "tab", back: false };
          } else
            input = next(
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
            );
          const frame = yield* change(input);
          edit = frame.edit;
          if (!edit.text) {
            selected = undefined;
          } else if (
            input._tag === "insert" ||
            input._tag === "backspace" ||
            input._tag === "replace"
          ) {
            selected = bind(answer()) ?? selected;
          }
          if (Action.guards.closed(frame.action)) ended = true;
          if (Change.guards.escape(event) || Change.guards.resize(event)) yield* resume();
          if (Action.guards.entered(frame.action)) {
            if (offered) {
              const old = sourceOf.get(offered.id);
              if (old) output.remove(old.id);
              offers.delete(offered.id);
              sourceOf.delete(offered.id);
            }
            const node = parse(frame.action.source, "prompt").reading.nodes[0];
            if (node && Line.guards.imports(node)) {
              imports++;
              yield* update();
            }
            if (options.followsStarts && canPrompt && node?._tag === "start") {
              starts.typed(frame.action.id, frame.action.source, now);
              yield* Effect.sleep(starts.after).pipe(
                Effect.andThen(Queue.offer(dues, { due: true })),
                Effect.forkScoped,
              );
            }
            waiting++;
            failed = false;
            latest = frame.action.id;
            yield* Queue.offer(commands, {
              ...frame.action,
              ...(offered ? { question: offered.id } : {}),
              kind: node?._tag,
              revision: edit.revision,
              at: yield* Clock.currentTimeMillis,
            });
          }
        }
        const drained = ended && waiting === 0;
        if (ended && !drained) return true;
        if (drained && options.finalRead) {
          const final = [
            ...Array.from(receipts.values(), (item) => item.row),
            ...(yield* options.finalRead),
          ];
          const items =
            readNotices && final.some((row) => Row.guards.notice(row) && row.transient)
              ? yield* readNotices
              : undefined;
          for (const row of final) {
            if (readNotices && Row.guards.notice(row) && row.transient && !current(row, items))
              continue;
            show(row, true);
          }
        }
        yield* paint(drained, refreshing, previous, fresh);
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
