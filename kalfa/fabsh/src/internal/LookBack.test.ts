import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Schema } from "effect";
import { CliOutput } from "effect/cli";

import { from, integer } from "../Line.test-support.ts";
import { graphemes } from "./Editor.ts";
import { lookBack, type Selection } from "./LookBack.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 150, full: 1000 }) } };
const width = CliOutput.displayWidth;

// The cells left on a real screen after a clear, with its own wrapping and scrolling.
function visible(bytes: string, columns: number, rows: number) {
  const grid: string[][] = [[]];
  let used = 0;
  const line = () => {
    grid.push([]);
    if (grid.length > rows) grid.shift();
    used = 0;
  };
  for (const token of bytes.match(/\p{Cc}\[[\d;]*m|\r\n|\P{Cc}+/gu) ?? []) {
    if (token === "\r\n") line();
    else if (!token.startsWith("\x1b"))
      for (const char of graphemes(token)) {
        const n = width(char);
        if (n > columns) continue;
        if (used + n > columns) line();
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
};
const boolean = Arbitrary.schema(Schema.Boolean);
const shapes = Arbitrary.array(
  Arbitrary.all({
    kind: from("post", "post", "post", "notice", "report"),
    length: integer(1, 45),
    wide: boolean,
    color: boolean,
  }),
  { minLength: 1, maxLength: 6 },
);
const room = { columns: integer(1, 60), rows: integer(1, 14), controls: integer(0, 4) };

// Every character belongs to one row only, so the screen itself says what was shown.
function build() {
  const log: Printed[] = [];
  const posts: Post[] = [];
  let next = 0;
  const add = ({ kind, length, wide, color }: Shape) => {
    const index = log.length;
    const chars = Array.from({ length }, () =>
      String.fromCodePoint((wide ? 0x4e00 : 0x100) + next++),
    );
    const text = chars.join("");
    // A report repeats the id of its post, and is no evidence for it.
    const previous = kind === "report" ? posts.at(-1) : undefined;
    const id = previous?.id ?? "row:" + index;
    const name = color ? "\x1b[38;2;1;2;3mAda\x1b[0m" : "Ada";
    const selection: Selection = {
      id,
      text: kind === "post" ? "#" + text : text,
      ...(kind === "post" ? { source: "#" + text, post: true } : {}),
      ...(kind === "report" ? { post: true } : {}),
    };
    log.push({ display: "10:00  " + name + "  #  " + text, selection });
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
          "failed",
          "arrive",
          "remove",
          "requests",
          "reopen",
        ),
        columns: room.columns,
        rows: room.rows,
      }),
      { maxLength: 14 },
    ),
  },
  ({ shapes, late, columns, rows, controls, steps }) => {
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
      for (const char of visible(frame, size.columns, size.rows)) seen.add(char);
      look.painted(clear + frame);
    };
    look.open(through);
    paint();
    const arrivals = [...late];
    const removed = new Set<string>();
    for (const step of steps) {
      let selectable = true;
      if (step.act === "arrive") {
        const shape = arrivals.shift();
        if (shape) add(shape);
      } else if (step.act === "remove") {
        const row = log[0]!;
        const id = row.selection?.id;
        if (id) removed.add(id);
        for (const row of log)
          if (row.selection?.id === id) {
            row.display = "";
            delete row.selection;
          }
      } else if (step.act === "resize") size = { columns: step.columns, rows: step.rows };
      else if (step.act === "reopen") {
        through = log.length;
        look.open(through);
        seen.clear();
      } else if (step.act === "requests") {
        look.show([{ id: "request", text: "request" }]);
        selectable = false;
      } else if (step.act === "select") look.move({ _tag: "right", shift: true }, size.rows);
      else if (step.act === "page")
        look.move({ _tag: "history" }, Math.max(1, size.rows - controls));
      else if (step.act === "up" || step.act === "down") look.move({ _tag: step.act }, size.rows);
      else if (step.act === "]" || step.act === "[")
        look.move({ _tag: "insert", text: step.act }, size.rows);
      // A frame that never reached the screen, or another view over this one, proves nothing.
      if (step.act === "failed") view();
      else if (step.act === "hidden") {
        look.painted(clear + "private question");
        expect(look.choice()).toBeUndefined();
      } else paint();
      if (!selectable) {
        expect(look.choice()).toBeUndefined();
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
  "U3 the arrows and ] reach every part of every post at any usable size",
  { shapes, ...room },
  ({ shapes, columns, rows, controls }) => {
    const { log, posts, add } = build();
    for (const shape of shapes) add(shape);
    const look = lookBack(log);
    const size = { columns: Math.max(3, columns), rows: Math.max(3, rows) };
    const lead = header(Math.min(controls, size.rows - 1), size.columns);
    const paint = () => {
      const bytes = look.view(
        { text: "", cursor: 0, revision: 0, focus: { _tag: "history", offset: 0 }, ...size },
        lead,
      );
      look.painted(clear + bytes);
      return bytes;
    };
    look.open(log.length);
    paint();
    if (!posts.length) {
      expect(look.choice()).toBeUndefined();
      return;
    }
    for (let i = 0; i < log.length; i++) look.move({ _tag: "up" }, 1);
    for (let i = 0; i < log.length; i++) {
      const own = posts.find((post) => post.index === i);
      const shown = new Set<string>();
      let last = "";
      for (let bytes = paint(); bytes !== last; bytes = paint()) {
        for (const char of visible(bytes, size.columns, size.rows)) shown.add(char);
        look.move({ _tag: "insert", text: "]" }, 1);
        last = bytes;
      }
      if (own) expect(own.chars.filter((char) => !shown.has(char))).toEqual([]);
      look.move({ _tag: "down" }, 1);
    }
    paint();
    expect(look.choice()).toEqual({
      through: posts.at(-1)!.id,
      displayed: posts.map((post) => post.id),
    });
  },
  depth,
);

it.prop(
  "U3 a post that wraps past the view starts at its first words and needs its other parts",
  { length: integer(80, 200), columns: integer(20, 40), rows: integer(3, 6), wide: boolean },
  ({ length, columns, rows, wide }) => {
    const { log, posts, add } = build();
    add({ kind: "post", length, wide, color: false });
    const look = lookBack(log);
    look.open(1);
    const [post] = posts;
    const lead = header(rows - 2, columns);
    const bytes = look.view(
      { text: "", cursor: 0, revision: 0, focus: { _tag: "history", offset: 0 }, columns, rows },
      lead,
    );
    const shown = visible(bytes, columns, rows);
    // The controls stay put, whatever the post needs.
    expect(shown.has("-") || !lead.length).toBe(true);
    expect(shown).toContain(post!.chars[0]);
    expect(shown).not.toContain(post!.chars.at(-1));
    look.painted(clear + bytes);
    expect(look.choice()).toEqual({ through: post!.id, displayed: [] });
  },
  depth,
);

it("U3 scenario: a screen one cell wide cannot show 界, and a wider one can", () => {
  const look = lookBack([
    { display: "Ada # a界", selection: { id: "one", text: "#a界", source: "#a界", post: true } },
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
