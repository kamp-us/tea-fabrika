import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Schema } from "effect";

import { clear, enter, escape, key, large, open, type } from "./terminal.test-support.ts";
import type { Submit } from "./terminal.ts";

type Reply = Effect.Success<ReturnType<Submit>>;
type Question = NonNullable<Extract<Reply, { _tag: "confirmationRequired" }>["question"]>;
const tab = key("tab");
const back = { ...tab, key: { ...tab.key, shift: true } };

/** The rows a person can see: the bytes the terminal wrote, on a screen of this size. */
function pane() {
  let lines = [""];
  let y = 0;
  let x = 0;
  let size = large;
  const write = (bytes: string) => {
    for (const token of bytes.match(/\p{Cc}\[[\d;?]*[a-z]|\p{Cc}|\P{Cc}+/giu) ?? []) {
      if (token === "\r") x = 0;
      else if (token === "\n") {
        y++;
        x = 0;
        lines[y] ??= "";
      } else if (token.startsWith("\x1b[")) {
        const n = Number(token.slice(2, -1)) || 1;
        if (token.endsWith("A")) y = Math.max(0, y - n);
        if (token.endsWith("C")) x += n;
        if (token.endsWith("D")) x = Math.max(0, x - n);
        if (token.endsWith("H")) [x, y, lines] = [0, 0, [""]];
        if (token.endsWith("J")) lines = [...lines.slice(0, y), lines[y]!.slice(0, x)];
      } else
        for (const char of token) {
          if (x >= size.columns) {
            y++;
            x = 0;
          }
          lines[y] = (lines[y] ?? "").padEnd(x).slice(0, x) + char + (lines[y] ?? "").slice(x + 1);
          x++;
        }
    }
  };
  return {
    write,
    resize: (next: typeof size) => {
      size = next;
    },
    /** One string without the wraps, so a fact is there only when all its words are. */
    text: () =>
      lines
        .slice(-size.rows)
        .map((line) => line.trim())
        .join(" ")
        .replaceAll(/\s+/gu, " "),
  };
}

const Moves = [
  "enter",
  "enter",
  "enter",
  "enter",
  "tab",
  "tab",
  "enter",
  "paste",
  "paste",
  "type",
  "back",
  "erase",
  "escape",
  "won",
  "cost",
  "payer",
  "opens",
  "opens",
  "restart",
  "ends",
  "stop",
  "stale",
  "narrow",
  "short",
  "wide",
  "wide",
  "holdRead",
  "holdSend",
  "holdReply",
  "drop",
  "release",
  "release",
  "wake",
  "close",
  "held",
  "second",
  "raced",
  "raced",
] as const;
const events = Arbitrary.schema(
  Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Moves.length - 1 }))).check(
    Schema.isMinLength(5),
    Schema.isMaxLength(40),
  ),
);

interface Open {
  readonly n: number;
  readonly line: string;
  version: number;
  payer: boolean;
  held: number;
}
const no = (explanation: string, code = "question"): Extract<Reply, { _tag: "refused" }> => ({
  _tag: "refused",
  fault: { code, explanation, range: { start: 0, end: 0 }, related: [] },
});
const facts = (q: Open): Question["details"] => [
  `Answer ${q.line} · c${q.n}q · started by ada`,
  "You or noor may answer.",
  q.payer
    ? `payer${q.n} pays · $${q.version}v`
    : `The payer and cost are not available yet, so ${q.line} cannot be answered.`,
  "builder may start a paid turn.",
  ...(q.held ? [`Then builder also gets ${q.held} held message: checks failed.`] : []),
];
const id = (q: Open) => `q${q.n}.${q.version}-${q.payer}-${q.held}`;
const shape = (q: Open): Question => ({ id: id(q), line: q.line, details: facts(q) });

const classes = ["accepted", "late", "changed", "small", "blocked", "retried", "stopped"] as const;
const reached = new Map<(typeof classes)[number], number>();
const tally = (name: (typeof classes)[number]) => reached.set(name, (reached.get(name) ?? 0) + 1);

it.effect.prop(
  "Q1 an answer goes only to the question, the payer and the cost that were on the screen when Enter was pressed",
  { events },
  ({ events }) =>
    Effect.gen(function* () {
      // The project. It alone decides, and it knows nothing about the prompt.
      let serial = 0;
      let questions: Open[] = [];
      let stops: Question[] = [];
      let up = true;
      const settled = new Map<number, string>();
      const opens = (line: string) => {
        questions.push({ n: ++serial, line, version: 1, payer: true, held: 0 });
      };
      const saved: { id: string; frames: readonly string[]; about: string | undefined }[] = [];
      const ordinary: { source: string; about: string | undefined }[] = [];
      // The first question that was read with the draft that is still in the prompt.
      let about: string | undefined;
      const gate = {
        read: undefined as Deferred.Deferred<void> | undefined,
        send: undefined as Deferred.Deferred<void> | undefined,
        reply: undefined as Deferred.Deferred<void> | undefined,
      };
      let drop = false;
      const wait = (at: keyof typeof gate) =>
        Effect.suspend(() => (gate[at] ? Deferred.await(gate[at]) : Effect.void));
      const screen = pane();
      let drawn = 0;
      // What stood on the screen at each Enter, however long the terminal and the project took to get to it.
      let pressed: string[] = [];
      let was: string | undefined;
      let s: Effect.Success<ReturnType<typeof open>>;
      const seen = () => {
        for (const bytes of s.output.slice(drawn)) screen.write(bytes);
        drawn = s.output.length;
        return screen.text();
      };
      const decide = (source: string, question: string | undefined, look: boolean): Reply => {
        const stop = stops.find((q) => q.id === question);
        if (stop && look) return { _tag: "confirmationRequired", question: stop };
        if (stop) {
          stops = stops.filter((q) => q !== stop);
          return { _tag: "local" };
        }
        if (/^(?:stop|kill)/u.test(source)) return no("No such job in this room.");
        const line = /^@\w+ \w+/u.exec(source)?.[0];
        if (!line) return no("unknown");
        if (source.split('"').length % 2 === 0) return no("Close the quote.", "quote");
        if (!up) return no(`${line} is restarting. Nothing was sent.`);
        const found = questions.filter((q) => q.line === line);
        if (question === undefined) {
          if (found.length > 1)
            return {
              ...no(`${found.length} questions take ${line}. Press Tab to choose one.`),
              questions: [shape(found[0]!), ...found.slice(1).map(shape)],
            };
          if (found[0]) return { _tag: "confirmationRequired", question: shape(found[0]) };
          if (look) return no("nothing waits");
          ordinary.push({ source, about: was });
          return { _tag: "local" };
        }
        const n = Number(/^q(\d+)/u.exec(question)?.[1]);
        const now = questions.find((q) => q.n === n);
        if (!now) {
          tally("late");
          return no((settled.get(n) ?? "@t7 ended.") + " Your notes weren't sent.");
        }
        if (look) return { _tag: "confirmationRequired", question: shape(now) };
        if (id(now) !== question || !now.payer) {
          tally(now.payer ? "changed" : "blocked");
          return { _tag: "confirmationRequired", question: shape(now) };
        }
        questions = questions.filter((q) => q !== now);
        settled.set(n, "ada answered.");
        return { _tag: "accepted", stream: "inbox", entry: "e" + n, revision: 1, position: n };
      };
      const submit: Submit = (source, _id, question) =>
        Effect.gen(function* () {
          yield* wait("send");
          if (drop) {
            drop = false;
            return { _tag: "pending" };
          }
          const answered = question?.startsWith("q") ? question : undefined;
          const before = questions.length;
          const reply = decide(source, question, false);
          if (answered && reply._tag === "accepted") {
            tally("accepted");
            expect(questions).toHaveLength(before - 1);
            saved.push({ id: answered, frames: pressed, about: was });
            pressed = pressed.slice(-1);
          }
          if (question && !answered && reply._tag === "local") {
            tally("stopped");
            saved.push({ id: question, frames: pressed, about: undefined });
            pressed = pressed.slice(-1);
          }
          yield* wait("reply");
          return reply;
        });
      // A second look at a question. It can never answer one.
      const refresh: Submit = (source, _id, question) =>
        Effect.gen(function* () {
          yield* wait("read");
          return decide(source, question, true);
        });
      const start = open(
        submit,
        { size: large },
        refresh,
        Effect.gen(function* () {
          yield* wait("read");
          return stops;
        }),
        { readNotices: Effect.succeed([]) },
      );
      s = yield* start;
      const quiet = Effect.repeat(Effect.yieldNow, { times: 60 });
      const draft = (line: string) => `${line} --notes "mine"`;
      let size = { columns: 100, rows: 16 };
      const resize = Effect.fnUntraced(function* (next: typeof size) {
        yield* quiet;
        seen();
        size = next;
        screen.resize(size);
        yield* s.resize(size);
      });
      yield* resize(size);
      opens("@t7 fix");
      const shown = new Map<string, readonly string[]>();
      let asked = 0;
      const known = () => {
        for (const q of questions) shown.set(id(q), facts(q));
        for (const q of stops) shown.set(q.id, q.details);
      };
      yield* s.send(type(draft("@t7 fix")), enter);
      for (const move of [...events, Moves.indexOf("release"), Moves.indexOf("enter")]) {
        known();
        const name = Moves[move]!;
        const q = questions[move % Math.max(1, questions.length)];
        const before = { text: edited(seen()), saved: saved.length, ordinary: ordinary.length };
        if (name === "enter") {
          pressed = [...pressed, seen()];
          was = about;
          if (/Enlarge/u.test(seen())) tally("small");
          if (/answered\./u.test(seen())) tally("retried");
          yield* s.send(enter);
        } else if (name === "tab") yield* s.send(tab);
        else if (name === "back") yield* s.send(back);
        else if (name === "paste") yield* s.send(clear, type(draft(q?.line ?? "@t7 fix")));
        else if (name === "type") yield* s.send(type(" "));
        else if (name === "erase") yield* s.send(key("backspace"));
        else if (name === "escape") yield* s.send(escape);
        else if (name === "won" && q) {
          settled.set(q.n, "noor answered.");
          questions = questions.filter((other) => other !== q);
        } else if (name === "cost" && q) q.version++;
        else if (name === "payer" && q) q.payer = !q.payer;
        else if (name === "held" && q) q.held++;
        else if (name === "opens") opens(move % 2 ? "@t7 fix" : "@t8 raise");
        else if (name === "second" && q) opens(q.line);
        else if (name === "raced" && q) {
          // The facts change, or somebody else wins, after the last look and before the project reads the answer.
          const gone = (gate.send ??= yield* Deferred.make<void>());
          pressed = [...pressed, seen()];
          was = about;
          yield* s.send(enter);
          yield* quiet;
          if (move % 2) q.version++;
          else {
            settled.set(q.n, "noor answered.");
            questions = questions.filter((other) => other !== q);
          }
          gate.send = undefined;
          yield* Deferred.succeed(gone, undefined);
        } else if (name === "restart") up = !up;
        else if (name === "ends") {
          for (const q of questions) settled.set(q.n, "@t7 ended.");
          questions = [];
        } else if (name === "stop") {
          const n = ++asked;
          stops = [...stops, { id: "s" + n, line: "stop @t7 --yes", details: [`stop${n}x ends`] }];
          yield* s.show({ invalidate: true });
          yield* quiet;
          yield* s.send(clear, tab);
          about = undefined;
        } else if (name === "stale") {
          stops = [];
          yield* s.show({ invalidate: true });
        } else if (name === "narrow") yield* resize({ columns: 20 + (move % 20), rows: 16 });
        else if (name === "short") yield* resize({ columns: 100, rows: 2 + (move % 4) });
        else if (name === "wide") yield* resize({ columns: 100, rows: 16 });
        else if (name === "holdRead") gate.read ??= yield* Deferred.make<void>();
        else if (name === "holdSend") gate.send ??= yield* Deferred.make<void>();
        else if (name === "holdReply") gate.reply ??= yield* Deferred.make<void>();
        else if (name === "drop") drop = true;
        else if (name === "wake") yield* s.show({ invalidate: true });
        else if (name === "release")
          for (const at of ["read", "send", "reply"] as const) {
            const held = gate[at];
            gate[at] = undefined;
            if (held) yield* Deferred.succeed(held, undefined);
          }
        else if (name === "close") {
          if (gate.read ?? gate.send ?? gate.reply) continue;
          yield* Fiber.interrupt(s.fiber);
          // The next prompt starts on a clean screen.
          screen.write("\x1b[H");
          drawn = 0;
          s = yield* open(
            submit,
            { size },
            refresh,
            Effect.sync(() => stops),
            {
              readNotices: Effect.succeed([]),
            },
          );
        }
        yield* quiet;
        if (["paste", "erase", "escape", "tab", "back", "close"].includes(name)) about = undefined;
        const draftNow = /^@\w+ \w+/u.exec(edited(seen()))?.[0];
        const shows = /Answer (\S+ \S+) · c(\d+)q/u.exec(seen());
        if (!draftNow || saved.length > before.saved) about = undefined;
        // While a read is held the frame can be an old one, so it says nothing about a draft that began since. The frame after the
        // read says that the question is over, and an Enter there is an ordinary line.
        else if (!gate.read && shows?.[1] === draftNow) about ??= "q" + shows[2];
        const held = gate.read ?? gate.send ?? gate.reply;
        // Whatever the project said, an answer that did not go through leaves the words where they were.
        if (
          name === "enter" &&
          !held &&
          !drop &&
          was &&
          /^@[^"]*(?:"[^"]*"[^"]*)*$/u.test(before.text) &&
          saved.length === before.saved &&
          ordinary.length === before.ordinary
        ) {
          // A narrow row shows only the end of a line, and less of it beside a mark.
          const now = edited(seen());
          expect(now).not.toBe("");
          expect(before.text.slice(-now.length)).toBe(now.slice(-before.text.length));
        }
      }
      yield* quiet;
      for (const { id, frames, about } of saved) {
        // Words that a person wrote under one question never answer another one.
        expect([undefined, id.split(".")[0]]).toContain(about);
        const details = shown.get(id);
        expect(details, id).toBeDefined();
        const whole = frames.filter((frame) => details!.every((fact) => frame.includes(fact)));
        expect(whole.length, id + " in " + JSON.stringify(frames)).toBeGreaterThan(0);
      }
      expect(new Set(saved.map(({ id }) => id.split(".")[0])).size).toBe(saved.length);
      // A line that a person read a question for is never sent as an ordinary one.
      expect(ordinary.filter(({ about }) => about)).toEqual([]);
      yield* Fiber.interrupt(s.fiber);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 60, full: 400 }) }, timeout: 60_000 },
);
/** What stands behind the prompt sign, on the last row that has one, without the mark of a send that is still open. */
const edited = (text: string) =>
  /(?:^| )(?:land-7|l\S*)?> ([^>]*)$/u
    .exec(text)?.[1]
    ?.replace(/ pending *$/u, "")
    .trim() ?? "";

it("Q1 the drawn events reached every way an Enter can end", () => {
  for (const name of classes) expect(reached.get(name) ?? 0, name).toBeGreaterThan(0);
});
