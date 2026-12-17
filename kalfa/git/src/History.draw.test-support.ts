// The history value, its texture and the draws that make one, and the trees a commit holds. Part of the history
// value; History.test-support.ts re-exports what the laws use.

import { Arbitrary } from "effect";

import {
  type FlatSignature,
  intBetween,
  wordArb,
  flatSignatureArb,
  partArb,
  bytesArb,
  at,
  OFFSETS,
  utf8,
  PROTOTYPE_NAMES,
  MODE_ACCEPT,
  MESSAGE_CLASSES,
  SIGNATURE_CLASSES,
  messageVariants,
  signatureVariants,
} from "./History.values.test-support.ts";

// ---------------------------------------------------------------------------------------------------------
// The history value
// ---------------------------------------------------------------------------------------------------------

/** A file of a commit's tree, as plain data: where it sits, its kind, its bytes. */
export interface FileSpec {
  readonly path: string;
  readonly mode: "100644" | "100755" | "120000";
  readonly content: Uint8Array;
}

export interface Node {
  readonly parents: ReadonlyArray<number>;
  readonly author: FlatSignature;
  readonly committer: FlatSignature;
  readonly message: string;
  /** No two the same path, and no path a folder of another. `[]` is git's empty tree. */
  readonly files: ReadonlyArray<FileSpec>;
}

export interface History {
  readonly nodes: ReadonlyArray<Node>;
  readonly refs: ReadonlyArray<{ readonly name: string; readonly commit: number }>;
  readonly shallow: ReadonlyArray<number>;
}

/** What one run draws. Every shape reads the same lists, cyclically, from its own cursor. */
export interface Texture {
  readonly nums: ReadonlyArray<number>;
  readonly words: ReadonlyArray<string>;
  readonly signatures: ReadonlyArray<FlatSignature>;
  readonly parts: ReadonlyArray<string>;
  readonly blobs: ReadonlyArray<Uint8Array>;
}

export const textureArb: Arbitrary.Arbitrary<Texture> = Arbitrary.all({
  nums: Arbitrary.array(intBetween(0, 1_000_000_000), { minLength: 96, maxLength: 96 }),
  words: Arbitrary.array(wordArb, { minLength: 12, maxLength: 12 }),
  signatures: Arbitrary.array(flatSignatureArb, { minLength: 8, maxLength: 8 }),
  parts: Arbitrary.array(partArb, { minLength: 8, maxLength: 8 }),
  blobs: Arbitrary.array(bytesArb, { minLength: 8, maxLength: 8 }),
});

export class Draw {
  #cursor = 0;
  readonly texture: Texture;

  constructor(texture: Texture) {
    this.texture = texture;
  }

  int(below: number): number {
    return at(this.texture.nums, this.#cursor++) % below;
  }

  word(): string {
    return at(this.texture.words, this.#cursor++);
  }

  signature(seconds: number): FlatSignature {
    const base = at(this.texture.signatures, this.#cursor++);

    return { ...base, seconds, offset: at(OFFSETS, this.#cursor++) };
  }

  part(): string {
    return at(this.texture.parts, this.#cursor++);
  }

  blob(): Uint8Array {
    return at(this.texture.blobs, this.#cursor++);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Trees: the files a commit holds
// ---------------------------------------------------------------------------------------------------------

/** What a tree law draws: parts for names and bytes for contents. */
export interface TreeDraw {
  readonly parts: ReadonlyArray<string>;
  readonly blobs: ReadonlyArray<Uint8Array>;
}

export const treeArb: Arbitrary.Arbitrary<TreeDraw> = Arbitrary.all({
  parts: Arbitrary.array(partArb, { minLength: 6, maxLength: 6 }),
  blobs: Arbitrary.array(bytesArb, { minLength: 6, maxLength: 6 }),
});

export const file = (
  path: string,
  content: Uint8Array,
  mode: FileSpec["mode"] = "100644",
): FileSpec => ({
  path,
  mode,
  content,
});

export const textFile = (
  path: string,
  content: string,
  mode: FileSpec["mode"] = "100644",
): FileSpec => file(path, utf8(content), mode);

/** The trees a law builds, each one class of file: order and nesting, contents, kinds, names. */
export const TREE_CLASSES = [
  "a folder beside a-b, a.b and a0",
  "a file three folders deep beside a file at the top",
  "an empty file",
  "no trailing newline",
  "a NUL byte",
  "bytes that are not UTF-8",
  "CRLF lines",
  "past 1000 bytes",
  "the same bytes at two paths",
  "the same bytes at two paths, once with two modes",
  "an executable file",
  "a link",
  "names with a space, a line break, a leading dash and a leading quote",
  "names past U+024F, from U+E000 to U+FFFF and outside the Basic Multilingual Plane",
  "names on the object prototype, as files",
  "names on the object prototype, as folders",
  "no files",
] as const;

/** One tree for each class above, every path a good `Path` and no path a folder of another. */
export const treeClasses = (
  draw: TreeDraw,
): ReadonlyArray<{ readonly label: string; readonly files: ReadonlyArray<FileSpec> }> => {
  const p = at(draw.parts, 0);
  const q = at(draw.parts, 1);
  const r = at(draw.parts, 2);
  const [b, c, d] = [at(draw.blobs, 0), at(draw.blobs, 1), at(draw.blobs, 2)];
  const big = Uint8Array.from(
    { length: 1000 + b.length },
    (_, i) => ((b[i % b.length] ?? 0) + i) & 255,
  );

  return [
    {
      label: "a folder beside a-b, a.b and a0",
      files: [file(`f${p}/c`, b), file(`f${p}-b`, c), file(`f${p}.b`, d), file(`f${p}0`, b)],
    },
    {
      label: "a file three folders deep beside a file at the top",
      files: [file(`t${q}`, c), file(`d1${p}/d2${q}/d3${r}/z`, d)],
    },
    { label: "an empty file", files: [file(`e${p}`, new Uint8Array())] },
    { label: "no trailing newline", files: [textFile(`n${p}`, "no newline")] },
    { label: "a NUL byte", files: [file(`z${p}`, Uint8Array.of(0x61, 0x00, 0x62, 0x0a))] },
    {
      label: "bytes that are not UTF-8",
      files: [file(`b${p}`, Uint8Array.of(0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28))],
    },
    { label: "CRLF lines", files: [textFile(`c${p}`, "one\r\ntwo\r\n")] },
    { label: "past 1000 bytes", files: [file(`k${p}`, big)] },
    { label: "the same bytes at two paths", files: [file(`s1${p}`, b), file(`s2${q}/x`, b)] },
    {
      label: "the same bytes at two paths, once with two modes",
      files: [file(`m1${p}`, b), file(`m2${p}`, b, "100755")],
    },
    { label: "an executable file", files: [textFile(`x${p}`, "#!/bin/sh\n", "100755")] },
    { label: "a link", files: [textFile(`l${p}`, `t${q}`, "120000"), file(`t${q}`, c)] },
    {
      label: "names with a space, a line break, a leading dash and a leading quote",
      files: [file(`a b${p}`, b), file(`l\nb${p}`, c), file(`-d${p}`, d), file(`"q${p}`, b)],
    },
    {
      label: "names past U+024F, from U+E000 to U+FFFF and outside the Basic Multilingual Plane",
      files: ["\u8BBE", "\uFF5A", "\u{1F600}", "\u0250", "\uE000"].map((mark, i) =>
        file(`${mark}${p}`, at(draw.blobs, i)),
      ),
    },
    {
      label: "names on the object prototype, as files",
      files: PROTOTYPE_NAMES.map((name, i) => file(name, at(draw.blobs, i))),
    },
    {
      label: "names on the object prototype, as folders",
      files: PROTOTYPE_NAMES.map((name, i) => file(`${name}/${p}`, at(draw.blobs, i))),
    },
    { label: "no files", files: [] },
  ];
};

/** Trees git cannot hold, one class each, every path a good `Path`: a path that is a folder of another. */
export const CONFLICT_CLASSES = [
  "a file beside a file below it, the file first",
  "a file beside a file below it, the file below first",
  "a file beside a file two folders below it",
  "a file in a folder beside a file below it",
  "a link beside a file below it",
] as const;

export const conflictClasses = (
  draw: TreeDraw,
): ReadonlyArray<{ readonly label: string; readonly files: ReadonlyArray<FileSpec> }> => {
  const p = at(draw.parts, 0);
  const q = at(draw.parts, 1);
  const r = at(draw.parts, 2);
  const [b, c] = [at(draw.blobs, 0), at(draw.blobs, 1)];
  const aside = file(`o${p}`, c);

  return [
    {
      label: "a file beside a file below it, the file first",
      files: [aside, file(`a${p}`, b), file(`a${p}/${q}`, c)],
    },
    {
      label: "a file beside a file below it, the file below first",
      files: [file(`a${p}/${q}`, c), file(`a${p}`, b), aside],
    },
    {
      label: "a file beside a file two folders below it",
      files: [file(`g${p}`, b), file(`g${p}/${q}/${r}`, c), aside],
    },
    {
      label: "a file in a folder beside a file below it",
      files: [file(`x${p}/${q}`, b), aside, file(`x${p}/${q}/${r}`, c)],
    },
    {
      label: "a link beside a file below it",
      files: [textFile(`k${p}`, `t${q}`, "120000"), file(`k${p}/${q}`, c), aside],
    },
  ];
};

/** The files of a tree as one text: equal exactly when two commits hold the same paths, modes and bytes. */
export const filesKey = (files: ReadonlyArray<FileSpec>): string =>
  JSON.stringify(
    files
      .map((each) => [each.path, each.mode, Array.from(each.content)] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );

/** Whether two commits hold the same files: the model of "same tree id". */
export const sameFiles = (a: ReadonlyArray<FileSpec>, b: ReadonlyArray<FileSpec>): boolean =>
  filesKey(a) === filesKey(b);

const EDIT_KINDS = [
  "no change",
  "one byte",
  "one path",
  "one folder level",
  "one mode",
  "one path removed",
] as const;

/** The files of a commit made from its first parent's with one change. `tag` is unique to the commit, so no new path clashes. */
const edit = (
  files: ReadonlyArray<FileSpec>,
  kind: (typeof EDIT_KINDS)[number],
  tag: string,
  part: string,
): ReadonlyArray<FileSpec> => {
  const [first, ...rest] = files;
  const added = [...files, textFile(`${tag}-${part}`, part)];

  if (first === undefined) {
    return kind === "no change" || kind === "one path removed" ? files : added;
  }

  switch (kind) {
    case "no change":
      return files;
    case "one byte":
      return [
        {
          ...first,
          content:
            first.content.length === 0
              ? Uint8Array.of(1)
              : Uint8Array.from(first.content, (octet, i) => (i === 0 ? (octet + 1) & 255 : octet)),
        },
        ...rest,
      ];
    case "one path":
      return added;
    case "one folder level":
      return [{ ...first, path: `${tag}d/${first.path}` }, ...rest];
    case "one mode":
      return [{ ...first, mode: first.mode === "100644" ? "100755" : "100644" }, ...rest];
    case "one path removed":
      return rest;
  }
};

const rootFiles = (draw: Draw, i: number): ReadonlyArray<FileSpec> =>
  Array.from({ length: 1 + draw.int(3) }, (_, k) =>
    file(
      k % 2 === 0 ? `r${i}f${k}-${draw.part()}` : `r${i}d${k}/${draw.part()}`,
      draw.blob(),
      at(MODE_ACCEPT, draw.int(3)),
    ),
  );

export const BASE_SECONDS = 1_700_000_000;

type Dates = "forward" | "skew" | "random";

const committerSeconds = (i: number, n: number, dates: Dates, draw: Draw): number => {
  switch (dates) {
    case "forward":
      return BASE_SECONDS + i * 60;
    case "skew":
      return BASE_SECONDS + (n - i) * 60;
    case "random":
      return draw.int(1_000_000_000) * 128 + i;
  }
};

/** The refs of a history of `n` commits: traps for a text prefix and for byte order, then drawn names. */
export const refsFor = (draw: Draw, n: number): ReadonlyArray<{ name: string; commit: number }> => {
  if (n === 0) {
    return [];
  }

  const part = draw.part();

  const names = [
    "refs/heads/main",
    "refs/heads/main-2",
    "refs/heads/z-\u8BBE",
    "refs/heads/z-\uFF5A",
    "refs/heads/z-\u{1F600}",
    `refs/kalfa/candidates/${part}`,
    `refs/heads/${part}`,
    `refs/heads/${part}/sub`,
    `refs/heads/${draw.part()}`,
    `refs/tags/${draw.part()}`,
    `refs/heads/${"l".repeat(200)}`,
  ];

  const kept: Array<string> = [];

  for (const name of names) {
    const clash = kept.some(
      (other) => other === name || other.startsWith(`${name}/`) || name.startsWith(`${other}/`),
    );

    if (!clash) {
      kept.push(name);
    }
  }

  return kept.map((name) => ({ name, commit: draw.int(n) }));
};

export const build = (
  draw: Draw,
  parentLists: ReadonlyArray<ReadonlyArray<number>>,
  dates: Dates,
): History => {
  const n = parentLists.length;
  const turn = draw.int(EDIT_KINDS.length);
  const nodes: Array<Node> = [];

  parentLists.forEach((parents, i) => {
    const author = draw.signature(draw.int(4_000_000_000));
    const committer = draw.signature(committerSeconds(i, n, dates, draw));
    const message = draw.word();
    const first = parents[0] === undefined ? undefined : nodes[parents[0]];

    // A root draws its files; any other commit holds its first parent's files with one change, cycling through the kinds.
    const files =
      first === undefined
        ? rootFiles(draw, i)
        : edit(first.files, at(EDIT_KINDS, turn + i), `n${i}`, draw.part());

    nodes.push({ parents, author, committer, message, files });
  });

  return { nodes, refs: refsFor(draw, n), shallow: [] };
};

export interface Shape {
  readonly label: string;
  readonly history: History;
}

export const SHAPE_CLASSES = [
  "an empty store",
  "one root",
  "a line",
  "a branch and its merge back",
  "a merge whose parents come in the other order",
  "an octopus merge",
  "a criss-cross",
  "two unrelated roots",
  "three unrelated roots",
  "a commit that is the parent of many",
  "committer dates that go backward",
  "a random graph",
  "a random graph with random dates",
] as const;

/** The criss-cross's commits by index: both merges, whose merge bases are the two commits between. */
export const CRISS = { left: 1, right: 2, first: 3, second: 4 } as const;

/** One history for each shape class, all made from one drawn texture. */
export const shapes = (texture: Texture): ReadonlyArray<Shape> => {
  const draw = new Draw(texture);

  const chain = (length: number, start = 0): Array<ReadonlyArray<number>> =>
    Array.from({ length }, (_, i) => (i === 0 ? [] : [start + i - 1]));

  const branchAndMerge = (flip: boolean): Array<ReadonlyArray<number>> => [
    [],
    [0],
    [1],
    [1],
    flip ? [3, 2] : [2, 3],
  ];
  const octopusWidth = 3 + draw.int(3);

  const octopus: Array<ReadonlyArray<number>> = [
    [],
    ...Array.from({ length: octopusWidth }, () => [0]),
    Array.from({ length: octopusWidth }, (_, i) => i + 1),
  ];

  const lineLength = 2 + draw.int(29);

  const separateRoots = (count: number): Array<ReadonlyArray<number>> => {
    const lists: Array<ReadonlyArray<number>> = [];

    for (let r = 0; r < count; r++) {
      const start = lists.length;
      const length = 1 + draw.int(3);

      for (let i = 0; i < length; i++) {
        lists.push(i === 0 ? [] : [start + i - 1]);
      }
    }

    return lists;
  };

  const many: Array<ReadonlyArray<number>> = [[]];
  const kids = 5 + draw.int(4);

  for (let k = 0; k < kids; k++) {
    many.push([0]);

    if (draw.int(2) === 0) {
      many.push([many.length - 1]);
    }
  }

  const randomGraph = (): Array<ReadonlyArray<number>> => {
    const size = 2 + draw.int(29);
    const lists: Array<ReadonlyArray<number>> = [];

    for (let i = 0; i < size; i++) {
      if (i === 0 || draw.int(8) === 0) {
        lists.push([]);
        continue;
      }

      const wanted = 1 + draw.int(3);
      const parents: Array<number> = [];

      for (let p = 0; p < wanted; p++) {
        const parent = draw.int(i);

        if (!parents.includes(parent)) {
          parents.push(parent);
        }
      }

      lists.push(parents);
    }

    return lists;
  };

  return [
    { label: "an empty store", history: build(draw, [], "forward") },
    { label: "one root", history: build(draw, [[]], "forward") },
    { label: "a line", history: build(draw, chain(lineLength), "forward") },
    {
      label: "a branch and its merge back",
      history: build(draw, branchAndMerge(false), "forward"),
    },
    {
      label: "a merge whose parents come in the other order",
      history: build(draw, branchAndMerge(true), "forward"),
    },
    { label: "an octopus merge", history: build(draw, octopus, "forward") },
    { label: "a criss-cross", history: build(draw, [[], [0], [0], [1, 2], [2, 1]], "forward") },
    { label: "two unrelated roots", history: build(draw, separateRoots(2), "forward") },
    { label: "three unrelated roots", history: build(draw, separateRoots(3), "forward") },
    { label: "a commit that is the parent of many", history: build(draw, many, "forward") },
    {
      label: "committer dates that go backward",
      history: build(draw, [...chain(6), [2, 5]], "skew"),
    },
    { label: "a random graph", history: build(draw, randomGraph(), "forward") },
    { label: "a random graph with random dates", history: build(draw, randomGraph(), "random") },
  ];
};

/** The same history with one commit that has parents marked shallow, as a shallow fetch leaves it. */
export const cutShallow = (history: History): History | undefined => {
  const cut = history.nodes.findIndex((node) => node.parents.length > 0);

  return cut === -1 ? undefined : { ...history, shallow: [cut] };
};

/** A line with one commit for every message class and every signature class, so S1 reads each one back. */
export const CARRIER_CLASSES: ReadonlyArray<string> = [
  ...MESSAGE_CLASSES.map((label) => `message: ${label}`),
  ...SIGNATURE_CLASSES.map((label) => `author: ${label}`),
  ...SIGNATURE_CLASSES.filter((label) => !label.startsWith("seconds")).map(
    (label) => `committer: ${label}`,
  ),
];

export const carrier = (
  texture: Texture,
): { readonly history: History; readonly classes: ReadonlyArray<string> } => {
  const draw = new Draw(texture);
  const word = draw.word();
  const author = draw.signature(draw.int(4_000_000_000));
  const committer = draw.signature(0);

  const entries: Array<{
    label: string;
    author: FlatSignature;
    committer: FlatSignature;
    message: string;
  }> = [
    ...messageVariants(word).map(([label, message]) => ({
      label: `message: ${label}`,
      author,
      committer,
      message,
    })),
    ...signatureVariants(author).map(([label, flat]) => ({
      label: `author: ${label}`,
      author: flat,
      committer,
      message: word,
    })),
    ...signatureVariants(committer)
      .filter(([label]) => !label.startsWith("seconds"))
      .map(([label, flat]) => ({
        label: `committer: ${label}`,
        author,
        committer: flat,
        message: word,
      })),
  ];

  const nodes = entries.map((entry, i): Node => ({
    parents: i === 0 ? [] : [i - 1],
    author: entry.author,
    committer: { ...entry.committer, seconds: BASE_SECONDS + i },
    message: entry.message,
    files: [],
  }));

  return {
    history: { nodes, refs: refsFor(draw, nodes.length), shallow: [] },
    classes: entries.map((e) => e.label),
  };
};

/** What the tree carrier adds to `TREE_CLASSES`: commits whose files are those of the first one, changed in one way. */
export const TREE_CHANGE_CLASSES = [
  "the same files on another parent",
  "one byte differs",
  "one path differs",
  "one folder level differs",
  "one mode differs",
] as const;

export const TREE_CARRIER_CLASSES: ReadonlyArray<string> = [
  ...TREE_CLASSES,
  ...TREE_CHANGE_CLASSES,
];

/** A history with a commit for every tree class, then commits that hold the first one's files changed in one way. */
export const treeCarrier = (
  texture: Texture,
): { readonly history: History; readonly classes: ReadonlyArray<string> } => {
  const draw = new Draw(texture);
  const word = draw.word();
  const author = draw.signature(draw.int(4_000_000_000));
  const committer = draw.signature(0);
  const base = treeClasses(texture);
  const first = base[0]?.files ?? [];
  const part = at(texture.parts, 3);

  const entries: ReadonlyArray<{
    label: string;
    parents: ReadonlyArray<number>;
    files: ReadonlyArray<FileSpec>;
  }> = [
    ...base.map(({ label, files }, i) => ({ label, parents: i === 0 ? [] : [i - 1], files })),
    { label: "the same files on another parent", parents: [1], files: first },
    { label: "one byte differs", parents: [0], files: edit(first, "one byte", "c1", part) },
    { label: "one path differs", parents: [0], files: edit(first, "one path", "c2", part) },
    {
      label: "one folder level differs",
      parents: [0],
      files: edit(first, "one folder level", "c3", part),
    },
    { label: "one mode differs", parents: [0], files: edit(first, "one mode", "c4", part) },
  ];

  const nodes = entries.map((entry, i): Node => ({
    parents: entry.parents,
    author,
    committer: { ...committer, seconds: BASE_SECONDS + i },
    message: word,
    files: entry.files,
  }));

  return {
    history: { nodes, refs: refsFor(draw, nodes.length), shallow: [] },
    classes: entries.map((e) => e.label),
  };
};
