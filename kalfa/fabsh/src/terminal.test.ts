import { expect, expectTypeOf, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Deferred,
  Effect,
  Fiber,
  Queue,
  Schema,
  type Stream,
  type Terminal,
} from "effect";
import { TestClock } from "effect/testing";

import { identifier, integer, from, gap } from "./Line.test-support.ts";
import {
  open,
  room,
  person,
  notice,
  small,
  large,
  unsized,
  key,
  type,
  clear,
  eof,
  enter,
  back,
  escape,
  strip,
  cells,
  reflow,
} from "./terminal.test-support.ts";
import { run, type Row, type Action } from "./terminal.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 4, full: 16 }) } };
const calls = Effect.fnUntraced(function* () {
  const sent = yield* Queue.unbounded<string>();
  const ids: string[] = [];
  const session = yield* open((source, id) =>
    Effect.gen(function* () {
      ids.push(id);
      yield* Queue.offer(sent, source);
      return { _tag: "local" } as const;
    }),
  );
  return { ...session, ids, submitted: Queue.take(sent) };
});

it("T1 type: every row and action has a renderer and the writer needs a terminal", () => {
  expectTypeOf<
    Effect.Services<ReturnType<typeof run<never, never>>>
  >().toEqualTypeOf<Terminal.Terminal>();
  expectTypeOf<Row["_tag"]>().toEqualTypeOf<
    | "line"
    | "talk"
    | "notice"
    | "question"
    | "step"
    | "refusal"
    | "mention"
    | "request"
    | "pending"
    | "removed"
  >();
  expectTypeOf<Action["_tag"]>().toEqualTypeOf<"paint" | "entered" | "closed">();
});

it.effect.prop(
  "T2 only Enter submits the exact grapheme edit once",
  {
    chars: Arbitrary.array(from("a", " ", "界", "👩‍💻", "é", "🌿"), { maxLength: 5 }),
    moves: Arbitrary.array(from("left", "right", "backspace", "insert"), { maxLength: 8 }),
  },
  ({ chars, moves }) =>
    Effect.gen(function* () {
      const s = yield* calls();
      const model = ["界", "👩‍💻", "é", ...chars];
      let cursor = model.length;
      yield* s.send(type("界👩"), type("‍💻e"), type("́" + chars.join("")));
      for (const move of ["right", "left", "backspace", "insert", ...moves]) {
        if (move === "left") cursor = Math.max(0, cursor - 1);
        if (move === "right") cursor = Math.min(model.length, cursor + 1);
        if (move === "backspace" && cursor > 0) model.splice(--cursor, 1);
        if (move === "insert") model.splice(cursor++, 0, "🌿");
        yield* s.send(move === "insert" ? type("🌿") : key(move));
      }
      const text = model.join("");
      if (text) {
        yield* s.send(enter);
        expect(yield* s.submitted).toBe(text);
      }
      yield* s.send(
        enter,
        type("a"),
        key("left"),
        key("backspace"),
        clear,
        type(text),
        key("paste-start"),
        key("return", false, "\r"),
        type(" b\nc"),
        key("paste-end"),
        type("END"),
      );
      yield* s.until("END");
      expect(s.ids).toHaveLength(text ? 1 : 0);
      const pasted = text + "  b cEND";
      yield* s.send(enter);
      expect(yield* s.submitted).toBe(pasted);
      for (const line of ["   ", "@?", "# hello", "# hello"]) {
        yield* s.send(type(line), enter);
        expect(yield* s.submitted).toBe(line);
      }
      yield* s.send(type("draft"));
      yield* s.until("draft");
      expect(new Set(s.ids).size).toBe(text ? 6 : 5);
      expect(s.ids).toHaveLength(text ? 6 : 5);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T3 delayed replies preserve Enter order and cannot overwrite newer work",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const change of ["keep", "clear", "edit", "submit"]) {
        const first = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const sent: string[] = [];
        const third = yield* Deferred.make<void>();
        const s = yield* open(
          (source) =>
            Effect.gen(function* () {
              sent.push(source);
              if (source === "third") yield* Deferred.succeed(third, undefined);
              if (sent.length > 1) return { _tag: "local" } as const;
              yield* Deferred.succeed(first, undefined);
              yield* Deferred.await(release);
              return {
                _tag: "refused",
                fault: {
                  code: "offline",
                  explanation: "Offline",
                  related: [],
                  range: { start: 0, end: 0 },
                  hint: "retry",
                },
              } as const;
            }),
          { canColor: true },
        );
        yield* s.send(type(name), enter);
        yield* Deferred.await(first);
        if (change === "clear") {
          yield* s.until("land-7> ");
          yield* s.next;
          yield* s.send(clear);
          yield* s.next;
        }
        if (change === "edit") yield* s.send(type("new"));
        if (change === "submit") yield* s.send(type("second"), enter, type("third"));
        yield* s.resize(large);
        if (change === "edit" || change === "submit")
          yield* s.until(change === "edit" ? "new" : "third");
        yield* s.show(notice("arrival"));
        yield* s.until("arrival");
        expect(sent).toEqual([name]);
        yield* Deferred.succeed(release, undefined);
        const frame = yield* s.until("Offline");
        expect(strip(frame)).toMatch(new RegExp(">  " + name + "\\r?\\n.*to you +· .*retry", "u"));
        expect(cells(frame, 100).line).toBe(
          "land-7> " +
            (change === "edit"
              ? "new"
              : change === "submit"
                ? "third"
                : change === "keep"
                  ? name
                  : ""),
        );
        if (change === "submit") {
          yield* s.send(enter);
          yield* Deferred.await(third);
          expect(sent).toEqual([name, "second", "third"]);
        }
        yield* Fiber.interrupt(s.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T4 look-back holds its place and closing never controls the job",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const advance = yield* Deferred.make<void>();
      const job = yield* Effect.forkScoped(Deferred.await(advance).pipe(Effect.as(name)));
      for (const draft of ["", "stop @" + name]) {
        const s = yield* calls();
        yield* s.show(notice("old"));
        yield* s.until("old");
        yield* s.send(type(draft), back);
        const page = yield* s.until("old");
        expect(page).toContain("\x1b[?1049h");
        const offset = s.output.length;
        yield* s.show(notice("new"), notice("new"));
        yield* s.send(enter, key("up"), key("down"), escape);
        const resumed = yield* s.until("land-7>");
        expect(cells(resumed, 36).line).toBe("land-7> " + draft);
        if (!resumed.includes("new")) yield* s.until("new");
        const after = s.output.slice(offset).join("");
        expect(after.split("\x1b[?1049l")).toHaveLength(2);
        expect(after).not.toContain("\x1b[?1049h");
        expect(after.indexOf("new")).toBeGreaterThan(after.indexOf("\x1b[?1049l"));
        expect(after.match(/new/gu)).toHaveLength(1);
        if (draft) {
          yield* s.send(eof, type("!"));
          yield* s.until(draft + "!");
        }
        yield* s.send(back, clear, escape, eof);
        yield* Fiber.join(s.fiber);
        expect(s.ids).toEqual([]);
        const again = yield* calls();
        yield* again.send(eof);
        yield* Fiber.join(again.fiber);
        expect(again.ids).toEqual([]);
      }
      yield* Deferred.succeed(advance, undefined);
      expect(yield* Fiber.join(job)).toBe(name);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T5 a resize and an arrival preserve the edit, caret and printed history",
  { length: integer(26, 43) },
  ({ length }) =>
    Effect.gen(function* () {
      for (const canColor of [false, true])
        for (const first of [true, false]) {
          const s = yield* open(undefined, { size: large, canColor });
          const line = "界".repeat(length) + "éx";
          yield* s.send(type(line), key("left"));
          expect(cells(yield* s.until("éx"), 100).cursor).toBe(10 + length * 2);
          expect(cells(yield* s.next, 100).cursor).toBe(9 + length * 2);
          for (const size of [small, large]) {
            const name = "界".repeat(22);
            const text = "wide-" + size.columns + "\x1b[2J\r\n\u009b" + name;
            const item = { ...notice(text, text), senders: [{ ...person, name }] } as const;
            const check = (frame: string) => {
              const parts = cells(frame, size.columns);
              expect(frame).not.toContain("\x1b[2J");
              expect(frame).not.toContain("\u009b");
              if (!canColor) expect(frame).not.toMatch(/\p{Cc}\[[\d;]*m/u);
              expect(parts.line).toMatch(/^land-7> 界+éx$/u);
              expect(parts.cursor).toBe(9 + (parts.line.match(/界/gu)?.length ?? 0) * 2);
              expect(parts.cursor + 1).toBeLessThan(size.columns);
              if (size === large) expect(parts.line).toBe("land-7> " + line);
            };
            const resize = Effect.gen(function* () {
              yield* s.resize(size);
              const frame = yield* s.next;
              const reflow = size === small ? Math.floor((9 + length * 2) / size.columns) : 0;
              expect(
                frame.startsWith("\r" + (reflow ? "\x1b[" + reflow + "A" : "") + "\x1b[J"),
              ).toBe(true);
              check(frame);
            });
            if (first) {
              yield* resize;
              yield* s.show(item);
            } else {
              yield* s.show(item);
            }
            const printed = yield* s.until("wide-");
            const [start, ...rest] = cells(printed, size.columns).lines.map(strip);
            for (const line of rest) expect(line).toMatch(/^ {2,}│ {2}/u);
            const whole = start! + rest.map((line) => line.replace(/^ +│ {2}/u, "")).join("");
            expect(whole.split(name)).toHaveLength(3);
            if (first) check(printed);
            else yield* resize;
          }
          yield* s.resize({ columns: 0, rows: 0 });
          yield* s.resize(small);
          yield* s.send(clear, type("ok"));
          yield* s.until("ok");
          yield* Fiber.interrupt(s.fiber);
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T6 filter before remembering, and forget removed words in look-back",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const reader of ["a", "b"])
        for (const canPrompt of [true, false]) {
          const s = yield* open(undefined, { reader, canPrompt, canColor: true });
          const privateRow = {
            ...room,
            at: 0,
            id: "secret",
            _tag: "refusal",
            reader: "a",
            text: "private",
          } as const;
          const post = { ...notice("post", "erasable"), _tag: "talk" } as const;
          const row = notice("once", name);
          yield* s.send(type("unfinished"));
          yield* s.show(
            { ...row, room: "other", text: "forbidden" },
            { ...row, project: "other", text: "forbidden" },
            { ...privateRow, reader: "c", text: "forbidden" },
            privateRow,
            privateRow,
            row,
            row,
            { ...row, id: "twice" },
            { ...room, id: "post", reader: "a", _tag: "pending" },
            post,
            post,
            { ...room, id: "post", _tag: "removed" },
            notice("barrier"),
          );
          yield* s.until("barrier");
          const bytes = s.output.join("");
          expect(bytes).not.toContain("forbidden");
          expect(bytes.match(/private/gu) ?? []).toHaveLength(reader === "a" ? 1 : 0);
          expect(strip(bytes).split("·  " + name)).toHaveLength(3);
          expect(bytes.match(/erasable/gu)).toHaveLength(1);
          if (canPrompt) {
            yield* s.send(back);
            expect(yield* s.until("barrier")).not.toContain("erasable");
          } else expect(bytes.replaceAll("\n", "")).not.toMatch(/\p{Cc}|unfinished|land-7>/u);
          yield* Fiber.interrupt(s.fiber);
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T7 preserve every contributor, sign, outcome and starter family",
  { name: identifier, minute: integer(0, 59) },
  ({ name, minute }) =>
    Effect.gen(function* () {
      const at = new Date(2025, 0, 1, 14, minute).getTime();
      const senders = [
        person,
        { ...person, id: "second", starter: "second" },
        { id: "host", name: "host" },
        ...Array.from({ length: 5 }, (_, i) => ({ id: name + i, name, starter: "first" })),
      ] as const;
      const rows: Row[] = senders.map((actor, i) => ({ ...notice("n" + i), at, senders: [actor] }));
      rows.push(
        { ...notice("line"), _tag: "line", senders },
        { ...notice("post"), _tag: "talk" },
        { ...notice("ask"), _tag: "question" },
      );
      for (const result of ["failed", "running", "passed", "canceled"] as const)
        rows.push({ ...notice(result, "why"), _tag: "step", result });
      const outputs: string[][] = [];
      for (const canColor of [false, true]) {
        const s = yield* open(undefined, {
          canPrompt: canColor,
          canColor,
          size: canColor ? large : unsized,
        });
        yield* s.show(...rows, notice("finish"));
        yield* s.until("finish");
        const lines = s.output
          .flatMap((frame) => frame.split(/\r?\n/u).slice(0, -1))
          .map((line) => line.replaceAll(/\p{Cc}\[[?\d;]*[A-Khl]/gu, "").replaceAll("\r", ""));
        outputs.push(lines.map(strip));
        expect(lines).toHaveLength(rows.length + 1);
        if (canColor) {
          const hue = (i: number) => lines[i]?.match(/\p{Cc}\[38;2;[0-9;]+m/u)?.[0];
          expect(hue(2)).toBeUndefined();
          expect(new Set([0, 1, 3, 4, 5].map(hue)).size).toBe(5);
          expect(hue(3)).toBe(hue(6));
          expect(hue(4)).toBe(hue(7));
          expect(lines[11]).toContain("mfailed\x1b");
          expect(lines[12]).not.toContain("mrunning\x1b");
          expect(lines[13]).toContain("mpassed\x1b");
        }
        yield* Fiber.interrupt(s.fiber);
      }
      expect(outputs[1]).toEqual(outputs[0]);
      const lines = outputs[0]!;
      expect(lines[0]).toMatch(
        new RegExp("^14:" + String(minute).padStart(2, "0") + "  Ada +·  n0$", "u"),
      );
      expect(lines[8]).toContain(senders.map((s) => s.name).join(" + ") + "  >  line");
      expect(lines[9]).toMatch(/ #  post$/u);
      expect(lines[10]).toMatch(/ \?  ask$/u);
      expect(
        lines.slice(11, 15).map((s) =>
          s
            .slice(s.indexOf("Ada") + 3)
            .trim()
            .split(/ +/u)
            .slice(0, 2),
        ),
      ).toEqual([
        ["!", "failed"],
        ["·", "running"],
        ["+", "passed"],
        ["!", "canceled"],
      ]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: color the name or the rest too; take the color off behind a step's name.
it.effect.prop(
  "W12 the color of a result stays on its one word, also behind the name of a nested step",
  { name: identifier, whole: Schema.Boolean },
  ({ name, whole }) =>
    Effect.gen(function* () {
      const s = yield* open(undefined, { canColor: true, size: large });
      const row = { ...notice("a", (whole ? "failed " : "") + "tests"), _tag: "step" } as const;
      yield* s.show({ ...row, result: "failed", step: name }, notice("finish"));
      yield* s.until("finish");
      const line = s.output.join("").split(/\r?\n/u)[0]!;
      const [front, word, rest] = line.split(/\p{Cc}\[38;2;255;149;146m|\p{Cc}\[0m(?= tests)/u);
      expect(front!.endsWith("!  " + name + ": ")).toBe(true);
      expect([word, rest]).toEqual(["failed", " tests"]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: print the text as one row; show it as a refusal.
it.effect.prop(
  "T7 an answer of several lines prints one row for each, says every line again when asked again, and wears no refusal",
  { name: identifier, count: integer(1, 5) },
  ({ name, count }) =>
    Effect.gen(function* () {
      const said = Array.from({ length: count }, (_, i) => `disconnect @${name + i}: a -> @b.c`);
      const text = ["Connected here:", ...said].join("\n");
      let turn = 0;
      const s = yield* open(() => Effect.succeed({ _tag: "canceled", id: "list" + turn++, text }), {
        canColor: true,
        size: large,
      });
      for (const last of ["one", "two"]) {
        const from = s.output.length;
        yield* s.send(type("disconnect"), enter);
        yield* s.until(said.at(-1)!);
        yield* s.show(notice(last));
        yield* s.until(last);
        const printed = s.output.slice(from).join("");
        const rows = cells(printed, 100).lines.map(strip);
        expect(rows.flatMap((row) => /to you\s+·\s+(.*?)\s*$/u.exec(row)?.[1] ?? [])).toEqual([
          "Connected here:",
          ...said,
        ]);
        expect(printed).not.toContain("38;2;255;149;146");
        expect(printed).not.toContain("u000a");
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: leave the typed line out; print the answer first; fail on the reply.
it.effect.prop(
  "T8 a line answered to its person alone stands in the log right above its answer",
  { name: identifier, count: integer(1, 4) },
  ({ name, count }) =>
    Effect.gen(function* () {
      const [first, ...rest] = Array.from({ length: count }, (_, i) => `${name}${i} answers`);
      const line = "stop @" + name;
      const s = yield* open(() => Effect.succeed({ _tag: "local", said: [first!, ...rest] }), {
        size: large,
      });
      yield* s.send(type(line), enter);
      yield* s.until(rest.at(-1) ?? first!);
      const from = s.output.length;
      yield* s.show(notice("later"));
      yield* s.until("later");
      const printed = s.output.slice(0, from).join("");
      const rows = cells(printed, 100).lines.map((row) => strip(row).trimEnd());
      const said = rows.flatMap((row) => /\d\d:\d\d {2}\S+ +[>·] {2}(.*)$/u.exec(row)?.[1] ?? []);
      expect(said).toEqual([line, first, ...rest]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T9 end, write failure and interruption release every reader and discard drafts",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const mode of ["end", "fail", "interrupt"])
        for (const draft of ["", name])
          for (const history of [false, true]) {
            const s = yield* calls();
            if (draft) {
              yield* s.send(type(draft));
              yield* s.until(draft);
            }
            if (history) {
              yield* s.send(back);
              expect(yield* s.next).toContain("\x1b[?1049h");
            }
            if (mode === "fail") {
              yield* s.fail;
              yield* s.resize(large);
              expect(yield* Effect.flip(Fiber.join(s.fiber))).toBeDefined();
            } else {
              if (mode === "end") {
                yield* s.end;
                yield* Fiber.join(s.fiber);
              } else yield* Fiber.interrupt(s.fiber);
              expect(s.output.at(-1)).toContain("\x1b[?2004l");
              if (history) expect(s.output.at(-1)).toContain("\x1b[?1049l");
            }
            expect(s.ended.sort()).toEqual(["keys", "rows", "sizes"]);
            const count = s.output.length;
            yield* s.send(enter);
            yield* s.show(notice("late"));
            yield* TestClock.adjust(0);
            expect(s.output).toHaveLength(count);
            expect(s.ids).toEqual([]);
          }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T2 redirected EOF drains completed lines in order and drops the tail",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const sent: string[] = [];
      const s = yield* open(
        (source) =>
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            sent.push(source);
            return {
              _tag: "refused",
              fault: {
                code: "invalid",
                explanation: "invalid",
                range: { start: 0, end: 0 },
                related: [],
              },
            } as const;
          }),
        { canPrompt: false },
      );
      yield* s.send(type(name), enter, type("again"), enter, type("tail"));
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(sent).toEqual([name, "again"]);
      expect(s.output.join("").match(/to you/gu)).toHaveLength(2);
      expect(s.output.join("")).not.toContain("tail");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T10 a line answered to its person alone is shown as it was typed, with its answer right under it, each time and in its turn",
  { name: identifier, said: Arbitrary.array(identifier, { minLength: 0, maxLength: 3 }) },
  ({ name, said }) =>
    Effect.gen(function* () {
      const line = "stop @" + name;
      const [first, ...rest] = said;
      const s = yield* open(
        (source) =>
          Effect.succeed(
            source === line
              ? { _tag: "local", ...(first ? { said: [first, ...rest] as const } : {}) }
              : {
                  _tag: "refused",
                  fault: {
                    code: "no",
                    explanation: "Not taken.",
                    related: [],
                    range: { start: 0, end: 0 },
                  },
                },
          ),
        { canPrompt: false },
      );
      for (const source of [line, "refused", line]) yield* s.send(type(source), enter);
      yield* s.end;
      yield* Fiber.join(s.fiber);
      const rows = strip(s.output.join("")).match(/(?<= [>·] {2}).*/gu);
      // With no answer it is a local line of another kind, such as an empty one, and shows nothing as before.
      const own = first ? [line, ...said] : [];
      expect(rows).toEqual([...own, "refused", "Not taken.", ...own]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T3 input end and empty Ctrl+D drain Enters behind blocked admission",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const close of ["end", "Ctrl+D"]) {
        const first = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const calls: string[] = [];
        const s = yield* open((source) =>
          Effect.gen(function* () {
            calls.push(source);
            yield* Deferred.succeed(first, undefined);
            yield* Deferred.await(release);
            return { _tag: "local" } as const;
          }),
        );
        yield* s.send(type(name), enter);
        yield* Deferred.await(first);
        yield* s.send(type("second"), enter);
        if (close === "end") yield* s.end;
        else yield* s.send(eof);
        yield* s.until("second");
        yield* s.next;
        yield* TestClock.adjust(0);
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(s.fiber);
        expect(calls).toEqual([name, "second"]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T6 a pending reply survives a missed read and never outlives the matching result",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const outcome of ["late", "early", "refusal"]) {
        const first = yield* Deferred.make<string>();
        const release = yield* Deferred.make<void>();
        const s = yield* open((_, id) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(first, id);
            yield* Deferred.await(release);
            return outcome === "refusal"
              ? ({
                  _tag: "refused",
                  fault: {
                    code: "denied",
                    explanation: "denied",
                    range: { start: 0, end: 0 },
                    related: [],
                  },
                } as const)
              : ({ _tag: "pending" } as const);
          }),
        );
        yield* s.send(type("# " + name), enter, type("next"));
        const id = yield* Deferred.await(first);
        yield* s.until("> next");
        const echo = { ...notice(id, "posted"), _tag: "talk" } as const;
        const pending = { ...room, id, _tag: "pending", reader: "a" } as const;
        if (outcome === "early") {
          yield* s.show(echo);
          yield* s.until("posted");
        }
        if (outcome === "refusal") {
          yield* s.show(pending);
          yield* s.until("pending");
        }
        yield* Deferred.succeed(release, undefined);
        const frame = yield* s.next;
        if (outcome === "late") {
          expect(frame).toContain("pending");
          yield* s.show({ ...echo, id: "unrelated" });
          expect(yield* s.next).toContain("pending");
          yield* s.show(echo);
          expect(yield* s.next).not.toContain("pending");
        } else expect(frame).not.toContain("pending");
        yield* s.show(pending, notice("barrier"));
        expect(yield* s.until("barrier")).not.toContain("pending");
        yield* Fiber.interrupt(s.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T5 a long room name leaves room to edit and see pending status",
  { length: integer(33, 100) },
  ({ length }) =>
    Effect.gen(function* () {
      const s = yield* open(undefined, { label: "r".repeat(length) });
      yield* s.send(type("draft"));
      const frame = cells(yield* s.next, 36);
      expect(frame.line).toMatch(/^r+> draft$/u);
      expect(frame.cursor).toBeLessThan(36);
      yield* s.show({ ...room, id: "id", reader: "a", _tag: "pending" });
      expect(cells(yield* s.next, 36).line).toMatch(/^r+> draft pending$/u);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T5 a letter at a wrap boundary does not leave stale rows",
  { length: integer(26, 75) },
  ({ length }) =>
    Effect.gen(function* () {
      for (const count of [28, 64, length]) {
        const s = yield* open(undefined, { size: large });
        yield* s.send(type("x".repeat(count) + "y"), key("left"));
        yield* s.until("xy");
        const old = cells(yield* s.next, large.columns);
        yield* s.resize(small);
        const screen = reflow(old, yield* s.next, small.columns);
        expect(screen).toHaveLength(2);
        expect(screen[0]).toBe("printed");
        expect(screen[1]).toMatch(/^land-7> x+y$/u);
        yield* Fiber.interrupt(s.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

const shift = (direction: string) => {
  const input = key(direction);
  return { ...input, key: { ...input.key, shift: true } };
};
const copies = (output: readonly string[]) =>
  output
    .join("")
    .split("\x1b]52;c;")
    .slice(1)
    .map((frame) => Schema.decodeUnknownSync(Schema.StringFromBase64)(frame.split("\x07")[0]));

// Plant: copy the text as the program gave it.
it.effect.prop(
  "W12 a step's line copied from look-back is the line that was printed: whose it is, its result once, then the rest",
  { name: identifier, whole: Schema.Boolean },
  ({ name, whole }) =>
    Effect.gen(function* () {
      const s = yield* open();
      const row = { ...notice("a", (whole ? "failed " : "") + "tests"), _tag: "step" } as const;
      yield* s.show({ ...row, result: "failed", step: name });
      yield* s.until("tests");
      const line = name + ": failed tests";
      yield* s.send(back, ...Array.from(line, () => shift("right")), type("c"), escape, eof);
      yield* Fiber.join(s.fiber);
      expect(copies(s.output)).toEqual([line]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Copy selects only original graphemes and reuse waits for Enter",
  {
    name: identifier,
    first: from("界", "👩‍💻", "é", " ", "\x1b"),
    second: from("a", "界", "🌿", "é", "\t"),
  },
  ({ name, first, second }) =>
    Effect.gen(function* () {
      const source = "#" + first + second + "  " + name;
      for (const reverse of [true, false]) {
        const s = yield* calls();
        yield* s.show({ ...notice("original", source.slice(1)), _tag: "talk" });
        yield* s.until(name);
        yield* s.send(back);
        expect(strip(yield* s.next)).toContain("copy");
        yield* s.show(notice("later"));
        yield* s.resize(large);
        yield* s.send(type("c"), key("right"));
        if (reverse) yield* s.send(key("right"), key("right"));
        const move = shift(reverse ? "left" : "right");
        yield* s.send(move, move, type("c"), type("r"));
        yield* s.until("land-7> #");
        expect(copies(s.output)).toEqual([first + second]);
        expect(s.ids).toEqual([]);
        yield* s.send(enter, eof);
        yield* Fiber.join(s.fiber);
        expect(yield* s.submitted).toBe(source);
        expect(s.ids).toHaveLength(1);
      }
      const redirected = yield* open(undefined, { canPrompt: false });
      yield* redirected.show(notice(name));
      yield* redirected.until(name);
      yield* redirected.send(back, shift("right"), type("c"), type("r"));
      yield* redirected.end;
      yield* Fiber.join(redirected.fiber);
      expect(copies(redirected.output)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A removal invalidates selection and a diagnostic is never reused",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const source = '  @actor  check "' + name + '" ';
      const sent: string[] = [];
      const s = yield* open(
        (text) =>
          Effect.sync(() => {
            sent.push(text);
            return {
              _tag: "refused",
              fault: {
                code: "refused",
                range: { start: 0, end: 0 },
                related: [],
                explanation: "denied",
              },
            };
          }),
        { size: large },
      );
      yield* s.send(type(source), enter);
      yield* s.until("denied");
      yield* s.send(back);
      expect(strip(yield* s.next)).toContain("reuse");
      yield* s.send(shift("right"), type("c"), type("r"), key("up"), type("r"));
      yield* s.until("land-7> " + source);
      expect(copies(s.output)).toEqual(["d"]);
      yield* s.show({ ...notice("removed", name), _tag: "talk" });
      yield* s.until(name);
      yield* s.send(back, shift("right"));
      yield* s.until(name);
      yield* s.show({ ...room, id: "removed", _tag: "removed" });
      yield* s.next;
      yield* s.send(type("c"), type("r"), escape);
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(copies(s.output)).toEqual(["d"]);
      expect(sent).toEqual([source]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F15 Tab fills the offered line and only a visible Enter submits its reference",
  { color: from("color", "plain") },
  ({ color }) =>
    Effect.gen(function* () {
      const calls: (string | undefined)[] = [];
      const question = {
        id: "offer",
        line: "kill @job --yes",
        details: ["Cannot resume."],
      } as const;
      const s = yield* open(
        (source, _id, reference) =>
          Effect.sync(() => {
            calls.push(reference);
            return source === question.line
              ? ({ _tag: "local" } as const)
              : ({ _tag: "confirmationRequired", question } as const);
          }),
        { canColor: color === "color" },
      );
      yield* s.send(type("kill @job"), enter);
      yield* s.next;
      yield* s.next;
      expect(strip(yield* s.next)).toContain("Cannot resume.");
      yield* s.send(key("tab"));
      expect(strip(yield* s.next)).toContain("> " + question.line);
      expect(calls).toEqual([undefined]);
      yield* s.resize({ columns: 30, rows: 1 });
      yield* s.next;
      yield* s.send(enter);
      yield* s.next;
      yield* s.resize(large);
      expect(strip(yield* s.next)).toContain("> " + question.line);
      expect(calls).toEqual([undefined]);
      yield* s.send(enter);
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(calls).toEqual([undefined, question.id]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M8 private mention updates replace only their own history and leave the edit alone",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const canPrompt of [true, false]) {
        const size = canPrompt ? { columns: 100, rows: 12 } : unsized;
        const s = yield* open(undefined, { reader: "a", canPrompt, canColor: true, size });
        const row = {
          ...room,
          at: 0,
          id: "first",
          reader: "a",
          _tag: "mention",
          text: "@" + name + " waiting",
        } as const;
        const received = { ...row, text: "@" + name + " received" };
        const hidden = { ...row, text: "Mention 1 received" };
        yield* s.send(type("draft"), key("left"));
        if (canPrompt) yield* s.until("draft");
        yield* s.show(
          { ...row, reader: "b", text: "forbidden" },
          row,
          row,
          { ...row, id: "second" },
          received,
          received,
          hidden,
          hidden,
          notice("barrier"),
        );
        const frame = yield* s.until("barrier");
        const bytes = strip(s.output.join(""));
        expect(bytes).not.toContain("forbidden");
        expect(bytes.split(row.text)).toHaveLength(3);
        expect(bytes.split(received.text)).toHaveLength(2);
        expect(bytes.split(hidden.text)).toHaveLength(2);
        if (canPrompt) {
          expect(cells(frame, 100)).toMatchObject({ line: "land-7> draft", cursor: 12 });
          yield* s.send(back);
          const history = strip(yield* s.until("barrier"));
          expect(history).not.toContain(received.text);
          expect(history.split(row.text)).toHaveLength(2);
          expect(history).toContain(hidden.text);
          yield* s.show({ ...row, id: "second", text: "Mention 2 refused" });
          yield* s.send(escape);
          expect(yield* s.until("draft")).toContain("draft");
        }
        yield* Fiber.interrupt(s.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F18 a narrower offer forgets earlier costs in look-back",
  { color: from("color", "plain") },
  ({ color }) =>
    Effect.gen(function* () {
      const offer = (detail: string) =>
        Effect.succeed({
          _tag: "confirmationRequired",
          question: { id: "offer", line: "stop @job --yes", details: [detail] },
        } as const);
      const s = yield* open(
        () => offer("private-cost"),
        { canColor: color === "color", size: large },
        () => offer("updated"),
      );
      yield* s.send(type("stop @job"), enter);
      yield* s.until("private-cost");
      yield* s.send(key("tab"));
      yield* s.until("updated");
      yield* s.show({ ...notice("risk", "late-charge"), transient: true });
      yield* s.until("late-charge");
      yield* s.send(back);
      const history = strip(yield* s.next);
      expect(history).not.toContain("private-cost");
      expect(history).not.toContain("late-charge");
      yield* Fiber.interrupt(s.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F15 a typed answer needs a painted frame with that job's current consequences",
  { name: identifier, gap, trailing: gap },
  ({ name, gap, trailing }) =>
    Effect.gen(function* () {
      for (const action of ["stop", "kill"]) {
        const first = { id: "a", line: action + " @first --yes", details: ["first cost"] } as const;
        const second = {
          id: "b",
          line: action + " @" + name + " --yes",
          details: ["second cost"],
        } as const;
        const calls: (string | undefined)[] = [];
        const s = yield* open(
          (_line, _id, question) =>
            Effect.sync(() => {
              calls.push(question);
              return { _tag: "local" } as const;
            }),
          { size: large },
          undefined,
          Effect.succeed([first, second]),
        );
        const line = gap + action + gap + "@" + name + gap + "--yes" + trailing;
        yield* s.send(type(line));
        const frame = strip(yield* s.next);
        yield* s.send(enter);
        const next = strip(yield* s.next);
        if (!frame.includes("second cost")) {
          expect(next).toContain("second cost");
          expect(calls).toEqual([]);
          yield* s.send(enter);
        }
        yield* s.send(type(action + " @fresh --yes"), enter);
        yield* s.end;
        yield* Fiber.join(s.fiber);
        expect(calls).toEqual([second.id, undefined]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F15 a changed or removed selection needs a new visible answer after editing",
  { name: identifier, gap, action: from("stop", "kill") },
  ({ name, gap, action }) =>
    Effect.gen(function* () {
      for (const recovered of [true, false])
        for (const removed of [false, true]) {
          let changed = false;
          const command = action + " @" + name;
          const offer = () =>
            ({
              id: "one",
              line: command + " --yes",
              details: [changed ? "new cost" : "old cost"],
            }) as const;
          const answers: (string | undefined)[] = [];
          const s = yield* open(
            (source, _id, question) =>
              Effect.sync(() => {
                if (source === command)
                  return { _tag: "confirmationRequired", question: offer() } as const;
                answers.push(question);
                return { _tag: "local" } as const;
              }),
            { size: large },
            () =>
              Effect.succeed({
                _tag: "confirmationRequired",
                ...(changed && removed ? {} : { question: offer() }),
              }),
            recovered ? Effect.sync(() => (changed && removed ? [] : [offer()])) : undefined,
          );
          if (!recovered) {
            yield* s.send(type(command), enter);
            yield* s.until("old cost");
          }
          yield* s.send(key("tab"), type(gap));
          yield* s.until("> " + offer().line);
          yield* s.next;
          changed = true;
          yield* s.send(enter);
          const frame = strip(yield* s.next);
          if (!removed) {
            expect(frame).toContain("new cost");
            expect(frame).toContain("> " + offer().line);
            yield* s.send(enter);
          }
          yield* s.end;
          yield* Fiber.join(s.fiber);
          expect(answers).toEqual(removed ? [] : ["one"]);
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F15 losing an offer keeps unrelated edits and blocks a partially edited answer",
  { name: identifier, action: from("stop", "kill"), gap },
  ({ name, action, gap }) =>
    Effect.gen(function* () {
      for (const same of [false, true]) {
        const target = action + " @" + name;
        const offer = { id: "offer", line: target + " --yes", details: ["ends"] } as const;
        let current = true;
        const sent: string[] = [];
        const s = yield* open(
          (source, _id, question) =>
            Effect.sync(() => {
              expect(question).toBeUndefined();
              sent.push(source);
              return { _tag: "local" } as const;
            }),
          { size: large },
          undefined,
          Effect.sync(() => (current ? [offer] : [])),
        );
        yield* s.send(key("tab"));
        yield* s.until("> " + offer.line);
        for (const _ of same ? "s" : " --yes") {
          yield* s.send(key("backspace"));
          yield* s.next;
        }
        const other = "2" + gap + "--yes";
        if (!same) {
          yield* s.send(type(other));
          yield* s.next;
        }
        current = false;
        if (same) yield* s.send(type("s"));
        yield* s.send(enter);
        yield* s.end;
        yield* Fiber.join(s.fiber);
        expect(sent).toEqual(same ? [] : [target + other]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R2 a narrow prompt distinguishes rooms with the same long label and id prefix",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const label = "界é".repeat(24) + name;
      const prompts: string[] = [];
      for (const ending of ["A", "B"]) {
        const destination = "same".repeat(12) + ending;
        const s = yield* open(undefined, { label, destination });
        yield* s.send(type("ready"));
        const line = cells(yield* s.until("ready"), small.columns).line;
        expect(line).toContain("> ready");
        expect(line).toContain(ending);
        prompts.push(line);
        yield* s.resize({ columns: 120, rows: 6 });
        expect(strip(yield* s.until(destination))).toContain(destination);
        yield* s.end;
        yield* Fiber.join(s.fiber);
      }
      expect(prompts[0]).not.toBe(prompts[1]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R2 room controls never skip a row between history pages",
  { count: integer(7, 14) },
  ({ count }) =>
    Effect.gen(function* () {
      const s = yield* open(undefined, { size: large, label: "room", destination: "pinned" });
      const items = Array.from({ length: count }, (_, i) => notice("row-" + i + "."));
      yield* s.show(...items);
      yield* s.until(items.at(-1)!.text);
      yield* s.send(back);
      const first = strip(yield* s.next);
      expect(first).toContain("Posting in pinned");
      expect(first).toContain(items.at(-3)!.text);
      yield* s.send(back);
      expect(strip(yield* s.next)).toContain(items.at(-4)!.text);
      yield* s.end;
      yield* Fiber.join(s.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R2 clipped pins with a shared suffix remain distinct when pending and looking back",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const frames = [];
      for (const middle of ["testing", "production"]) {
        const destination = "same".repeat(10) + middle + name + "1234567890123456".repeat(3);
        const tab = yield* open(undefined, { label: "same", destination });
        yield* tab.send(type("ready"));
        const normal = cells(yield* tab.until("ready"), small.columns).line;
        yield* tab.show({ ...room, id: "id", reader: "a", _tag: "pending" });
        const pending = cells(yield* tab.until("pending"), small.columns).line;
        yield* tab.send(back);
        const history = strip(yield* tab.next);
        frames.push({ normal, pending, history });
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
      }
      for (const view of ["normal", "pending", "history"] as const)
        expect(frames[0]![view]).not.toBe(frames[1]![view]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R2 property: a cut name keeps two rooms with one name apart, and two names of one room",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const long = "same".repeat(12);
      const path = (middle: string) => "/users/" + name + "/agents/" + long + middle + long;
      const frames: Record<"normal" | "pending" | "history", string>[] = [];
      for (const [id, destination] of [
        ["one", path("a")],
        ["two", path("a")],
        ["one", path("b")],
      ] as const) {
        const own = { ...room, room: id };
        const tab = yield* open(undefined, { label: "same", destination }, {}, undefined, own);
        yield* tab.send(type("ready"));
        const normal = cells(yield* tab.until("ready"), small.columns).line;
        yield* tab.show({ ...own, id: "id", reader: "a", _tag: "pending" });
        const pending = cells(yield* tab.until("pending"), small.columns).line;
        yield* tab.send(back);
        const history = strip(yield* tab.next);
        expect(history).toContain("Posting in ");
        frames.push({ normal, pending, history });
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
      }
      const different = (view: "normal" | "pending" | "history") =>
        new Set(frames.map((frame) => frame[view])).size;
      expect({
        normal: different("normal"),
        pending: different("pending"),
        history: different("history"),
      }).toEqual({ normal: 3, pending: 3, history: 3 });
    }).pipe(Effect.scoped),
  depth,
);

it("R1 type: a generic writer can forward its row stream unchanged", () => {
  const adapt: typeof run = <E, R>(...args: Parameters<typeof run<E, R>>) => {
    const rows: Stream.Stream<Row, E, R> = args[1];
    return run(args[0], rows);
  };
  expectTypeOf(adapt).toEqualTypeOf(run);
});

it.effect.prop(
  "R3 a notice with extra membership metadata is still a row",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const s = yield* open();
      const extra = { ...notice("status", "status" + name), membership: "member" };
      const row: Row = extra;
      yield* s.show(row);
      expect(yield* s.until("status")).toContain("status" + name);
      yield* s.end;
      yield* Fiber.join(s.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R9 standalone Meta Escape undoes Tab and exits room history without moving the draft",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const sent: string[] = [];
      const session = yield* open(
        (source) => {
          sent.push(source);
          return Effect.succeed({ _tag: "local" });
        },
        { label: "room", destination: "pinned", size: large },
      );
      const program = "land" + name;
      yield* session.show({
        refresh: Effect.succeed({
          actors: new Map(),
          taken: new Set<string>(),
          programs: new Map(),
          imports: new Map([["/work", [program]]]),
        }),
      });
      yield* Effect.repeat(Effect.yieldNow, { times: 100 });
      const raw = { ...escape, key: { ...escape.key, meta: true } };
      const tab = key("tab", false, "\t");
      yield* session.send(type("from /work use la"), tab, raw, back, raw, type("n"), tab, enter);
      yield* session.end;
      yield* Fiber.join(session.fiber);
      expect(session.output.map(strip).join("")).toContain("Posting in pinned");
      expect(sent).toEqual(["from /work use " + program]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F15 reuse of a refused answer keeps its question even when another has the same line",
  { name: identifier, action: from("stop", "kill") },
  ({ name, action }) =>
    Effect.gen(function* () {
      const line = action + " @" + name + " --yes";
      const original = { id: "original", line, details: ["original cost"] } as const;
      const other = { id: "other", line, details: ["other cost"] } as const;
      for (const live of [true, false]) {
        const answers: (string | undefined)[] = [];
        const s = yield* open(
          (_source, _id, question) =>
            Effect.sync(() => {
              answers.push(question);
              return {
                _tag: "refused",
                fault: {
                  code: "refused",
                  range: { start: 0, end: 0 },
                  related: [],
                  explanation: "denied",
                },
              } as const;
            }),
          { size: large },
          undefined,
          Effect.sync(() => (!answers.length ? [original] : live ? [other, original] : [other])),
        );
        yield* s.send(key("tab"), type(" "), enter);
        yield* s.until("denied");
        yield* s.show({ invalidate: true });
        yield* s.until("other cost");
        yield* s.send(back, key("up"));
        // One frame for each key.
        yield* s.until("r reuse");
        yield* s.until("r reuse");
        // The first frame after these is drawn when the line is back in the prompt, or when it is refused there.
        // So nothing is in flight behind the Enter, and only the check of the reused line can hold it back.
        yield* s.send(type("r"), key("left"));
        const drawn = strip(yield* s.next);
        if (live) expect(drawn).toContain("original cost");
        yield* s.send(enter);
        yield* s.end;
        yield* Fiber.join(s.fiber);
        expect(answers).toEqual(live ? [original.id, original.id] : [original.id]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F15 an answer reused and sent in one burst goes nowhere, since its question was not on the screen yet",
  { name: identifier, action: from("stop", "kill") },
  ({ name, action }) =>
    Effect.gen(function* () {
      const line = action + " @" + name + " --yes";
      const original = { id: "original", line, details: ["original cost"] } as const;
      const other = { id: "other", line, details: ["other cost"] } as const;
      const answers: (string | undefined)[] = [];
      const s = yield* open(
        (_source, _id, question) =>
          Effect.sync(() => {
            answers.push(question);
            const range = { start: 0, end: 0 };
            const fault = { code: "refused", range, related: [], explanation: "denied" };
            return { _tag: "refused", fault } as const;
          }),
        { size: large },
        undefined,
        Effect.sync(() => (answers.length ? [other, original] : [original])),
      );
      yield* s.send(key("tab"), type(" "), enter);
      yield* s.until("denied");
      yield* s.show({ invalidate: true });
      yield* s.until("other cost");
      yield* s.send(back, key("up"), type("r"), enter);
      yield* s.until("original cost");
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(answers).toEqual([original.id]);
    }).pipe(Effect.scoped),
  depth,
);
