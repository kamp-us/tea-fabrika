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
  "हिन्दी ",
  "க்ஷி",
  "\u00ad",
  "☝",
  "\u2630",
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
/**
 * Put a row's lines together again. Between two of them the text has a break, a space that the full line had no room
 * for, or nothing. Spaces at the end of a line of the text are not drawn either when they do not fit.
 */
const joined = (lines: readonly string[], original: string, columns: number) => {
  // The narrowest windows have no room for spaces behind the bar.
  const bar = columns < 8 ? /^│/u : /^ *│ {2}/u;
  let place = 0;
  for (const [i, line] of lines.entries()) {
    const words = i ? line.replace(bar, "") : line;
    expect(original.slice(place, place + words.length)).toBe(words);
    // A line with nothing on it is a blank line of the text, or a part of the spaces before a word.
    if (i && !words.trim())
      expect(original[place - 1] === "\n" || /^ +[^ \n]/u.test(original.slice(place))).toBe(true);
    place += words.length;
    const spaces = /^ +(?=\n|$)/u.exec(original.slice(place))?.[0] ?? "";
    const dropped = spaces || (i < lines.length - 1 && original[place] === " " ? " " : "");
    if (dropped && /^[ -~│]*$/u.test(line)) expect(line).toHaveLength(columns);
    place += dropped.length;
    if (i < lines.length - 1 && original[place] === "\n") place++;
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
        // Lengths around the end of a line.
        const cells = line * room + i - 8;
        const each = cellsOf(padding, counted);
        const pad = padding.repeat(each ? Math.floor(cells / each) : cells);
        const text = (pad + " ".repeat(each ? cells % each : 0) + other).repeat(2);
        return row("row" + i, "talk", "short", text + "\n" + other);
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

const scripts = [
  "यह किताब बहुत अच्छी है और मुझे हिन्दी में लिखना पसंद है क्योंकि यह मेरी भाषा है। ",
  "நான் தமிழில் எழுத விரும்புகிறேன் ஏனெனில் இது என் மொழி. ",
  "আমি বাংলায় লিখতে ভালোবাসি কারণ এটি আমার ভাষা। ",
  "ฉันชอบเขียนภาษาไทยเพราะเป็นภาษาของฉันและที่นี่ก็มีน้ำ ",
  "أُحِبُّ الكِتابَةَ بِاللُّغَةِ العَرَبِيَّةِ لِأَنَّها لُغَتي. ",
  "ok ☝ ✌ ⛹ yes ",
  "a " + family + " and " + family + " ",
  "co\u00adop\u00ader\u00ada\u00adtion ",
  "Cafe\u0301 Vie\u0323\u0302t ",
] as const;
// Plant: count a mark as no cell.
it.effect.prop(
  "ML12 ordinary lines of other scripts are whole on the screen, however many cells their marks take",
  { script: from(...scripts), times: integer(1, 6), columns: integer(30, 120), how: drawings },
  ({ script, times, columns, how }) =>
    Effect.gen(function* () {
      const text = script.repeat(times).trimEnd();
      const s = yield* show([row("only", "talk", "short", text)], how, {
        size: { columns, rows: 20 },
      });
      const [lines] = rowsOf(s.screen.log());
      joined(lines!, clock + "  ada      #  " + text, columns);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: start a line for each space that does not fit; drop one of them alone.
it.effect.prop(
  "ML13 spaces at the end of a line of the text never add a blank line",
  {
    columns: integer(26, 120),
    over: integer(-2, 2),
    spaces: integer(1, 5),
    after: from("", "\nnext", "\n\nnext"),
  },
  ({ columns, over, spaces, after }) =>
    Effect.gen(function* () {
      // A narrow window has more room on its second line than behind the head.
      const first = "x".repeat(columns - ada + over);
      const s = yield* show(
        [row("only", "talk", "short", first + " ".repeat(spaces) + after)],
        "joined",
        {
          size: { columns, rows: 20 },
        },
      );
      const lines = s.screen.log().slice(0, -2);
      const drawn = lines.map((line, i) => (i ? line.replace(/^ *│/u, "") : line).trim());
      expect(drawn.slice(over > 0 ? 2 : 1)).toEqual(after.split("\n").slice(1));
    }).pipe(Effect.scoped),
  depth,
);

// Plant: let a word leave the spaces that its line starts with.
it.effect.prop(
  "ML14 the first word of a line stays behind its indentation, in the first line of a text too",
  { columns: integer(26, 120), indent: integer(1, 6), length: integer(1, 60), later: boolean },
  ({ columns, indent, length, later }) =>
    Effect.gen(function* () {
      const line = " ".repeat(indent) + "w".repeat(length);
      const s = yield* show([row("only", "talk", "short", (later ? "x\n" : "") + line)], "joined", {
        size: { columns, rows: 20 },
      });
      const drawn = s.screen.log()[later ? 1 : 0]!;
      const words = later ? drawn.replace(/^ *│ {2}/u, "") : drawn.slice(ada);
      expect(words).toBe(line.slice(0, words.length));
      expect(words).toMatch(/^ +w/u);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: print the details without a bar.
it.effect.prop(
  "ML15 every line under My requests starts with its bar, the details too",
  {
    text,
    details: Arbitrary.array(text, { minLength: 1, maxLength: 4 }),
    columns: integer(8, 90),
    how: drawings,
  },
  ({ text, details, columns, how }) =>
    Effect.gen(function* () {
      const size = { columns, rows: 60 };
      const s = yield* open(undefined, { label: "r", size }, {}, undefined, {
        inspect: () => Effect.succeed([{ id: "one", text: "@job " + text, detail: details }]),
      });
      const screen = monitor(size, how);
      yield* s.send(back, type("m"));
      let next = 0;
      // The heading names the list, also in a window that cuts it.
      const heading = "My requests · all jobs".slice(0, columns - 1);
      while (!screen.view()[0]?.startsWith(heading)) {
        yield* s.next;
        for (; next < s.output.length; next++) screen.write(s.output[next]!);
      }
      const lines = screen.view().slice(1, -1);
      expect(lines.length).toBeGreaterThan(details.length);
      for (const line of lines) expect(line).toMatch(barred);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: take the place of the bar from the most cells that a name can have.
it.effect.prop(
  "ML16 the bar stands under the sign where a terminal joins the letters of a name, and never at the left edge where it does not",
  {
    people: Arbitrary.array(from("प्रिया", "हिन्दी", "क्षितिज", family, "Rene\u0301", "ada"), {
      minLength: 1,
      maxLength: 3,
    }),
    words: integer(1, 40),
    columns: integer(20, 160),
    how: drawings,
  },
  ({ people, words, columns, how }) =>
    Effect.gen(function* () {
      const [first, ...rest] = people.map((name, i) => ({ id: "p" + i, name }));
      const post = {
        ...notice("only", "words ".repeat(words) + "\nnext\nlast"),
        at,
        _tag: "talk",
        senders: [first!, ...rest],
      } as const;
      const s = yield* show([post], how, { size: { columns, rows: 20 } });
      const [lines] = rowsOf(s.screen.log());
      const width = cellsOf(people.join(" + "));
      const sign = clock.length + 2 + width + Math.max(2, 9 - width);
      const bars = lines!.slice(1).map((line) => cellsOf(line.slice(0, line.indexOf("│"))));
      expect(bars.length).toBeGreaterThanOrEqual(2);
      if (how === "joined" && sign + 3 <= columns / 2) {
        expect(cellsOf(lines![0]!.slice(0, lines![0]!.indexOf("#")))).toBe(sign);
        expect(new Set(bars)).toEqual(new Set([sign]));
      }
      // In a window that the head takes over half of, the bar stands in the third column.
      for (const bar of bars) expect(bar).toBeGreaterThanOrEqual(2);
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
