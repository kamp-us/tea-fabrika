import type { Program } from "@kalfa/program";
import { Clock, Effect, Equal, Match, Queue, Stream, Terminal } from "effect";
import { CliOutput, TerminalCapabilities } from "effect/cli";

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
import { answerLine, parse, read } from "./internal/read.ts";
import { safe, format, Row, type Spoken } from "./internal/Rows.ts";
import { screen } from "./internal/Screen.ts";
import type { Reply } from "./Prompt.ts";
import { Line } from "./Syntax.ts";

export { Row, Preferences, type Visible };
export type Action = typeof Action.Type;
/** A post reply carries the occurrence id of its authorized echo. */
export type Submit = (
  source: string,
  id: Program.DeliveryId,
  question?: string,
) => Effect.Effect<Reply & { readonly occurrence?: string }>;
type Offer = NonNullable<Extract<Reply, { _tag: "confirmationRequired" }>["question"]>;
interface Options<E, R> extends Pick<Spoken, "project" | "room" | "senders"> {
  readonly label: string;
  readonly reader: string;
  readonly submit: Submit;
  readonly refresh?: Submit;
  readonly recovered?: Effect.Effect<readonly Offer[], E, R>;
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
  rows: Stream.Stream<
    Row | { refresh: Effect.Effect<Visible | undefined, never, R> } | { invalidate: true },
    E,
    R
  >,
) {
  const terminal = yield* Terminal.Terminal;
  const { canPrompt, canColor } = yield* TerminalCapabilities.TerminalCapabilities;
  const { label, reader, room, project, senders, submit } = options;
  const output = screen(label, canPrompt, canColor);
  const { render, actor } = format(canPrompt && canColor);
  const display = (bytes: string) => (bytes ? terminal.display(bytes) : Effect.void);
  const change = yield* openEditor;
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
  const snapshots = yield* Queue.unbounded<{ generation: number; visible: Visible | undefined }>();
  const events = Stream.merge(
    Stream.merge(changes, replies),
    Stream.merge(rows.pipe(Stream.map((row) => ({ row }))), Stream.fromQueue(snapshots)),
  );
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
    output.remove(id);
    for (const text of [...offer.details, offer.line])
      output.append(id, render({ project, room, id, at, senders, _tag: "question", text }), true);
  };
  let selected: Offer | undefined;
  let cycling = false;
  let painted: Offer | undefined;
  let withdrawn: string | undefined;
  const answer = () => {
    if (!offers.size) return;
    const line = answerLine(read(edit.text, "prompt"));
    if (selected?.line === line) return selected;
    return [...offers.values()].find((offer) => offer.line === line);
  };
  const remove = Effect.fnUntraced(function* (offer: Offer) {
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
      withdrawn = undefined;
      edit = (yield* change({ _tag: "clear" })).edit;
    } else if (selected?.id === offer.id) {
      // Keep the draft, but completing a partial edit cannot turn it into a fresh yes.
      selected = undefined;
      withdrawn = offer.line;
    }
  });
  const fits = (offer: Offer, rows: number) =>
    canPrompt &&
    !("offset" in edit.focus) &&
    rows >= offer.details.length + 2 &&
    ["? Tab  " + offer.line, ...offer.details].every(
      (line) => CliOutput.displayWidth(safe(line)) < edit.columns,
    );
  const held = (menu: string) => {
    const rows = edit.rows - (menu && place !== "inline" ? 1 : 0);
    painted = undefined;
    const offer = selected ?? offers.values().next().value;
    if (!offer || rows < 2 || (menu && place === "over")) return [];
    if (!fits(offer, rows)) return edit.columns > 25 ? ["Enlarge to confirm."] : [];
    painted = offer;
    const list = [...offers.values()];
    const count = Math.min(3, rows - offer.details.length - 1);
    const first = Math.max(0, list.indexOf(offer) - count + 1);
    const choices = list
      .slice(first, first + count)
      .map((q) => (q.id === offer.id ? "? Tab  " : "?      ") + safe(q.line));
    const extra = list.length - first - count;
    if (extra > 0) {
      const last = choices.length - 1;
      const text = choices[last] + " +" + extra + " more";
      if (CliOutput.displayWidth(text) < edit.columns) choices[last] = text;
    }
    return [
      ...offer.details.map(safe),
      ...choices.filter((line) => CliOutput.displayWidth(line) < edit.columns),
    ];
  };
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
    if (Change.guards.tab(event) && !event.back && text.trim() && advice) {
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
      output.append(row.id, render(row));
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
      if (transient && "offset" in edit.focus) return false;
      pending.delete(row.id);
      seen.add(row.id);
      if ("senders" in row) speakers.set(row.id, { senders: row.senders, at: row.at });
      if (Row.guards.line(row)) history.set(row.id, row);
      output.append(row.id, render(row), Row.guards.question(row), transient);
      if (Row.guards.refusal(row)) failed = true;
      if ("offset" in edit.focus) return false;
    }
    return true;
  };
  let waiting = 0;
  let ended = false;
  yield* events.pipe(
    Stream.runForEachWhile((event) =>
      Effect.gen(function* () {
        const previous = [...offers.values()];
        if (options.recovered) {
          const current = yield* options.recovered;
          for (const [key, offer] of offers) {
            if (sourceOf.has(key) || current.some((item) => item.id === key)) continue;
            yield* remove(offer);
          }
          for (const offer of current) {
            offers.set(offer.id, offer);
            if (selected?.id === offer.id) selected = offer;
          }
        }
        if (options.refresh) {
          for (const [key, offer] of offers) {
            const source = sourceOf.get(key);
            if (!source) continue;
            const fresh = yield* options.refresh(source.source, source.id);
            if (fresh._tag === "confirmationRequired" && fresh.question?.id === key) {
              if (!Equal.equals(fresh.question, offer)) displayQuestion(source, fresh.question);
              offers.set(key, fresh.question);
              if (selected?.id === key) selected = fresh.question;
              continue;
            }
            yield* remove(offer);
          }
        }
        const refreshing = "generation" in event || ("row" in event && !("_tag" in event.row));
        if ("generation" in event) {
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
            confirmationRequired: ({ question }) => {
              if (!question) return "Please confirm this command.";
              const old = sourceOf.get(question.id);
              if (old) output.remove(old.id);
              offers.set(question.id, question);
              sourceOf.set(question.id, event.entry);
              displayQuestion(event.entry, question);
              return undefined;
            },
            ending: ({ name }) => {
              output.append(
                id,
                render({
                  project,
                  room,
                  id,
                  at,
                  senders,
                  _tag: "notice",
                  text: "Ending @" + name + ".",
                }),
              );
            },
            ended: ({ name, actor, entry }) => {
              if (seen.has("end:" + entry)) return;
              seen.add("end:" + entry);
              output.append(
                id,
                render({
                  project,
                  room,
                  id,
                  at,
                  senders,
                  _tag: "notice",
                  text: (actor ? actor + " ended @" : "Ended @") + name + ". The name is free.",
                }),
              );
            },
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
            output.append(id, render({ ...fields, _tag: "line", senders, text: source }));
            output.append(id, render({ ...fields, _tag: "refusal", text: why, reader }));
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
                selected = original ? offers.get(original) : undefined;
                edit = (yield* change({ _tag: "restore", revision, text: source })).edit;
              }
            }
          }
        } else {
          if (ended) return true;
          if (event._tag !== "tab" && event._tag !== "resize") cycling = false;
          let input: Change = event;
          const offered = event._tag === "enter" ? answer() : undefined;
          if (
            event._tag === "tab" &&
            !("offset" in edit.focus) &&
            (!edit.text || (cycling && selected))
          ) {
            withdrawn = undefined;
            cycling = true;
            const items = [...offers.values()];
            const index = selected ? items.indexOf(selected) : event.back ? items.length : -1;
            selected = items[index + (event.back ? -1 : 1)];
            input = { _tag: "restore", revision: edit.revision, text: selected?.line ?? "" };
          } else if (event._tag === "escape" && !before && selected && !("offset" in edit.focus)) {
            selected = undefined;
            input = { _tag: "clear" };
          } else if (
            event._tag === "enter" &&
            withdrawn &&
            withdrawn === answerLine(read(edit.text, "prompt"))
          ) {
            input = { _tag: "clear" };
          } else if (event._tag === "enter" && offered && !Equal.equals(painted, offered)) {
            selected = offered;
            before = undefined;
            openedAt = undefined;
            list = false;
            dismissed = true;
            input = { _tag: "tab", back: false };
          } else input = next(event);
          const frame = yield* change(input);
          edit = frame.edit;
          if (!edit.text) {
            selected = undefined;
            withdrawn = undefined;
          } else if (
            input._tag === "insert" ||
            input._tag === "backspace" ||
            input._tag === "replace"
          ) {
            selected = answer() ?? selected;
          }
          if (Action.guards.closed(frame.action)) ended = true;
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
        if (drained && options.finalRead) for (const row of yield* options.finalRead) show(row);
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
        if (
          refreshing &&
          !showingAdvice &&
          !menu &&
          !faint &&
          Equal.equals(previous, [...offers.values()])
        )
          return true;
        showingAdvice = !!menu || !!faint;
        const label = faint?.senders ? "  " + faint.senders.map(actor).join(" + ") : "";
        yield* display(
          output.paint(
            edit,
            failed,
            pending.size > 0,
            drained,
            place,
            menu,
            held(menu),
            faint ? { suffix: faint.suffix, label } : undefined,
          ),
        );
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
