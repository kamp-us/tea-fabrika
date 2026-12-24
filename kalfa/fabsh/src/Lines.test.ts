import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Fiber, Schema } from "effect";

import { stepLine } from "./internal/Rows.ts";
import { from, integer } from "./Line.test-support.ts";
import { cellsOf, type Drawing, monitor } from "./Monitor.test-support.ts";
import { back, clear, key, notice, open, room, strip, type } from "./terminal.test-support.ts";
import type { Row } from "./terminal.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 25, full: 250 }) } };
const boolean = Arbitrary.schema(Schema.Boolean);
const drawings = from("joined", "apart");
const at = new Date(2025, 0, 1, 21, 19).getTime();
const clock = "21:19";
const family = "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}";
const pieces = [
  "a",
  " ",
  "word ",
  "f(x) => { ",
  "\n",
  "\r\n",
  "\n    ",
  "\n[0m",
  "\n[31m",
  "averyverylongwordwithnospace",
  "界",
  "\u00e9",
  "e\u0301",
  family,
  "\u{1f44d}\u{1f3fd}",
  "\u{1f1f9}\u{1f1f7}",
  "\u3164",
  "\u1100\u1161\u11a8",
  "\t",
  "\r",
  "\x1b[H",
  "\x1b[?7h",
] as const;
type Kind = Exclude<Row["_tag"], "pending" | "removed">;
const text = Arbitrary.map(
  Arbitrary.array(Arbitrary.all({ piece: from(...pieces), times: integer(1, 24) }), {
    minLength: 1,
    maxLength: 12,
  }),
  (parts) => parts.map(({ piece, times }) => piece.repeat(times)).join(""),
);
// Names that end before half a window, take most of one, or are wider than it.
const names = {
  short: ["ada"],
  several: ["ada", "scout", "forge"],
  long: ["an-agent-whose-name-goes-on-and-on-until-it-is-wider-than-a-window"],
  words: ["the one who reads", "the one who writes"],
  wide: ["界".repeat(20)],
  joined: [family.repeat(4)],
  filled: ["x" + "\u3164".repeat(12)],
  broken: ["ada\nnoor"],
} as const;
type Names = keyof typeof names;
const senders = (who: Names) => {
  const [first, ...rest] = names[who].map((name, i) => ({ id: name + i, name, starter: name + i }));
  return [first!, ...rest] as const;
};
const kinds = from("talk", "line", "notice", "question", "step", "refusal", "mention", "request");
const row = (id: string, kind: Kind, who: Names, text: string): Row => {
  const fields = { ...room, id, at, text };
  if (kind === "refusal" || kind === "mention" || kind === "request")
    return { ...fields, _tag: kind, reader: "a" };
  if (kind === "step")
    return { ...fields, _tag: kind, senders: senders(who), result: "failed", step: "check it all" };
  return { ...fields, _tag: kind, senders: senders(who) };
};
const shape = Arbitrary.all({
  kind: kinds,
  who: from(...(Object.keys(names) as [Names, ...Names[]])),
  text,
});
/** A row of one letter that no other row has, so that its frame says every row before it is out. */
const last = "§";
const code = (text: string) =>
  text.replaceAll(/[^\P{Cc}\n]/gu, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
/** The text of a row as a person reads it: its breaks are breaks, and one at the very end says nothing. */
const read = (text: string) => code(text.replaceAll("\r\n", "\n").replace(/\n$/u, ""));
/** The cells before the text of a row of Ada's: the time, her name in its column and the sign. */
const ada = 19;
/** The words that a row shows behind its head. */
const wordsOf = (row: Row) =>
  read(row._tag === "step" ? stepLine(row).join("") : "text" in row ? row.text : "");
const barred = /^ *│/u;

const show = Effect.fnUntraced(function* (
  rows: readonly Row[],
  how: Drawing,
  terminal: NonNullable<Parameters<typeof open>[1]>,
) {
  const s = yield* open(undefined, { label: "r", ...terminal });
  const screen = monitor(terminal.size ?? { columns: 0, rows: 0 }, how);
  let next = 0;
  const sync = () => {
    for (; next < s.output.length; next++)
      // Without a prompt the terminal still adds the return to a line's end itself.
      screen.write(s.output[next]!.replaceAll(/\r?\n/gu, "\r\n"));
  };
  yield* s.show(...rows, { ...notice(last), at });
  yield* s.until(last);
  sync();
  return { ...s, screen, sync };
});
/** The printed lines of each row, without the prompt under them. */
const rowsOf = (lines: readonly string[]) => {
  const rows: string[][] = [];
  for (const line of lines) {
    if (barred.test(line) && rows.length) rows.at(-1)!.push(line);
    else rows.push([line]);
  }
  return rows;
};
/** Put a row's lines together again. Between two of them the text has a break, a space that is not drawn, or nothing. */
const joined = (lines: readonly string[], original: string, columns: number) => {
  // The narrowest windows have no room for spaces behind the bar.
  const bar = columns < 8 ? /^│/u : /^ *│ {2}/u;
  let place = 0;
  for (const [i, line] of lines.entries()) {
    const words = i ? line.replace(bar, "") : line;
    expect(original.slice(place, place + words.length)).toBe(words);
    place += words.length;
    if (i < lines.length - 1 && /[\n ]/u.test(original[place] ?? "")) place++;
  }
  expect(original.slice(place)).toBe("");
};

// Plants: leave a break to the terminal; no bar on the second page of look-back; print the head as it is.
it.effect.prop(
  "ML1 every further line of a row starts with its bar, live, reopened, on each page of look-back and in a marked text",
  {
    shapes: Arbitrary.array(shape, { minLength: 1, maxLength: 4 }),
    widths: Arbitrary.all([integer(3, 200), integer(3, 60)]),
    height: integer(4, 30),
    how: drawings,
    canColor: boolean,
  },
  ({ shapes, widths, height, how, canColor }) =>
    Effect.gen(function* () {
      const rows = shapes.map(({ kind, who, text }, i) => row("row" + i, kind, who, text));
      for (const columns of widths) {
        const size = { columns, rows: height };
        const s = yield* show(rows, how, { canColor, size });
        const starts = s.screen
          .log()
          .slice(0, -1)
          .filter((line) => !barred.test(line));
        expect(starts.map((line) => line.slice(0, 5))).toEqual(
          Array.from({ length: rows.length + 1 }, () => clock.slice(0, columns)),
        );
        const look = (marked: boolean) => {
          s.sync();
          const lines = s.screen.view();
          expect(lines.length).toBeLessThanOrEqual(height);
          // The first and the last line are the controls.
          for (const line of lines.slice(1, -1))
            expect(line).toMatch(marked ? /^(?: *│|\d\d:)/u : /^(?: *│|\d\d:|P)/u);
        };
        yield* s.send(back);
        yield* s.next;
        for (const press of [key("up"), type("]"), type("]"), type("["), back]) {
          yield* s.send(press);
          yield* s.next;
          look(false);
        }
        yield* s.send(key("up"));
        yield* s.next;
        for (const press of ["right", "right", "left"]) {
          yield* s.send({ ...key(press), key: { ...key(press).key, shift: true } });
          yield* s.next;
          look(true);
        }
        yield* Fiber.interrupt(s.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

const paddings = [" ", "word ", "ab", "界", family, "\u3164", "\u1100", "e\u0301"] as const;
// Plants: a bar only after a real break; leave the terminal's wrapping on.
it.effect.prop(
  "ML2 a message that holds a row of the room, anywhere in the text, reads as a part of that message",
  {
    columns: Arbitrary.map(integer(0, 4), (i) => [30, 40, 80, 100, 120][i]!),
    padding: from(...paddings),
    line: integer(1, 3),
    how: drawings,
    counted: drawings,
  },
  ({ columns, padding, line, how, counted }) =>
    Effect.gen(function* () {
      const noor = { ...notice("noor", "approved"), _tag: "talk", at } as const;
      const wide = yield* show([{ ...noor, senders: [{ id: "n", name: "noor" }] }], how, {
        size: { columns: 200, rows: 9 },
      });
      const other = wide.screen.log()[0]!;
      expect(other).toMatch(/^21:19 {2}noor .*approved$/u);
      const room = columns - ada;
      const rows = Array.from({ length: 17 }, (_, i) => {
        // From 8 cells before the end of a line to 8 after it.
        const cells = line * room + i - 8;
        const each = cellsOf(padding, counted);
        const pad = padding.repeat(each ? Math.floor(cells / each) : cells);
        const text = (pad + " ".repeat(each ? cells % each : 0) + other).repeat(2);
        return row("row" + i, "talk", "short", [text, other, "[0m" + other].join("\n"));
      });
      const s = yield* show(rows, how, { size: { columns, rows: 20 } });
      const starts = s.screen
        .log()
        .slice(0, -1)
        .filter((line) => !barred.test(line));
      expect(starts).toHaveLength(rows.length + 1);
      for (const line of starts) expect(line).toMatch(/^21:19 {2}(?!noor)/u);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: measure with `displayWidth` alone; trim a line; drop a blank line; drop a character wider than its line.
it.effect.prop(
  "ML3 every character of a row is on the screen, in order, with its indentation and its blank lines",
  { shape, columns: integer(3, 160), how: drawings, canPrompt: boolean },
  ({ shape: { kind, who, text }, columns, how, canPrompt }) =>
    Effect.gen(function* () {
      const only = row("only", kind, who, text);
      const s = yield* show([only], how, { size: { columns, rows: 20 }, canPrompt });
      const [lines] = rowsOf(s.screen.log());
      const people =
        "senders" in only ? names[who].map(code).join(" + ").replaceAll("\n", "\\u000a") : "to you";
      const words = wordsOf(only);
      const signs: Partial<Record<Kind, string>> = {
        talk: "#",
        line: ">",
        question: "?",
        step: "!",
      };
      const sign = signs[kind] ?? "·";
      const gap = " ".repeat(Math.max(2, 9 - cellsOf(people)));
      joined(lines!, clock + "  " + people + gap + sign + "  " + words, columns);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: let a lone return through.
it.effect.prop(
  "ML4 a line break is the only control character that is not shown as a code",
  { char: integer(0, 0x40), columns: integer(40, 90) },
  ({ char, columns }) =>
    Effect.gen(function* () {
      // The control characters are 0 to 1f and 7f to 9f.
      const control = String.fromCharCode(char < 0x20 ? char : char + 0x5f);
      const s = yield* show([row("one", "talk", "short", "a" + control + "b\r\nc\rd")], "joined", {
        size: { columns, rows: 9 },
      });
      const lines = s.screen.log().slice(0, -2);
      expect(lines.map((line) => line.slice(ada))).toEqual([
        ...(control === "\n" ? ["a", "b"] : ["a" + code(control) + "b"]),
        "c\\u000dd",
      ]);
      expect(s.output.join("")).not.toMatch(/[\t\x80-\x9f]/u);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: erase by the height of the answer.
it.effect.prop(
  "ML5 a resize keeps the prompt and the rows above it, under an answer of 90 lines",
  {
    first: integer(30, 160),
    widths: Arbitrary.array(integer(30, 160), { minLength: 1, maxLength: 4 }),
    long: integer(1, 12),
    how: drawings,
  },
  ({ first, widths, long, how }) =>
    Effect.gen(function* () {
      const text = Array.from({ length: 90 }, (_, i) => "  line " + i + " word".repeat(i % long));
      const s = yield* show([row("one", "talk", "short", text.join("\n"))], how, {
        size: { columns: first, rows: 24 },
      });
      const printed = s.screen.whole().slice(0, -1);
      expect(printed.length).toBeGreaterThanOrEqual(91);
      yield* s.send(type("draft"));
      yield* s.until("draft");
      s.sync();
      for (const columns of widths) {
        const size = { columns, rows: 24 };
        s.screen.resize(size);
        yield* s.resize(size);
        yield* s.next;
        s.sync();
        expect(s.screen.whole()).toEqual([...printed, "r> draft"]);
      }
      yield* s.send(clear);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: no reset before the bar.
it.effect.prop(
  "ML6 color changes no cell of a row and never colors the bar",
  { shape, columns: integer(3, 90), how: drawings },
  ({ shape: { kind, who, text }, columns, how }) =>
    Effect.gen(function* () {
      const only = row("only", kind, who, text);
      const seen: string[][] = [];
      for (const canColor of [false, true]) {
        const s = yield* show([only], how, { canColor, size: { columns, rows: 20 } });
        const lines = s.screen.log();
        const colors = s.screen.colors();
        seen.push(lines);
        for (const [i, line] of lines.entries()) {
          const bar = barred.exec(line)?.[0].length ?? 0;
          expect(colors[i]!.slice(0, bar).filter(Boolean)).toEqual([]);
          if (!canColor) expect(colors[i]!.filter(Boolean)).toEqual([]);
        }
        // A name's color goes on behind the bar until the name ends.
        if (canColor && kind === "talk" && who === "long" && columns < 60)
          expect(colors.filter((line) => line.some(Boolean)).length).toBeGreaterThan(1);
        yield* Fiber.interrupt(s.fiber);
      }
      expect(seen[1]).toEqual(seen[0]);
      expect(rowsOf(seen[0]!)).toHaveLength(3);
    }).pipe(Effect.scoped),
  depth,
);

const off = "\x1b[?7l";
const on = "\x1b[?7h";
// Plants: leave wrapping off; turn it off for the controls too.
it.effect.prop(
  "ML7 the terminal's wrapping is off for the lines of messages alone, and on again after every write",
  { shape, columns: integer(12, 90), controls: boolean },
  ({ shape: { kind, who, text }, columns, controls }) =>
    Effect.gen(function* () {
      const s = yield* show([row("only", kind, who, text)], "joined", {
        size: { columns, rows: 14 },
        ...(controls ? { destination: "/public" } : {}),
      });
      yield* s.send(back);
      yield* s.next;
      yield* s.send(key("up"));
      yield* s.next;
      yield* s.send(key("right"));
      yield* s.next;
      const written = s.output.filter((frame) => frame.includes(off));
      // Each row was printed, or both in one frame, and look-back drew three.
      expect(written.length).toBeGreaterThanOrEqual(4);
      for (const frame of written) {
        const [before, ...parts] = frame.split(off);
        expect(parts).toHaveLength(1);
        const [lines, after, ...more] = parts[0]!.split(on);
        expect(more).toEqual([]);
        for (const line of strip(lines!).split("\r\n").filter(Boolean))
          expect(line).toMatch(/^(?: *│|\d\d:)/u);
        expect(strip(before! + after)).not.toContain("│");
      }
      s.sync();
      expect(s.screen.wrapping()).toBe(true);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: leave the code out of the opening write.
it.effect("ML8 opening the room turns on the wrapping that a killed one left off", () =>
  Effect.gen(function* () {
    const s = yield* open();
    const screen = monitor({ columns: 36, rows: 12 }, "joined", false);
    screen.write(s.output[0]!);
    expect(s.output[0]).toContain("\x1b[?2004h");
    expect(screen.wrapping()).toBe(true);
  }).pipe(Effect.scoped),
);

// Plants: lay out by whether a question can be asked; send the codes to a dumb terminal.
it.effect.prop(
  "ML9 a known width lays a row out, with codes only for a terminal that knows them, and with none known only a break starts a line",
  { shape, columns: integer(3, 90), canAnimate: boolean, how: drawings },
  ({ shape: { kind, who, text }, columns, canAnimate, how }) =>
    Effect.gen(function* () {
      const only = row("only", kind, who, text);
      const size = { columns, rows: 20 };
      const s = yield* show([only], how, { canPrompt: false, canAnimate, size });
      const lines = s.screen.log().slice(0, -1);
      expect(lines.filter((line) => !barred.test(line))).toHaveLength(2);
      const bytes = s.output.join("");
      expect(bytes.includes(off)).toBe(canAnimate);
      expect(bytes.replaceAll(off, "").replaceAll(on, "").replaceAll("\n", "")).not.toMatch(
        /\p{Cc}/u,
      );
      const file = yield* show([only], how, { canPrompt: false });
      const saved = file.output.join("");
      expect(saved.replaceAll("\n", "")).not.toMatch(/\p{Cc}/u);
      const [first, ...rest] = saved.split("\n").slice(0, -2);
      expect(first).toMatch(/^21:19/u);
      expect(rest).toHaveLength(wordsOf(only).split("\n").length - 1);
      for (const line of rest) expect(line).toMatch(barred);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: show the first lines whatever is marked; break the text before the caret by itself.
it.effect.prop(
  "ML11 a marked text in look-back always shows the end that moves",
  {
    parts: Arbitrary.array(from("a ", "word ", "\n", "\n\n", "averylongword", "界", "\t"), {
      minLength: 12,
      maxLength: 30,
    }),
    columns: integer(8, 40),
    height: integer(3, 6),
    left: boolean,
  },
  ({ parts, columns, height, left }) =>
    Effect.gen(function* () {
      const s = yield* show([row("only", "talk", "short", parts.join(""))], "joined", {
        size: { columns, rows: height },
      });
      const press = Effect.fnUntraced(function* (name: string, shift: boolean) {
        yield* s.send({ ...key(name), key: { ...key(name).key, shift } });
        yield* s.next;
      });
      yield* s.send(back);
      yield* s.next;
      yield* press("up", false);
      if (left) for (let i = 0; i < 30; i++) yield* press("right", false);
      for (let i = 0; i < 30; i++) {
        yield* press(left ? "left" : "right", true);
        s.sync();
        expect(s.screen.view().slice(1, -1).join("")).toContain(left ? "[" : "]");
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: stop after a fixed count of lines.
it.effect("ML10 scenario: a message of 200,000 bytes arrives whole and in order", () =>
  Effect.gen(function* () {
    const sent = Array.from({ length: 20_000 }, (_, i) => String(i).padStart(9, "0"));
    const s = yield* show([row("one", "talk", "short", sent.join("\n"))], "joined", {
      size: { columns: 80, rows: 24 },
    });
    const lines = s.screen.log().slice(0, -2);
    expect(lines).toHaveLength(sent.length);
    expect(sent.findIndex((line, i) => lines[i]!.slice(ada) !== line)).toBe(-1);
  }).pipe(Effect.scoped),
);
