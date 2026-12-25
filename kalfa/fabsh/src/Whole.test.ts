import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import { graphemes } from "./internal/Editor.ts";
import { from, identifier, integer } from "./Line.test-support.ts";
import { back, key, notice, open, person, room, strip, type } from "./terminal.test-support.ts";
import type { Row } from "./terminal.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 20, full: 300 }) } };
const sizes = Arbitrary.all({ columns: integer(20, 165), rows: integer(3, 45) });
const pieces = from(
  "#",
  "# ",
  "@scout ",
  "\n",
  "\n\n",
  "  }",
  "\t",
  "\r\n",
  "\x1b[31m",
  "\u202e",
  "\u0301",
  "界",
  "👩‍💻",
  "x".repeat(170),
  "stop @t7 --yes",
  " ",
  "│ ",
);
const words = Arbitrary.map(Arbitrary.array(pieces, { minLength: 1, maxLength: 12 }), (parts) =>
  parts.join(""),
);
const copies = (output: readonly string[]) =>
  output
    .join("")
    .split("\x1b]52;c;")
    .slice(1)
    .map((frame) => Schema.decodeUnknownSync(Schema.StringFromBase64)(frame.split("\x07")[0]));
const talk = (text: string, id = "message", name = "Ada") =>
  ({ ...notice(id, text), senders: [{ ...person, id: name, name }], _tag: "talk" }) as const;
const membership = { joined: true, revision: 0 };

const session = Effect.fnUntraced(function* (
  size: { columns: number; rows: number },
  host?: Parameters<typeof open>[4],
) {
  const s = yield* open(() => Effect.die("unexpected line"), { size }, {}, undefined, host);
  const settle = Effect.repeat(Effect.yieldNow, { times: 200 });
  const press = (...keys: Parameters<typeof s.send>) => Effect.andThen(s.send(...keys), settle);
  const show = (...rows: Row[]) => Effect.andThen(s.show(...rows), settle);
  return { ...s, press, show, settle, copied: () => copies(s.output) };
});
const shift = (name: string) => ({ ...key(name), key: { ...key(name).key, shift: true } });

// Plants: keep the sign of the prompt; drop every sign in front; copy the rows as they are drawn; count the sign and
// what joins to it as one.
it.effect.prop(
  "WM1 w and c copy a message exactly as it was sent, in any window, whoever sent it",
  { text: words, size: sizes, later: sizes, name: from("Ada", "a") },
  ({ text, size, later, name }) =>
    Effect.gen(function* () {
      const row = talk(text, "message", name);
      const s = yield* session(size, { readPosts: Effect.succeed([row]) });
      yield* s.show(talk("an older one", "older"), row);
      yield* s.press(back, type("w"));
      expect(s.copied()).toEqual([]);
      yield* s.resize(later);
      yield* s.press(type("c"));
      expect(s.copied()).toEqual([text]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: count the sign and what joins to it as one.
it.effect("WM1 vector: a message that begins with an accent keeps it", () =>
  Effect.gen(function* () {
    const text = "\u0301a program";
    const s = yield* session({ columns: 80, rows: 24 });
    yield* s.show(talk(text));
    yield* s.press(back, type("w"), type("c"));
    expect(s.copied()).toEqual([text]);
  }).pipe(Effect.scoped),
);

// Plant: take the first sign off every row.
it.effect.prop(
  "WM2 a row that is no message is marked from its first sign: a command, a mention's state, a request",
  { text: words, tag: from("line", "mention", "request") },
  ({ text, tag }) =>
    Effect.gen(function* () {
      const row: Row =
        tag === "line"
          ? { ...notice("row", "#" + text), _tag: tag }
          : { ...room, id: "row", at: 0, reader: "a", text: "#" + text, _tag: tag };
      const s = yield* session({ columns: 80, rows: 24 });
      yield* s.show(row);
      yield* s.press(back, type("w"), type("c"));
      expect(s.copied()).toEqual(["#" + text]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: mark nothing in the list; copy the request that was there before.
it.effect.prop(
  "WM3 in the list of requests w marks the request, and one that changed or went is not copied",
  { text: words, change: from("same", "text", "gone") },
  ({ text, change }) =>
    Effect.gen(function* () {
      let now = [
        { id: "first", text: "other" },
        { id: "mine", text },
      ];
      const s = yield* session(
        { columns: 80, rows: 24 },
        { membership, inspect: () => Effect.sync(() => now) },
      );
      yield* s.show(notice("printed"));
      yield* s.press(back, type("m"));
      yield* s.press(key("down"), type("w"));
      if (change === "text") now = [now[0]!, { id: "mine", text: text + "!" }];
      if (change === "gone") now = [now[0]!];
      yield* s.press(type("c"));
      expect(s.copied()).toEqual(change === "same" ? [text] : []);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: copy without a second look; copy what is marked after the row is gone.
it.effect.prop(
  "WM4 a message that was deleted, changed or hidden between w and c is not copied",
  { text: words, how: from("deleted", "hidden", "changed") },
  ({ text, how }) =>
    Effect.gen(function* () {
      const row = talk(text);
      let posts: Row[] = [row];
      const s = yield* session(
        { columns: 80, rows: 24 },
        { readPosts: Effect.sync(() => posts), membership },
      );
      yield* s.show(row);
      yield* s.press(back, type("w"), type("c"));
      expect(s.copied()).toEqual([text]);
      posts = how === "changed" ? [talk(text + "!")] : [];
      if (how === "deleted") yield* s.show({ ...room, id: row.id, _tag: "removed" });
      yield* s.press(type("c"), type("c"));
      yield* s.press(type("w"), type("c"));
      expect(s.copied()).toEqual([text]);
    }).pipe(Effect.scoped),
  depth,
);

const moves = Arbitrary.array(
  from("w", "up", "down", "left", "right", "+left", "+right", "+right", "+right"),
  {
    minLength: 1,
    maxLength: 14,
  },
);
// Plants: end the mark one short; keep the old anchor; let the mark of one row cut the signs of the next.
it.effect.prop(
  "WM5 a part is marked and copied as before, also from a whole message on",
  { text: Arbitrary.map(words, (text) => "a" + text), first: from("w up", "w", "right"), moves },
  ({ text, first, moves }) =>
    Effect.gen(function* () {
      const s = yield* session({ columns: 80, rows: 24 });
      const command = "👩‍💻é " + text;
      yield* s.show({ ...notice("command", command), _tag: "line" }, talk(text));
      yield* s.press(back);
      let up = false;
      let signs = graphemes("#" + text);
      let [anchor, cursor] = [0, 0];
      for (const move of [...first.split(" "), ...moves]) {
        yield* s.press(
          move === "w" ? type("w") : move.startsWith("+") ? shift(move.slice(1)) : key(move),
        );
        if (move === "w") [anchor, cursor] = [up ? 0 : 1, signs.length];
        else if (move === "up" || move === "down") {
          up = move === "up";
          signs = graphemes(up ? command : "#" + text);
          [anchor, cursor] = [0, 0];
        } else {
          cursor += move.endsWith("left") ? -1 : 1;
          cursor = Math.max(0, Math.min(signs.length, cursor));
          if (!move.startsWith("+")) anchor = cursor;
        }
      }
      yield* s.press(type("c"));
      const part = signs.slice(Math.min(anchor, cursor), Math.max(anchor, cursor)).join("");
      expect(s.copied()).toEqual(part ? [part] : []);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: leave the words where a narrow window cuts them.
it.effect.prop(
  "WM6 the way out, w and c can be read in a window of 40 columns, in the room and in the list",
  { columns: integer(40, 165), rows: integer(8, 45), joined: Arbitrary.schema(Schema.Boolean) },
  ({ columns, rows, joined }) =>
    Effect.gen(function* () {
      const s = yield* session(
        { columns, rows },
        {
          membership: { joined, revision: 0 },
          saveHistory: () => Effect.die("unexpected save"),
          inspect: () => Effect.succeed([{ id: "mine", text: "request" }]),
        },
      );
      yield* s.show(talk("hi"));
      yield* s.press(back);
      const look = strip(s.output.at(-1)!);
      expect(look).toContain("Esc Return  w whole  c copy");
      if (columns > 110)
        for (const word of ["m My", "e Export", "/ job", "h Read", "⇧←→ select", "r reuse"])
          expect(look).toContain(word);
      yield* s.press(type("m"));
      const list = strip(s.output.at(-1)!);
      expect(list).toContain("w whole  c copy  r reuse");
      if (columns > 44) expect(list).toContain("⇧←→ select");
    }).pipe(Effect.scoped),
  depth,
);

// Plant: take the w before the filter does.
it.effect.prop(
  "WM7 a w that is typed into a filter or into the prompt marks nothing",
  { name: identifier, where: from("filter", "prompt") },
  ({ name, where }) =>
    Effect.gen(function* () {
      const s = yield* session({ columns: 80, rows: 24 }, { inspect: () => Effect.succeed([]) });
      yield* s.show(talk(name));
      if (where === "filter") yield* s.press(back, type("/"));
      yield* s.press(type("w"), type("c"));
      expect(strip(s.output.at(-1)!)).toContain(where === "filter" ? "/wc" : "> wc");
      expect(s.copied()).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
