import type { Program } from "@kalfa/program";
import { Clock, Effect, Equal, Match, Queue, Stream, Terminal } from "effect";
import { CliOutput, TerminalCapabilities } from "effect/cli";

import { Action, type Change, initial, keyboard, openEditor } from "./internal/Editor.ts";
import { answerLine, read } from "./internal/read.ts";
import { safe, format, Row, type Spoken } from "./internal/Rows.ts";
import { screen } from "./internal/Screen.ts";
import type { Reply } from "./Prompt.ts";

export { Row };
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
  /** After input ends, read once more behind the last reply. */
  readonly finalRead?: Effect.Effect<readonly Row[], E, R>;
}
type Entry = typeof Action.cases.entered.Type & { revision: number; at: number; question?: string };

export const run = Effect.fnUntraced(function* <E, R>(
  options: Options<E, R>,
  rows: Stream.Stream<Row, E, R>,
) {
  const terminal = yield* Terminal.Terminal;
  const { canPrompt, canColor } = yield* TerminalCapabilities.TerminalCapabilities;
  const { label, reader, room, project, senders, submit } = options;
  const output = screen(label, canPrompt, canColor);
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
  const events = Stream.merge(
    Stream.merge(changes, replies),
    rows.pipe(Stream.map((row) => ({ row }))),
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
      output.append(id, render({ project, room, id, at, senders, _tag: "question", text }));
  };
  let selected: Offer | undefined;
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
      withdrawn = undefined;
      edit = (yield* change({ _tag: "clear" })).edit;
    } else if (selected?.id === offer.id) {
      // Keep the draft, but completing a partial edit cannot turn it into a fresh yes.
      selected = undefined;
      withdrawn = offer.line;
    }
  });
  const visible = (offer: Offer) =>
    canPrompt &&
    !("offset" in edit.focus) &&
    edit.rows >= offer.details.length + 2 &&
    ["? Tab  " + offer.line, ...offer.details].every(
      (line) => CliOutput.displayWidth(safe(line)) < edit.columns,
    );
  const held = () => {
    painted = undefined;
    const offer = selected ?? offers.values().next().value;
    if (!offer || edit.rows < 2) return [];
    if (!visible(offer)) return edit.columns > 25 ? ["Enlarge to confirm."] : [];
    painted = offer;
    const list = [...offers.values()];
    const count = Math.min(3, edit.rows - offer.details.length - 1);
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
      const transient = Row.guards.notice(row) && row.transient;
      if (transient && "offset" in edit.focus) return false;
      pending.delete(row.id);
      seen.add(row.id);
      output.append(row.id, render(row), transient);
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
        if ("row" in event) {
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
          let input = event;
          const offered = event._tag === "enter" ? answer() : undefined;
          if (event._tag === "tab" && !("offset" in edit.focus) && (!edit.text || selected)) {
            withdrawn = undefined;
            const items = [...offers.values()];
            const index = selected ? items.indexOf(selected) : event.back ? items.length : -1;
            selected = items[index + (event.back ? -1 : 1)];
            input = { _tag: "restore", revision: edit.revision, text: selected?.line ?? "" };
          } else if (event._tag === "escape" && selected && !("offset" in edit.focus)) {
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
            input = { _tag: "tab", back: false };
          }
          const frame = yield* change(input);
          edit = frame.edit;
          if (!edit.text) {
            selected = undefined;
            withdrawn = undefined;
          } else if (event._tag === "insert" || event._tag === "backspace") {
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
            waiting++;
            failed = false;
            latest = frame.action.id;
            yield* Queue.offer(commands, {
              ...frame.action,
              ...(offered ? { question: offered.id } : {}),
              revision: edit.revision,
              at: yield* Clock.currentTimeMillis,
            });
          }
        }
        const drained = ended && waiting === 0;
        if (ended && !drained) return true;
        if (drained && options.finalRead) for (const row of yield* options.finalRead) show(row);
        yield* display(output.paint(edit, failed, pending.size > 0, drained, held()));
        return !drained;
      }),
    ),
  );
}, Effect.scoped);
