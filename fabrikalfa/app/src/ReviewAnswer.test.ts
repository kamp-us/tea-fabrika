import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Schema } from "effect";

import { readVerdict, verdictRules } from "./ReviewAnswer.ts";

const upTo = (most: number, least = 0) =>
  Schema.Int.check(Schema.isBetween({ minimum: least, maximum: most }));
/** From one character to the next that is tried. In a full run that is every one there is. */
const step = Math.ceil(0x110000 / runsFor({ fast: 11_000, full: 0x110000 }));
const approved = { _tag: "approved" };
const APPROVED = "# Verdict: approved";
const CHANGES = "# Verdict: changes";

// ---- V3: what approves

/** The only things that may stand around the line. */
const blanks = [" ", "\t", "\n", "\r\n", "\n\n \t\n"] as const;
const Beside = Schema.Union([
  Schema.Struct({ blank: Schema.tag(true), text: Schema.Literals(blanks) }),
  Schema.Struct({
    blank: Schema.tag(false),
    text: Schema.Union([
      Schema.String.check(Schema.isPattern(/[^ \t\r\n]/u)),
      Schema.Literals([
        "It is fine.",
        "\n\nNice work, all of it holds.",
        "## Note\n\nOne row too many.\n",
        "\n\n**Blocking note:** the count is wrong.",
        "\n" + APPROVED,
        "\n" + CHANGES + "\n",
        CHANGES + "\n## Note\nx\n",
        "```\n",
        "\n```",
        "> ",
        "- ",
        "#",
        ".",
        "\0",
        "\u200b",
        "\u00a0",
        "\ufeff",
        "\u2028",
        "\f",
      ]),
    ]),
  }),
]);
const beside = Schema.Array(Beside).check(Schema.isMaxLength(3));

// Plants: take the first line; trim hidden characters; trim all that JavaScript calls blank; look for the line anywhere.
it.prop(
  "V3 only the bare line approves: with anything but blanks before or after it, it never does",
  { before: beside, after: beside },
  ({ before, after }) => {
    const text = [...before.map((one) => one.text), APPROVED, ...after.map((one) => one.text)];
    const isBare = [...before, ...after].every(({ blank }) => blank);
    const read = readVerdict(text.join(""));
    expect(read._tag === "approved", JSON.stringify(text)).toBe(isBare);
    if (isBare) expect(read).toEqual(approved);
  },
  { arbitrary: { runs: runsFor({ fast: 400, full: 10_000 }) } },
);

// Plants: as above, and take the line in any case; drop a hidden character inside it. In a full run this is every character there is.
it("V3 no character in the line or by it leaves an approval, but a blank around it", () => {
  const places = [0, 10, APPROVED.length];
  // Every place in the line takes one of each kind. Every character takes one place inside and both outside.
  const some = [" ", "\t", "\n", "a", "\0", "\u200b", "\u00ad", "\u00a0", "\ud800", "\u{e0041}"];
  for (const one of some)
    for (let at = 0; at <= APPROVED.length; at++) {
      const isAround = (at === 0 || at === APPROVED.length) && [" ", "\t", "\n"].includes(one);
      const text = APPROVED.slice(0, at) + one + APPROVED.slice(at);
      expect(readVerdict(text)._tag === "approved", JSON.stringify([at, one])).toBe(isAround);
    }
  for (let at = 0; at < APPROVED.length; at++) {
    const [start, one, end] = [APPROVED.slice(0, at), APPROVED[at]!, APPROVED.slice(at + 1)];
    const swapped = one === one.toLowerCase() ? one.toUpperCase() : one.toLowerCase();
    for (const other of ["", one + one, ...(swapped === one ? [] : [swapped])])
      expect(readVerdict(start + other + end)._tag, start + other + end).toBe("unclear");
  }
  const wrong: string[] = [];
  for (let code = 0; code <= 0x10ffff; code += step) {
    const one = String.fromCodePoint(code);
    for (const at of places) {
      const isAround = (at === 0 || at === APPROVED.length) && " \t\r\n".includes(one);
      const { _tag } = readVerdict(APPROVED.slice(0, at) + one + APPROVED.slice(at));
      if ((_tag === "approved") !== isAround) wrong.push(at + " " + code.toString(16));
    }
  }
  expect(wrong).toEqual([]);
});

// ---- V3b: what asks for changes

const Words = Schema.Literals([
  "The check reads one row too many.",
  "Two \u{1F680} lines, ü.\nA verdict: it is not at the start.",
  "    indented\n\n- a list",
  "## Blocking note\n\nThe first line looks like a note of its own.",
  "## Note 2\n## note\n### Note\n > ## Note\n**Note**",
  "Quoted: " + APPROVED + "\n" + APPROVED + "\n" + CHANGES,
  "Then\r## Note\u2028## Note",
  "# Files\n\n## Verdict: approved",
]);
/** What a fence may stand in, first line and the others. */
const Within = Schema.Literals(["", "  ", "- ", "1. ", "> ", "- > "]);
const Code = Schema.TaggedStruct("code", {
  within: Within,
  fence: Schema.Literals(["```", "~~~~", "`````"]),
  holds: Schema.Literals(["const a = 1;", "## Note", APPROVED, CHANGES + "\n\n## Note\n\nNo."]),
});
const Piece = Schema.Union([
  Schema.TaggedStruct("changes", { trailing: Schema.Literals(["", "  ", " \t "]) }),
  Schema.TaggedStruct("note", { trailing: Schema.Literals(["", "  ", " \t "]) }),
  Schema.TaggedStruct("words", { text: Words }),
  Code,
]);
type Piece = typeof Piece.Type;
const written = (piece: Piece): string => {
  if (piece._tag === "changes") return CHANGES + piece.trailing;
  if (piece._tag === "note") return "## Note" + piece.trailing;
  if (piece._tag === "words") return piece.text;
  const { within, fence, holds } = piece;
  const rest = within.replaceAll(/[^\s>]/gu, " ");
  return [within + fence, ...holds.split("\n").map((line) => rest + line), rest + fence].join("\n");
};
const shape = {
  /** Most answers start well, so what comes after the start is reached. */
  start: Schema.Literals(["note", "note", "note", "changes", "any"]),
  pieces: Schema.Array(Piece).check(Schema.isMaxLength(7)),
  crlf: Schema.Boolean,
  lead: upTo(2),
  gap: upTo(2),
  end: Schema.Literals(["", "\n", " \n\n"]),
  /** The answer stops inside a code block, which holds a line like a note. */
  open: Schema.Literals([false, false, true]),
};
type Shape = { readonly [K in keyof typeof shape]: (typeof shape)[K]["Type"] };
/** The answer as text, and what it says. That comes from the pieces alone, never from the text. */
function build({ start, pieces: drawn, crlf, lead, gap, end, open }: Shape) {
  const begin: Record<Shape["start"], Piece[]> = {
    note: [
      { _tag: "changes", trailing: "" },
      { _tag: "note", trailing: "" },
    ],
    changes: [{ _tag: "changes", trailing: "" }],
    any: [],
  };
  const tail = "```ts\n## Note\n\nconst b";
  const pieces = [
    ...[...begin[start], ...drawn].map((piece) => ({ kind: piece._tag, text: written(piece) })),
    ...(open ? [{ kind: "code", text: tail }] : []),
  ];
  const between = "\n".repeat(gap + 1);
  const eol = (text: string) => (crlf ? text.replaceAll("\n", "\r\n") : text);
  const join = (some: typeof pieces) => eol(some.map(({ text }) => text).join(between));
  const text = eol("\n".repeat(lead)) + join(pieces) + eol(end);
  const [first, second, ...rest] = pieces;
  if (first?.kind !== "changes" || second?.kind !== "note") return { text };
  const notes: (typeof pieces)[] = [[]];
  for (const piece of rest)
    if (piece.kind === "note") notes.push([]);
    else notes.at(-1)!.push(piece);
  if (notes.some((note) => !note.length)) return { text };
  return { text, notes: notes.map((note) => join(note).trimEnd()) };
}

// Plants: drop the words before the first note; split at a note in a code block; stop at a second verdict; find no block on a list line; take an
// empty note; call an open block unclear; leave out the last note.
it.prop(
  "V3b no word of an answer that asks for changes is lost: it is in the notes, or the answer is unclear",
  shape,
  (drawn) => {
    const { text, notes } = build(drawn);
    const read = readVerdict(text);
    if (notes) expect(read, JSON.stringify(text)).toEqual({ _tag: "changes", notes });
    else expect(read._tag, JSON.stringify(text)).toBe("unclear");
  },
  { arbitrary: { runs: runsFor({ fast: 500, full: 10_000 }) } },
);

const Good = Schema.Array(
  Schema.Literals(["One.", "Two\n\n\nparts.", "    code first", "- ```\n  ## Note\n  ```"]),
).check(Schema.isMinLength(1), Schema.isMaxLength(4));
// Plants: take the first verdict wherever it stands; take the verdict in any case; count a hidden character as a word of a note.
it.prop(
  "V3b one fault at the start, or one empty note anywhere, makes a clear answer unclear",
  { notes: Good, at: upTo(3), crlf: Schema.Boolean },
  ({ notes, at, crlf }) => {
    const eol = (text: string) => (crlf ? text.replaceAll("\n", "\r\n") : text);
    const read = (...parts: readonly string[]) => readVerdict(eol(parts.join("\n\n")));
    const each = notes.map((note) => "## Note\n\n" + note);
    expect(read(CHANGES, ...each)).toEqual({ _tag: "changes", notes: notes.map(eol) });
    const words = ["I read it.", "---", "\0", "\u200b", APPROVED, CHANGES, "```", "~~~\nx\n~~~"];
    for (const fault of [...words, "## Notes", "## note", "**Note**", "  ## Note\nx"]) {
      const shown = JSON.stringify(fault);
      expect(read(fault, CHANGES, ...each)._tag, shown).toBe("unclear");
      expect(read(CHANGES, fault, ...each)._tag, shown).toBe("unclear");
    }
    for (const verdict of ["# Verdict: Changes", "## Verdict: changes", "#Verdict: changes"])
      for (const more of ["", " needed", "\u200b", "."])
        expect(read(verdict + more, ...each)._tag, verdict + more).toBe("unclear");
    const place = at % (each.length + 1);
    for (const empty of ["", "\n \t", "\u200b", "\u00ad\n\u2060"]) {
      const with_ = [...each.slice(0, place), "## Note\n" + empty, ...each.slice(place)];
      expect(read(CHANGES, ...with_)._tag, JSON.stringify([place, empty])).toBe("unclear");
    }
    expect(read(CHANGES)._tag).toBe("unclear");
    expect(read(...each)._tag).toBe("unclear");
    expect(read("```\n" + CHANGES, ...each, "```")._tag).toBe("unclear");
  },
  { arbitrary: { runs: runsFor({ fast: 30, full: 400 }) } },
);

const bytes = (text: string) => Buffer.byteLength(text);
// Plants: count characters; count one note; leave the markers out; allow one byte more; cut in place of refusing.
it.prop(
  "V3 the notes have at most 40,000 bytes with their markers, and more is unclear, never cut",
  {
    letter: Schema.Literals(["a", "ü", "字", "\u{1F680}"]),
    count: upTo(4, 1),
    over: upTo(2, -2),
    code: Schema.Boolean,
    lead: upTo(3_000),
    tail: upTo(3_000),
  },
  ({ letter, count, over, code, lead, tail }) => {
    const note = code ? "```\n## Note\n```\nx" : "x";
    const head = Array.from({ length: count }, () => "## Note\n\n" + note).join("\n\n");
    const room = 40_000 + over - bytes(head);
    const wide = letter.repeat(Math.floor(room / bytes(letter)));
    const text = head + wide + "x".repeat(room - bytes(wide));
    expect(bytes(text)).toBe(40_000 + over);
    const read = readVerdict(
      CHANGES + "\n" + " ".repeat(lead) + "\n" + text + "\n" + " ".repeat(tail) + "\n",
    );
    const last = text.slice(text.lastIndexOf("\n\n" + note) + 2);
    const notes = [...Array.from({ length: count - 1 }, () => note), last];
    expect(read).toEqual(
      over > 0 ? { _tag: "unclear", began: CHANGES } : { _tag: "changes", notes },
    );
  },
  { arbitrary: { runs: runsFor({ fast: 40, full: 400 }) } },
);

// ---- V3c: what a person sees of an unclear answer

/** One character of the line, and how a person sees it. A hidden one is written as its number. */
const Letter = Schema.Union([
  Schema.Literals(["a", "x", "y", " ", "#", "ü", "字", "\\", "<", "@", "\u{1F680}"]),
  Schema.Literals([
    ..."\u0000\u0007\t\r\u001b\u007f\u0085\u009b\f",
    ..."\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069",
    ..."\u00ad\u00a0\u200b\u200c\u200d\u2060\u3000\u3164\ufe0f\ufeff\u2028\u2029",
    "\u{e0041}",
    "\u{f0000}",
    "\ud800",
  ]).pipe(Schema.brand("hidden")),
]);
const plain: readonly string[] = Letter.members[0].literals;
const seen = (letter: string) =>
  plain.includes(letter) ? letter : "\\u{" + letter.codePointAt(0)!.toString(16) + "}";

// Plants: give the first line even when it is blank; give the whole answer; cut at 200 units; cut a number in two; allow 201; count a
// hidden character as one; leave out direction characters; trim every blank there is; leave the line end on.
it.prop(
  "V3c an unclear answer shows its first line that is not blank: at most 200 characters, none cut in half, none hidden",
  {
    before: Schema.Array(Schema.Literals(["", " ", "\t", " \t "])).check(Schema.isMaxLength(4)),
    letters: Schema.Array(Letter).check(Schema.isMaxLength(12)),
    size: Schema.Union([upTo(12), upTo(203, 197), upTo(400)]),
    trailing: Schema.Literals(["", "  ", "\t"]),
    after: Schema.Literals(["", "\n", "\nMore.\n", "\n\n" + APPROVED]),
    crlf: Schema.Boolean,
  },
  ({ before, letters, size, trailing, after, crlf }) => {
    // It starts and ends with a letter that is no blank, and is filled with ordinary ones.
    const line = ["x", ...Array.from({ length: size }, () => "ü"), ...letters, "y"];
    const all = [...before, line.join("") + trailing].join("\n") + after;
    const read = readVerdict(crlf ? all.replaceAll("\n", "\r\n") : all);
    let began = "";
    for (const letter of line) {
      if (began.length + seen(letter).length > 200) break;
      began += seen(letter);
    }
    expect(read).toEqual({ _tag: "unclear", began });
  },
  { arbitrary: { runs: runsFor({ fast: 300, full: 5_000 }) } },
);

it("V3c no character shows in a way that hides, turns or breaks the line", () => {
  const wrong: string[] = [];
  const isPlain = /^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]*$/u;
  for (let code = 0; code <= 0x10ffff; code += step) {
    const one = String.fromCodePoint(code);
    const read = readVerdict("x" + one + "y");
    const began = one === "\n" ? "x" : undefined;
    if (read._tag !== "unclear" || !isPlain.test(read.began) || (began && read.began !== began))
      wrong.push(code.toString(16));
    else if (one !== "\n" && !(read.began.startsWith("x") && read.began.endsWith("y")))
      wrong.push(code.toString(16));
  }
  expect(wrong).toEqual([]);
});

it("vector: the shortest answers, and no answer", () => {
  expect(readVerdict(APPROVED)).toEqual(approved);
  expect(readVerdict("\r\n\r\n# Verdict: approved \r\n")).toEqual(approved);
  expect(readVerdict(CHANGES + "\n## Note\nx")).toEqual({ _tag: "changes", notes: ["x"] });
  for (const text of ["", "\n", " \t\r\n \n"])
    expect(readVerdict(text), JSON.stringify(text)).toEqual({ _tag: "unclear", began: "" });
  // It looks like an approval. What makes it none has to show.
  expect(readVerdict(APPROVED + "\u00a0")).toEqual({
    _tag: "unclear",
    began: APPROVED + "\\u{a0}",
  });
});

// Plants: print another marker in an example; print a fixed limit; leave out that an approval stands alone.
it("V3 the rules a reviewer is given hold both answers as they are read, and name the limit", () => {
  const examples = [...verdictRules.matchAll(/^~~~markdown\n([\s\S]*?)^~~~$/gmu)];
  expect(examples.map(([, text]) => readVerdict(text!))).toEqual([
    approved,
    { _tag: "changes", notes: [expect.any(String), expect.any(String)] },
  ]);
  expect(verdictRules).toMatch(/\b40,000 bytes\b/u);
  expect(verdictRules).toMatch(/approval is that one line and nothing else/u);
  // A reviewer that gives the rules back has given no verdict.
  expect(readVerdict(verdictRules)._tag).toBe("unclear");
});
