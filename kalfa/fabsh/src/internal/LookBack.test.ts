import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Schema } from "effect";
import { CliOutput } from "effect/cli";

import { from, integer } from "../Line.test-support.ts";
import { graphemes } from "./Editor.ts";
import { lookBack, type Selection } from "./LookBack.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 150, full: 1000 }) } };
const width = CliOutput.displayWidth;

// The cells left on a real screen after a clear, with its own wrapping and scrolling. With its wrapping
// off, what comes after the last column is written over that column.
function visible(bytes: string, columns: number, rows: number) {
  const grid: string[][] = [[]];
  let used = 0;
  let wraps = true;
  const line = () => {
    grid.push([]);
    if (grid.length > rows) grid.shift();
    used = 0;
  };
  for (const token of bytes.match(/\p{Cc}\[[?\d;]*[mhl]|\r\n|\P{Cc}+/gu) ?? []) {
    if (token === "\r\n") line();
    else if (/\?7[hl]$/u.test(token)) wraps = token.endsWith("h");
    else if (!token.startsWith("\x1b"))
      for (const char of graphemes(token)) {
        const n = width(char);
        if (n > columns) continue;
        if (used + n > columns) {
          if (wraps) line();
          else used -= width(grid.at(-1)!.pop() ?? "");
        }
        grid.at(-1)!.push(char);
        used += n;
      }
  }
  return new Set(grid.flat());
}

const clear = "\x1b[H\x1b[J";
type Printed = Parameters<typeof lookBack>[0][number];
type Post = { id: string; chars: readonly string[]; index: number };
type Shape = {
  kind: "post" | "notice" | "report";
  length: number;
  wide: boolean;
  color: boolean;
  breaks: boolean;
  detail: number;
};
const boolean = Arbitrary.schema(Schema.Boolean);
const shapes = Arbitrary.array(
  Arbitrary.all({
    kind: from("post", "post", "post", "notice", "report"),
    length: integer(1, 45),
    wide: boolean,
    color: boolean,
    breaks: boolean,
    detail: integer(0, 6),
  }),
  { minLength: 1, maxLength: 6 },
);
const room = { columns: integer(1, 60), rows: integer(1, 14), controls: integer(0, 4) };

// Every character belongs to one row only, so the screen itself says what was shown.
function build() {
  const log: Printed[] = [];
  const posts: Post[] = [];
  let next = 0;
  const add = ({ kind, length, wide, color, breaks, detail }: Shape) => {
    const index = log.length;
    const chars = Array.from({ length }, () =>
      String.fromCodePoint((wide ? 0x4e00 : 0x100) + next++),
    );
    // Every fifth character starts a line, and every tenth leaves a blank one before it.
    const text = chars
      .map((char, i) => (breaks && i && i % 5 === 0 ? (i % 10 ? "\n" : "\n\n") : "") + char)
      .join("");
    // A report repeats the id of its post, and is no evidence for it.
    const previous = kind === "report" ? posts.at(-1) : undefined;
    const id = previous?.id ?? "row:" + index;
    const name = color ? "\x1b[38;2;1;2;3mAda\x1b[0m" : "Ada";
    const selection: Selection = {
      id,
      text: kind === "post" ? "#" + text : text,
      // Selecting text lists these too, and they must not push a row out of sight.
      detail: Array.from({ length: detail }, () => "detail"),
      ...(kind === "post" ? { source: "#" + text, post: true } : {}),
      ...(kind === "report" ? { post: true } : {}),
    };
    log.push({ drawn: { head: "10:00  " + name + "  #  ", text }, selection });
    if (kind === "post") posts.push({ id, chars, index });
  };
  return { log, posts, add };
}
const header = (n: number, columns: number) =>
  Array.from({ length: n }, () => "-".repeat(Math.min(columns, 40)));

it.prop(
  "U3 a choice lists only posts whose every part this view left on the screen",
  {
    shapes,
    late: shapes,
    ...room,
    // The first frame can fail, or come only once a post is being selected.
    first: from("paint", "select", "fail"),
    steps: Arbitrary.array(
      Arbitrary.all({
        act: from(
          "up",
          "down",
          "page",
          "]",
          "[",
          "select",
          "resize",
          "hidden",
          "arrive",
          "remove",
          "requests",
          "filter",
          "reopen",
        ),
        frame: from("lands", "lands", "fails"),
        columns: room.columns,
        rows: room.rows,
      }),
      { maxLength: 14 },
    ),
  },
  ({ shapes, late, columns, rows, controls, first, steps }) => {
    const { log, posts, add } = build();
    for (const shape of shapes) add(shape);
    const look = lookBack(log);
    let size = { columns, rows };
    let through = log.length;
    const seen = new Set<string>();
    // The controls can be wider or taller than the screen here.
    const lead = () => header(controls, 60);
    const view = () =>
      look.view(
        { text: "", cursor: 0, revision: 0, focus: { _tag: "history", offset: 0 }, ...size },
        lead(),
      );
    const paint = () => {
      const frame = view();
      const cells = visible(frame, size.columns, size.rows);
      for (const char of cells) seen.add(char);
      look.painted(clear + frame);
      return cells;
    };
    look.open(through);
    expect(look.choice()).toBeUndefined();
    if (first === "select") look.move({ _tag: "right", shift: true }, size.rows);
    if (first !== "fail") paint();
    const arrivals = [...late];
    const removed = new Set<string>();
    for (const step of steps) {
      let covered = false;
      if (step.act === "arrive") {
        const shape = arrivals.shift();
        if (shape) add(shape);
      } else if (step.act === "remove") {
        const row = log[0]!;
        const id = row.selection?.id;
        if (id) removed.add(id);
        for (const row of log)
          if (row.selection?.id === id) {
            delete row.drawn;
            delete row.selection;
          }
      } else if (step.act === "resize") size = { columns: step.columns, rows: step.rows };
      else if (step.act === "reopen") {
        through = log.length;
        look.open(through);
        expect(look.choice()).toBeUndefined();
        seen.clear();
      } else if (step.act === "requests") {
        look.show([{ id: "request", text: "request" }]);
        covered = true;
      } else if (step.act === "filter") {
        look.move({ _tag: "insert", text: "/" }, size.rows);
        covered = true;
      } else if (step.act === "select") look.move({ _tag: "right", shift: true }, size.rows);
      else if (step.act === "page")
        look.move({ _tag: "history" }, Math.max(1, size.rows - controls));
      else if (step.act === "up" || step.act === "down") look.move({ _tag: step.act }, size.rows);
      else if (step.act === "]" || step.act === "[")
        look.move({ _tag: "insert", text: step.act }, size.rows);
      // A frame that never reached the screen, or another view over this one, proves nothing.
      if (step.act === "hidden") {
        look.painted(clear + "private question");
        expect(look.choice()).toBeUndefined();
      } else if (covered) {
        expect(look.choice()).toBeUndefined();
        const cells = paint();
        expect(cells).not.toContain("-");
        if (step.act === "requests")
          expect(posts.flatMap((post) => post.chars.filter((char) => cells.has(char)))).toEqual([]);
        expect(look.choice()).toBeUndefined();
      } else if (step.frame === "lands") paint();
      else view();
      if (covered) {
        look.open(through);
        seen.clear();
        paint();
      }
      const choice = look.choice();
      if (!choice) continue;
      const end = posts.find((post) => post.id === choice.through)!;
      const at = log.findIndex((row) => row.selection && row.selection === look.selected());
      if (at >= 0) expect(end).toBe(posts.findLast((p) => p.index <= at && !removed.has(p.id)));
      expect(end.index).toBeLessThan(through);
      for (const id of choice.displayed) {
        const post = posts.find((post) => post.id === id)!;
        expect(removed).not.toContain(id);
        expect(post.index).toBeLessThanOrEqual(end.index);
        expect(post.chars.filter((char) => !seen.has(char))).toEqual([]);
      }
    }
  },
  depth,
);

it.prop(
  "U3 the arrows, PageUp, ] and [ reach every part of every post at any usable size",
  { shapes, ...room, pageUp: boolean },
  ({ shapes, columns, rows, controls, pageUp }) => {
    const { log, posts, add } = build();
    for (const shape of shapes) add(shape);
    const look = lookBack(log);
    const size = { columns: Math.max(2, columns), rows: Math.max(3, rows) };
    const lead = header(Math.min(controls, size.rows - 1), size.columns);
    const paint = () => {
      const bytes = look.view(
        { text: "", cursor: 0, revision: 0, focus: { _tag: "history", offset: 0 }, ...size },
        lead,
      );
      look.painted(clear + bytes);
      return bytes;
    };
    const press = (text: string) => look.move({ _tag: "insert", text }, 1);
    // Every part of the selected row, and the same parts on the way back.
    const parts = () => {
      const views = [paint()];
      for (let more = true; more;) {
        press("]");
        const next = paint();
        more = next !== views.at(-1);
        if (more) views.push(next);
      }
      for (const view of views.toReversed()) {
        expect(paint()).toBe(view);
        press("[");
      }
      expect(paint()).toBe(views[0]);
      return views.map((view) => visible(view, size.columns, size.rows));
    };
    const shown = new Set<string>();
    look.open(log.length);
    // The oldest row is a page or a row away in the end, whichever key is held.
    for (let i = log.length - 1, turns = 0; i >= 0 && turns < log.length; turns++) {
      expect(look.selected()).toBe(log[i]!.selection);
      const views = parts();
      for (const cells of views) for (const char of cells) shown.add(char);
      // The last part ends with the last words of the row, and is never empty.
      expect(views.at(-1)).toContain(graphemes(log[i]!.drawn!.text).at(-1));
      if (i === 0) break;
      look.move({ _tag: pageUp ? "history" : "up" }, Math.max(1, size.rows - (lead.length || 2)));
      const at = log.findIndex((row) => row.selection === look.selected());
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at).toBeLessThan(i);
      i = at;
    }
    expect(look.selected()).toBe(log[0]!.selection);
    expect(posts.flatMap((post) => post.chars.filter((char) => !shown.has(char)))).toEqual([]);
    for (let i = 0; i < log.length; i++) look.move({ _tag: "down" }, 1);
    paint();
    expect(look.choice()).toEqual(
      posts.length
        ? { through: posts.at(-1)!.id, displayed: posts.map((post) => post.id) }
        : undefined,
    );
  },
  depth,
);

it.prop(
  "U3 a post that goes on past the view starts at its first words and needs its other parts",
  {
    length: integer(80, 200),
    window: integer(20, 40),
    rows: integer(3, 6),
    wide: boolean,
    breaks: boolean,
    one: boolean,
  },
  ({ length, window, rows, wide, breaks, one }) => {
    // In a narrow window a short first line can start under the name, and one line then holds no words.
    const columns = breaks ? Math.max(30, window) : window;
    const { log, posts, add } = build();
    add({ kind: "post", length, wide, color: false, breaks, detail: 0 });
    const look = lookBack(log);
    look.open(1);
    const [post] = posts;
    // One long control takes as many lines as several short ones.
    const lead = one
      ? ["!" + "-".repeat(columns * (rows - 2) - 1)]
      : ["!" + "-".repeat(columns - 1), ...header(rows - 3, columns)];
    const bytes = look.view(
      { text: "", cursor: 0, revision: 0, focus: { _tag: "history", offset: 0 }, columns, rows },
      lead,
    );
    const shown = visible(bytes, columns, rows);
    // The controls stay put, whatever the post needs.
    expect(shown).toContain("!");
    expect(bytes.startsWith(lead.join("\r\n"))).toBe(true);
    expect(shown).toContain(post!.chars[0]);
    expect(shown).not.toContain(post!.chars.at(-1));
    look.painted(clear + bytes);
    expect(look.choice()).toEqual({ through: post!.id, displayed: [] });
  },
  depth,
);

it("U3 scenario: a screen one cell wide cannot show 界, and a wider one can", () => {
  const look = lookBack([
    {
      drawn: { head: "Ada # ", text: "a界" },
      selection: { id: "one", text: "#a界", source: "#a界", post: true },
    },
  ]);
  look.open(1);
  const paint = (columns: number) => {
    const edit = {
      text: "",
      cursor: 0,
      revision: 0,
      focus: { _tag: "history", offset: 0 },
    } as const;
    look.painted(clear + look.view({ ...edit, columns, rows: 4 }, ["-"]));
  };
  for (let part = 0; part < 20; part++) {
    paint(1);
    look.move({ _tag: "insert", text: "]" }, 1);
  }
  expect(look.choice()).toEqual({ through: "one", displayed: [] });
  paint(9);
  expect(look.choice()).toEqual({ through: "one", displayed: ["one"] });
});

it("U3 scenario: details that take the whole view hide the older posts, which do not count", () => {
  const { log, add } = build();
  for (const detail of [0, 0, 5])
    add({ kind: "post", length: 3, wide: false, color: false, breaks: false, detail });
  const look = lookBack(log);
  look.open(3);
  const paint = () =>
    look.painted(
      clear +
        look.view(
          {
            text: "",
            cursor: 0,
            revision: 0,
            focus: { _tag: "history", offset: 0 },
            columns: 40,
            rows: 4,
          },
          ["-"],
        ),
    );
  look.move({ _tag: "right", shift: true }, 3);
  paint();
  expect(look.choice()).toBeUndefined();
  look.move({ _tag: "left" }, 3);
  paint();
  expect(look.choice()).toEqual({ through: "row:2", displayed: ["row:0", "row:1", "row:2"] });
});
