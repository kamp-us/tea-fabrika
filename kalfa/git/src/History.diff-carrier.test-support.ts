// The edits a diff law checks: `EDIT_CLASSES` and the carrier that draws one case of each. Part of the history value;
// History.test-support.ts re-exports what the laws use.

import {
  type EditCarrier,
  type EditCase,
  changeKey,
  joined,
  NO_BYTES,
} from "./History.diffs.test-support.ts";
import {
  type Texture,
  type FileSpec,
  textFile,
  type Node,
  BASE_SECONDS,
  file,
} from "./History.draw.test-support.ts";
import { at } from "./History.values.test-support.ts";

export const EDIT_CLASSES = [
  "(a) a new file",
  "(a) a deleted file",
  "(a) a changed file",
  "(a) a file made a link",
  "(a) a link made a file",
  "(a) a file made a link with the same bytes",
  "(a) a link made a file with the same bytes",
  "(a) a binary file made a link",
  "(a) a link made a binary file",
  "(b) a mode-only change",
  "(c) a NUL in the first 8000 bytes on one side",
  "(c) a NUL at byte 8000, binary",
  "(c) a NUL at byte 8001, text",
  "(d) a last line that loses its newline",
  "(d) a last line that gains its newline",
  "(d) CRLF lines",
  "(d) a change of whitespace only",
  "(e) a text file in latin-1 bytes",
  "(e) a line that starts with a BOM",
  "(f) no change",
  "(f) an empty file added",
  "(g) change blocks at the first line and at the last",
  "(g) lines only inserted and lines only removed",
  "(k) the sort traps in the changed paths",
  "(k) characters past U+024F, from U+E000 to U+FFFF, and __proto__",
  "(l) the same edit on a base that differs in another file",
  "(l) the same edit on a base that differs on the line next to it",
  "(l) the same edit where the edited file is executable on the base",
  "(l) the same edit lower in the file",
  "(m) one line changed from the drawn edit: other text",
  "(m) one line changed from the drawn edit: a trailing space",
  "(m) one line changed from the drawn edit: its line end only",
  "(m) the drawn edit at another path",
  "(m) the drawn edit on another line",
  "(m) the drawn edit reversed",
  "(n) a binary edit with other bytes",
  "(n) the same binary edit on a base that differs in another file",
  "(n) the drawn edit with a mode change added",
] as const;

export const numbered = (tag: string, count: number, end = "\n"): ReadonlyArray<string> =>
  Array.from({ length: count }, (_, i) => `${tag}:${i}${end}`);

export const replaceAt = (
  lines: ReadonlyArray<string>,
  index: number,
  line: string,
): ReadonlyArray<string> => lines.map((each, i) => (i === index ? line : each));

const withoutLastEnd = (lines: ReadonlyArray<string>): ReadonlyArray<string> =>
  lines.map((each, i) => (i === lines.length - 1 ? each.replace(/\n$/, "") : each));

/**
 * A history of one line of commits, and the edits between pairs of them. Every file is lines no other line of its file
 * repeats, and every inserted line is new to its file, so an edit has one smallest diff and git and the memory adapter
 * print the same lines. A case holds its two commits; a reversed case reuses them the other way round.
 */
export const editCarrier = (texture: Texture): EditCarrier => {
  const p = at(texture.parts, 0);
  const q = at(texture.parts, 1);
  const r = at(texture.parts, 2);
  const src = `s${p}/f${q}`;

  const text = (
    path: string,
    lines: ReadonlyArray<string>,
    mode: FileSpec["mode"] = "100644",
  ): FileSpec => textFile(path, lines.join(""), mode);

  const base = numbered(p, 5);
  const drawn = replaceAt(base, 2, `${p}:new2\n`);
  const other = text(`o${q}`, [`${p}-o:${q}\n`]);
  const alike = text(`o${q}`, [`${r}-x:${q}\n`, "y\n"]);

  const seed = at(texture.signatures, 0);
  const nodes: Array<Node> = [];

  const commit = (files: ReadonlyArray<FileSpec>): number => {
    const i = nodes.length;

    nodes.push({
      parents: i === 0 ? [] : [i - 1],
      author: { ...seed, seconds: BASE_SECONDS + i, offset: "+0000" },
      committer: { ...seed, seconds: BASE_SECONDS + i, offset: "+0000" },
      message: `edit ${i}`,
      files,
    });

    return i;
  };

  const cases: Array<EditCase> = [];

  const made = (
    label: string,
    classes: ReadonlyArray<string>,
    before: ReadonlyArray<FileSpec>,
    after: ReadonlyArray<FileSpec>,
  ): EditCase => {
    const edit: EditCase = {
      label,
      classes,
      from: commit(before),
      to: commit(after),
      before,
      after,
      key: changeKey(before, after),
    };

    cases.push(edit);

    return edit;
  };

  const reversed = (label: string, classes: ReadonlyArray<string>, source: EditCase): EditCase => {
    const edit: EditCase = {
      label,
      classes,
      from: source.to,
      to: source.from,
      before: source.after,
      after: source.before,
      key: changeKey(source.after, source.before),
    };

    cases.push(edit);

    return edit;
  };

  // The drawn edit, and the same edit on bases that differ.
  const first = made(
    "the drawn edit",
    ["(a) a changed file"],
    [other, text(src, base)],
    [other, text(src, drawn)],
  );

  const same = [
    first,
    made(
      "the same edit, another file differs",
      ["(l) the same edit on a base that differs in another file"],
      [alike, text(src, base)],
      [alike, text(src, drawn)],
    ),
    made(
      "the same edit, the line next to it differs",
      ["(l) the same edit on a base that differs on the line next to it"],
      [other, text(src, replaceAt(base, 1, `${p}:next1\n`))],
      [other, text(src, replaceAt(replaceAt(base, 1, `${p}:next1\n`), 2, `${p}:new2\n`))],
    ),
    made(
      "the same edit, the file is executable on the base",
      ["(l) the same edit where the edited file is executable on the base"],
      [other, text(src, base, "100755")],
      [other, text(src, drawn, "100755")],
    ),
    made(
      "the same edit, lower in the file",
      ["(l) the same edit lower in the file"],
      [other, text(src, [`${p}:top0\n`, `${p}:top1\n`, ...base])],
      [other, text(src, [`${p}:top0\n`, `${p}:top1\n`, ...drawn])],
    ),
  ];

  // One change away from the drawn edit.
  const variants = [
    made(
      "other text",
      ["(m) one line changed from the drawn edit: other text"],
      [other, text(src, base)],
      [other, text(src, replaceAt(base, 2, `${p}:other2\n`))],
    ),
    made(
      "a trailing space",
      ["(m) one line changed from the drawn edit: a trailing space"],
      [other, text(src, base)],
      [other, text(src, replaceAt(base, 2, `${p}:new2 \n`))],
    ),
    made(
      "its line end only",
      ["(m) one line changed from the drawn edit: its line end only"],
      [other, text(src, base)],
      [other, text(src, replaceAt(base, 2, `${p}:new2\r\n`))],
    ),
    made(
      "the drawn edit at another path",
      ["(m) the drawn edit at another path"],
      [other, text(`s${p}/g${q}`, base)],
      [other, text(`s${p}/g${q}`, drawn)],
    ),
    made(
      "the drawn edit on another line",
      ["(m) the drawn edit on another line"],
      [other, text(src, base)],
      [other, text(src, replaceAt(base, 3, `${p}:new2\n`))],
    ),
    reversed("the drawn edit reversed", ["(m) the drawn edit reversed"], first),
    made(
      "the drawn edit with a mode change added",
      ["(n) the drawn edit with a mode change added"],
      [other, text(src, base)],
      [other, text(src, drawn, "100755")],
    ),
  ];

  // Binary files: named by their two blobs.
  const binary = (path: string, last: number): ReadonlyArray<FileSpec> => [
    file(path, joined("a", [0], String.fromCharCode(last))),
  ];

  const bin = `b${p}`;

  const binaryEdit = made(
    "a binary edit",
    ["(n) a binary edit with other bytes"],
    binary(bin, 0x62),
    binary(bin, 0x63),
  );

  made(
    "a binary edit with other bytes",
    ["(n) a binary edit with other bytes"],
    binary(bin, 0x62),
    binary(bin, 0x64),
  );

  const sameBinary = made(
    "the same binary edit beside another file",
    ["(n) the same binary edit on a base that differs in another file"],
    [other, ...binary(bin, 0x62)],
    [other, ...binary(bin, 0x63)],
  );

  // A file that turns binary on one side: two bases that differ only in an unchanged line, so a decision that reads it as
  // text would give both one id.
  const turns = (first: string): ReadonlyArray<FileSpec> => [file(`x${p}`, joined(first, "x\n"))];
  const turned = (first: string): ReadonlyArray<FileSpec> => [
    file(`x${p}`, joined(first, "x", [0], "\n")),
  ];
  made(
    "text becomes binary",
    ["(c) a NUL in the first 8000 bytes on one side"],
    turns("q\n"),
    turned("q\n"),
  );
  made(
    "text becomes binary, another base",
    ["(c) a NUL in the first 8000 bytes on one side"],
    turns("r\n"),
    turned("r\n"),
  );

  // The other way round, a file that is binary only before, and a binary file whose bytes are not UTF-8.
  made(
    "binary becomes text",
    ["(c) a NUL in the first 8000 bytes on one side"],
    turned("q\n"),
    turns("q\n"),
  );
  made(
    "a binary file whose bytes are not UTF-8",
    ["(c) a NUL in the first 8000 bytes on one side"],
    [file(`m${p}`, joined("a", [0xe9, 0], "b"))],
    [file(`m${p}`, joined("a", [0xe9, 0], "c"))],
  );

  // A NUL at index 8000 is the 8001st byte, which git does not look at; at index 7999 it does. Each pair is one edit (the first
  // letter of the long line) on two bases that differ in the line above it.
  const nul = (above: string, first: string, index: number): Uint8Array =>
    joined(above, first, "x".repeat(index - above.length - 1), [0], "t\n");

  const long =
    (above: string, index: number) =>
    (first: string): ReadonlyArray<FileSpec> => [file(`n${p}`, nul(above, first, index))];

  const text8001 = [
    made(
      "a NUL at byte 8001",
      ["(c) a NUL at byte 8001, text"],
      long("q\n", 8000)("a"),
      long("q\n", 8000)("b"),
    ),
    made(
      "a NUL at byte 8001, another base",
      ["(c) a NUL at byte 8001, text"],
      long("r\n", 8000)("a"),
      long("r\n", 8000)("b"),
    ),
  ];

  made(
    "a NUL at byte 8000",
    ["(c) a NUL at byte 8000, binary"],
    long("q\n", 7999)("a"),
    long("q\n", 7999)("b"),
  );
  made(
    "a NUL at byte 8000, another base",
    ["(c) a NUL at byte 8000, binary"],
    long("r\n", 7999)("a"),
    long("r\n", 7999)("b"),
  );

  // Kinds of file: new, gone, links.
  made("a new file", ["(a) a new file"], [other], [other, text(src, base)]);
  made("a deleted file", ["(a) a deleted file"], [other, text(src, base)], [other]);
  made(
    "a file made a link",
    ["(a) a file made a link"],
    [text(src, base)],
    [text(src, [`t${q}`], "120000")],
  );
  made(
    "a link made a file",
    ["(a) a link made a file"],
    [text(src, [`t${q}`], "120000")],
    [text(src, base)],
  );

  // A binary file made a link and a link made a binary file: git prints one binary section and one text section, and the diff is
  // `Binary` whichever comes first.
  made(
    "a binary file made a link",
    ["(a) a binary file made a link"],
    [file(src, joined("a", [0], "b"))],
    [text(src, [`t${q}`], "120000")],
  );
  made(
    "a link made a binary file",
    ["(a) a link made a binary file"],
    [text(src, [`t${q}`], "120000")],
    [file(src, joined("a", [0], "b"))],
  );

  // A file and a link that hold the same bytes are two blobs of one id, yet git prints every old line removed and every new line
  // added, so two such changes with other bytes are two changes.
  for (const target of [`x${q}`, `y${q}`]) {
    made(
      `a file made a link, both holding ${target}`,
      ["(a) a file made a link with the same bytes"],
      [text(src, [target])],
      [text(src, [target], "120000")],
    );
    made(
      `a link made a file, both holding ${target}`,
      ["(a) a link made a file with the same bytes"],
      [text(src, [target], "120000")],
      [text(src, [target])],
    );
  }

  // Modes.
  made(
    "a mode-only change",
    ["(b) a mode-only change"],
    [text(src, base)],
    [text(src, base, "100755")],
  );

  const modeOnlyBinary = made(
    "a mode-only change of a binary file",
    ["(b) a mode-only change"],
    binary(bin, 0x62),
    [file(bin, joined("a", [0], "b"), "100755")],
  );

  // The same mode change of another binary file at the same path: no byte of either is in the change, so the two are one edit.
  const modeOnlyOther = made(
    "a mode-only change of another binary file at the same path",
    ["(b) a mode-only change"],
    [file(bin, joined("c", [0], "d"))],
    [file(bin, joined("c", [0], "d"), "100755")],
  );

  // Line ends.
  made(
    "the last line loses its newline",
    ["(d) a last line that loses its newline"],
    [text(src, base)],
    [text(src, withoutLastEnd(base))],
  );
  made(
    "the last line gains its newline",
    ["(d) a last line that gains its newline"],
    [text(src, withoutLastEnd(base))],
    [text(src, base)],
  );

  const crlf = numbered(p, 4, "\r\n");
  made(
    "CRLF lines",
    ["(d) CRLF lines"],
    [text(src, crlf)],
    [text(src, replaceAt(crlf, 2, `${p}:new2\r\n`))],
  );
  made(
    "a change of whitespace only",
    ["(d) a change of whitespace only"],
    [text(src, base)],
    [text(src, replaceAt(base, 2, ` ${p}:2\n`))],
  );

  // Bytes that are not UTF-8, and no NUL.
  const latin = (lines: ReadonlyArray<string>): Uint8Array =>
    joined(
      ...lines.flatMap((line): ReadonlyArray<string | ReadonlyArray<number>> => [[0xe9], line]),
    );

  made(
    "latin-1 lines",
    ["(e) a text file in latin-1 bytes"],
    [file(src, latin(base))],
    [file(src, latin(drawn))],
  );

  // A line that starts with a BOM keeps it: the diff holds the line as it is, and a reader that drops a leading BOM reads another line.
  const bom = (lines: ReadonlyArray<string>) =>
    lines.map((line, i) => (i === 0 ? `\uFEFF${line}` : line));
  made(
    "a line that starts with a BOM",
    ["(e) a line that starts with a BOM"],
    [text(src, bom(base))],
    [text(src, bom(replaceAt(base, 0, `${p}:new0\n`)))],
  );

  // Two such files, whose paths sort one way by bytes and the other by UTF-16 units: the diff names the first by bytes.
  const gone = [`\uE000${p}`, `\u{1F600}${p}`];

  made(
    "two latin-1 files, named by bytes",
    [
      "(e) a text file in latin-1 bytes",
      "(k) characters past U+024F, from U+E000 to U+FFFF, and __proto__",
    ],
    gone.map((path) => file(path, latin(base))),
    gone.map((path) => file(path, latin(drawn))),
  );

  // Nothing changed, and an empty file.
  made("no change", ["(f) no change"], [other, text(src, base)], [other, text(src, base)]);
  made(
    "an empty file added",
    ["(f) an empty file added"],
    [other],
    [other, file(`e${p}`, NO_BYTES)],
  );

  // Several blocks.
  made(
    "blocks at the first line and at the last",
    ["(g) change blocks at the first line and at the last"],
    [text(src, base)],
    [text(src, replaceAt(replaceAt(base, 0, `${p}:new0\n`), 4, `${p}:new4\n`))],
  );
  made(
    "blocks at the first line and at the last but one",
    ["(g) change blocks at the first line and at the last"],
    [text(src, base)],
    [text(src, replaceAt(replaceAt(base, 0, `${p}:new0\n`), 3, `${p}:new3\n`))],
  );

  // Blocks with nothing on one side: lines only inserted, only removed, and inserted before the first line.
  made(
    "two lines inserted in the middle",
    ["(g) lines only inserted and lines only removed"],
    [text(src, base)],
    [text(src, [...base.slice(0, 2), `${p}:ins0\n`, `${p}:ins1\n`, ...base.slice(2)])],
  );
  made(
    "two lines removed from the middle",
    ["(g) lines only inserted and lines only removed"],
    [text(src, base)],
    [text(src, [...base.slice(0, 1), ...base.slice(3)])],
  );
  made(
    "two lines inserted above a line changed",
    ["(g) lines only inserted and lines only removed"],
    [text(src, base)],
    [
      text(src, [
        ...base.slice(0, 1),
        `${p}:ins0\n`,
        `${p}:ins1\n`,
        ...replaceAt(base, 3, `${p}:new3\n`).slice(1),
      ]),
    ],
  );
  made(
    "a line inserted before the first",
    ["(g) lines only inserted and lines only removed"],
    [text(src, base)],
    [text(src, [`${p}:top\n`, ...base])],
  );

  // Paths: names that sort in traps, and wide characters.
  const trap = [`f${p}/c`, `f${p}-b`, `f${p}.b`, `f${p}0`];
  const pair = [`${p}:a\n`, `${p}:b\n`];

  made(
    "the sort traps",
    ["(k) the sort traps in the changed paths"],
    trap.map((path) => text(path, pair)),
    trap.map((path) => text(path, replaceAt(pair, 1, `${p}:new\n`))),
  );

  // The same edit at paths one character apart: a hash that folds punctuation or non-ASCII characters together would give two of
  // these one id.
  for (const path of [`k${p}-b`, `k${p}.b`]) {
    made(
      `the drawn edit at ${path}`,
      ["(k) the sort traps in the changed paths"],
      [other, text(path, base)],
      [other, text(path, drawn)],
    );
  }

  for (const mark of ["\u8BBE", "\uFF5A", "\u{1F600}"]) {
    made(
      `the drawn edit at ${mark}${p}`,
      ["(k) characters past U+024F, from U+E000 to U+FFFF, and __proto__"],
      [other, text(`${mark}${p}`, base)],
      [other, text(`${mark}${p}`, drawn)],
    );
  }

  const wide = ["\u8BBE", "\uFF5A", "\u{1F600}", "\u0250", "\uE000"]
    .map((mark) => `${mark}${p}`)
    .concat("__proto__");

  made(
    "wide characters and __proto__",
    ["(k) characters past U+024F, from U+E000 to U+FFFF, and __proto__"],
    wide.map((path) => text(path, pair)),
    wide.map((path) => text(path, replaceAt(pair, 0, `${p}:new\n`))),
  );

  return {
    history: { nodes, refs: [], shallow: [] },
    cases,
    same: [same, [binaryEdit, sameBinary], text8001, [modeOnlyBinary, modeOnlyOther]].map((group) =>
      group.map((each) => cases.indexOf(each)),
    ),
    drawn: cases.indexOf(first),
    variants: variants.map((each) => cases.indexOf(each)),
  };
};

/** The classes of `EDIT_CLASSES` the carrier's cases reach, in the list's order. */
export const reachedEditClasses = (carrier: EditCarrier): ReadonlyArray<string> => {
  const reached = new Set(carrier.cases.flatMap((each) => each.classes));

  return EDIT_CLASSES.filter((label) => reached.has(label));
};
