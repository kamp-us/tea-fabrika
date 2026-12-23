import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Schema } from "effect";

import { readVerdict, verdictRules } from "./ReviewAnswer.ts";

const unclear = { _tag: "unclear" };
const upTo = (most: number, least = 0) =>
  Schema.Int.check(Schema.isBetween({ minimum: least, maximum: most }));

// ---- V3: reading

/** How a marker is written. Only the first two are the marker itself. Each other one could be taken for it, so it is never passed over. */
const exact = ["own line", "trailing blanks"] as const;
const near = [
  "indented",
  "capitals",
  "small letters",
  "quoted",
  "in a list",
  "bold",
  "deeper",
  "no blank",
  "more words",
  "hidden character",
  "after a lone carriage return",
  "after a line separator",
  "after a form feed",
] as const;
type Style = (typeof exact | typeof near)[number];
const write = (marker: string, style: Style) =>
  ({
    "own line": marker,
    "trailing blanks": marker + " \t ",
    indented: "  " + marker,
    capitals: marker.toUpperCase(),
    "small letters": marker.toLowerCase(),
    quoted: "> " + marker,
    "in a list": "1. " + marker,
    bold: marker.replace(/# (.*)$/u, "# **$1**"),
    deeper: "#" + marker,
    "no blank": marker.replace("# ", "#"),
    "more words": marker + " 2",
    "hidden character": marker.replace("e", "\u200Be"),
    "after a lone carriage return": "Then\r" + marker,
    "after a line separator": "Then\u2028" + marker,
    "after a form feed": "Then\f" + marker,
  })[style];
const isExact = (style: Style) => (exact as readonly Style[]).includes(style);

const Marker = Schema.Struct({
  of: Schema.Literals(["approved", "changes", "note"]),
  // The marker itself comes as often as all the others.
  style: Schema.Union([Schema.Literals(exact), Schema.Literals(near)]),
});
const textOf = ({ of, style }: typeof Marker.Type) =>
  write(of === "note" ? "## Note" : "# Verdict: " + of, style);

const Piece = Schema.Union([
  Marker.pipe(Schema.fieldsAssign({ _tag: Schema.tag("marker") })),
  Schema.TaggedStruct("words", {
    text: Schema.Literals([
      "The check reads one row too many.",
      "Two \u{1F680} lines, ü.\nA verdict: it is not at the start. Note that.",
      "Verdicts and notes are hard.\n\n## Noteworthy\n\nNote: a small thing.",
      "    indented\n\n- a list",
    ]),
  }),
  Schema.TaggedStruct("code", {
    fence: Schema.Literals(["```", "~~~~", "`````"]),
    pad: Schema.Literals(["", "   ", "      "]),
    /** A marker that is only quoted, if any. */
    quotes: Schema.NullOr(Marker),
  }),
]);
type Piece = typeof Piece.Type;
const linesOf = (piece: Piece): string => {
  if (piece._tag === "marker") return textOf(piece);
  if (piece._tag === "words") return piece.text;
  const { fence, pad, quotes } = piece;
  return (
    pad + fence + "md\n" + (quotes ? textOf(quotes) + "\n" : "") + "const a = 1;\n" + pad + fence
  );
};

const shape = {
  /** Three of four answers start with a verdict, so the guards behind that one are reached. */
  start: Schema.Literals(["approved", "changes", "changes", "any"]),
  trailing: Schema.Boolean,
  pieces: Schema.Array(Piece).check(Schema.isMaxLength(6)),
  crlf: Schema.Boolean,
  /** Blank lines before the first piece, and between two of them. */
  lead: upTo(2),
  gap: upTo(2),
  end: Schema.Literals(["", "\n", " \n\n"]),
  /** The answer stops inside a code block. */
  cut: Schema.Literals([false, false, false, true]),
};
type Shape = { readonly [K in keyof typeof shape]: (typeof shape)[K]["Type"] };

/** The answer as text, and what it says. That comes from the pieces alone, never from the text. */
function build({ start, trailing, pieces: drawn, crlf, lead, gap, end, cut }: Shape) {
  const style = trailing ? "trailing blanks" : "own line";
  const pieces: Piece[] =
    start === "any" ? [...drawn] : [{ _tag: "marker", of: start, style }, ...drawn];
  const between = "\n".repeat(gap + 1);
  const eol = (text: string) => (crlf ? text.replaceAll("\n", "\r\n") : text);
  const text = eol(
    "\n".repeat(lead) + pieces.map(linesOf).join(between) + (cut ? "\n```\nconst b" : "") + end,
  );
  const says = (): unknown => {
    const [first, ...rest] = pieces;
    if (cut || first?._tag !== "marker" || first.of === "note" || !isExact(first.style))
      return unclear;
    const markers = rest.flatMap((piece) => (piece._tag === "marker" ? [piece] : []));
    const quoted = rest.flatMap((piece) =>
      piece._tag === "code" && piece.quotes ? [piece.quotes] : [],
    );
    if ([...markers, ...quoted].some(({ of }) => of !== "note")) return unclear;
    if (first.of === "approved")
      return markers.length + quoted.length ? unclear : { _tag: "approved" };
    if (!markers.length || !markers.every(({ style }) => isExact(style))) return unclear;
    const notes: Piece[][] = [];
    for (const piece of rest)
      if (piece._tag === "marker") notes.push([]);
      else notes.at(-1)?.push(piece);
    if (notes.some((note) => !note.length)) return unclear;
    return {
      _tag: "changes",
      notes: notes.map((note) => eol(note.map(linesOf).join(between))),
    };
  };
  return { text, says: says() };
}

// Plants: take the first marker and stop; drop words before the verdict; keep only exact markers in the count; read a quoted note as a note;
// leave quoted markers out of the count; take an approval with a note; take an empty note; take an answer that ends inside a code block;
// split lines at `\n` alone; keep hidden characters.
it.prop(
  "V3 only one clear verdict is a verdict, whatever stands where",
  shape,
  (drawn) => {
    const { text, says } = build(drawn);
    expect(readVerdict(text), JSON.stringify(text)).toEqual(says);
  },
  { arbitrary: { runs: runsFor({ fast: 400, full: 6_000 }) } },
);

const Good = {
  approved: Schema.Boolean,
  crlf: Schema.Boolean,
  notes: Schema.Array(
    Schema.Struct({
      text: Schema.Literals(["One.", "Two\n\n\nparts.", "    code first", "```\n## Note\n```"]),
      trailing: Schema.Boolean,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  /** Where the fault goes: before the verdict, then after each piece. */
  place: upTo(9),
};
// Plants: as above. This law starts from an answer that reads, so each fault is the only one.
it.prop(
  "V3 one fault makes a clear answer unclear, wherever it stands",
  Good,
  ({ approved, crlf, notes, place }) => {
    const verdict = "# Verdict: " + (approved ? "approved" : "changes");
    const pieces = [
      verdict,
      "I read all of it.",
      ...(approved
        ? ["It is fine."]
        : notes.flatMap(({ text, trailing }) => ["## Note" + (trailing ? "  " : ""), text])),
    ];
    const whole = (...parts: readonly string[]) => {
      const text = parts.join("\n\n");
      return readVerdict(crlf ? text.replaceAll("\n", "\r\n") : text);
    };
    expect(whole(...pieces)).toEqual(
      approved
        ? { _tag: "approved" }
        : {
            _tag: "changes",
            notes: notes.map(({ text }) => (crlf ? text.replaceAll("\n", "\r\n") : text)),
          },
    );
    const at = place % (pieces.length + 1);
    const withFault = (fault: string) => whole(...pieces.slice(0, at), fault, ...pieces.slice(at));
    const styles = [...exact, ...near];
    const verdicts = ["# Verdict: approved", "# Verdict: changes"].flatMap((marker) =>
      styles.map((style) => write(marker, style)),
    );
    const faults = [
      ...verdicts,
      ...verdicts.map((marker) => "```\n" + marker + "\n```"),
      "Verdict: changes",
      "**Verdict**: changes",
      "Verdict\n=======",
      "# Verdict",
      "## Verdict: reject",
      "Verdict - approved",
      ...near.map((style) => write("## Note", style)),
      "## Note 1",
      "## Note: the row",
      "# Notes",
      // A marker with nothing under it: another one follows, or a verdict line.
      "## Note\n\n \t\n\n## Note\n\nLast.",
      "## Note\n\n\u200B\n\n## Note\n\nLast.",
      ...(approved ? ["## Note\n\nFix it.", "~~~\n## Note\n\nFix it.\n~~~"] : []),
    ];
    for (const fault of faults)
      expect(withFault(fault), JSON.stringify([at, fault])).toEqual(unclear);
    for (const before of ["Here is my review.", "```", "---", "\u200B", "\0"])
      expect(whole(before, ...pieces), JSON.stringify(before)).toEqual(unclear);
    for (const cut of ["```", "~~~\nconst a", "````md\n```", "- a\n\n      ```ts"])
      expect(whole(...pieces, cut), JSON.stringify(cut)).toEqual(unclear);
    expect(whole(...pieces.slice(1))).toEqual(unclear);
    expect(whole("```\n" + pieces.join("\n\n") + "\n```")).toEqual(unclear);
    if (approved) return;
    expect(whole(...pieces, "## Note")).toEqual(unclear);
    expect(whole(...pieces.slice(0, 2))).toEqual(unclear);
  },
  { arbitrary: { runs: runsFor({ fast: 30, full: 400 }) } },
);

const bytes = (text: string) => Buffer.byteLength(text);
// Plants: count characters; count one note; leave the markers out; count the words before the notes; allow one byte more; cut in place of refusing.
it.prop(
  "V3 the notes have at most 40,000 bytes with their markers, and more is unclear, never cut",
  {
    letter: Schema.Literals(["a", "ü", "字", "\u{1F680}"]),
    count: upTo(4, 1),
    over: upTo(2, -2),
    code: Schema.Boolean,
    before: upTo(60_000),
    tail: upTo(3_000),
  },
  ({ letter, count, over, code, before, tail }) => {
    const note = code ? "```\n## Note\n```\nx" : "x";
    const head = Array.from({ length: count }, () => "## Note\n\n" + note).join("\n\n");
    const room = 40_000 + over - bytes(head);
    const wide = letter.repeat(Math.floor(room / bytes(letter)));
    const text = head + wide + "x".repeat(room - bytes(wide));
    expect(bytes(text)).toBe(40_000 + over);
    const answer =
      "# Verdict: changes\n" + "b".repeat(before) + "\n" + text + "\n" + " ".repeat(tail) + "\n";
    const read = readVerdict(answer);
    const last = text.slice(text.lastIndexOf("\n\n" + note) + 2);
    const notes = [...Array.from({ length: count - 1 }, () => note), last];
    expect(read).toEqual(over > 0 ? unclear : { _tag: "changes", notes });
  },
  { arbitrary: { runs: runsFor({ fast: 40, full: 400 }) } },
);

it("V3 vector: an approval of any length, the shortest answers, and no answer", () => {
  const approved = { _tag: "approved" };
  expect(readVerdict("# Verdict: approved")).toEqual(approved);
  expect(readVerdict("\r\n\r\n# Verdict: approved \r\n")).toEqual(approved);
  expect(readVerdict("# Verdict: approved\n" + "Fine. ".repeat(20_000))).toEqual(approved);
  expect(readVerdict("# Verdict: changes\n## Note\nx")).toEqual({ _tag: "changes", notes: ["x"] });
  for (const text of [
    "",
    "\n",
    "approved",
    "# Verdict:",
    "# Verdict: approved, almost",
    "# Verdict",
  ])
    expect(readVerdict(text), text).toEqual(unclear);
});

// Plants: print another marker in an example; print a fixed limit; leave out the rule for an empty note.
it("V3 the rules a reviewer is given hold two answers that can be read, and name the limit", () => {
  const examples = [...verdictRules.matchAll(/^~~~markdown\n([\s\S]*?)^~~~$/gmu)];
  expect(examples.map(([, text]) => readVerdict(text!))).toEqual([
    { _tag: "approved" },
    { _tag: "changes", notes: [expect.any(String), expect.any(String)] },
  ]);
  expect(verdictRules).toMatch(/\b40,000 bytes\b/u);
  // A reviewer that gives the rules back has given no verdict.
  expect(readVerdict(verdictRules)).toEqual(unclear);
});
