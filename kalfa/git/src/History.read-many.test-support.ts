// What `readFiles` and `CommitEdit.readEdit` must answer: the carriers and the models of a call that reads many files. Part of
// the history value; History.test-support.ts re-exports what the laws use.

import { blobId, diffModel } from "./History.diffs.test-support.ts";
import {
  BASE_SECONDS,
  Draw,
  file,
  type FileSpec,
  type History,
  type Node,
  refsFor,
  type Texture,
} from "./History.draw.test-support.ts";
import { readModel, type ReadModel } from "./History.reads.test-support.ts";
import type { PathChange } from "./History.tree-edits.test-support.ts";
import { at, byBytes, utf8 } from "./History.values.test-support.ts";

const historyOf = (texture: Texture, trees: ReadonlyArray<ReadonlyArray<FileSpec>>): History => {
  const draw = new Draw(texture);
  const word = draw.word();
  const author = draw.signature(draw.int(4_000_000_000));
  const committer = draw.signature(0);

  const nodes = trees.map((files, i): Node => ({
    parents: i === 0 ? [] : [i - 1],
    author,
    committer: { ...committer, seconds: BASE_SECONDS + i },
    message: word,
    files,
  }));

  return { nodes, refs: refsFor(draw, nodes.length), shallow: [] };
};

// ---------------------------------------------------------------------------------------------------------
// Many files in one call (ticket 4446)
// ---------------------------------------------------------------------------------------------------------

/** What a path holds, each at every name of `MANY_NAMES`. */
export const MANY_HOLDS = [
  "a file",
  "an executable file",
  "an empty file",
  "a binary file",
  "the bytes of another file",
  "a batch header",
  "a batch header and a line break",
  "a missing line of git's",
  "a file of exactly the limit",
  "nothing",
  "nothing below a file",
  "a file one byte over the limit",
  "a folder",
  "a link",
  "a path below a link",
] as const;

/** What a name is made of, each put before what the path holds. The names of the last two are what `cat-file --batch` prints. */
export const MANY_NAMES = [
  "plain",
  "a space",
  "a tab",
  "a line break",
  "a quote",
  "a leading dash",
  "a colon",
  "non-ASCII from U+E000 to U+FFFF",
  "non-ASCII past U+FFFF",
  "an object's id",
  "an object's id and missing",
] as const;

/** Which paths of a call fail. The two of one kind whose byte order is not their text order come from two non-ASCII names. */
export const MANY_FAILURES = [
  "none",
  "one that is no file",
  "one too large",
  "two that are no file",
  "two too large",
  "two that are no file, whose byte order is not their text order",
  "two too large, whose byte order is not their text order",
  "one that is no file, before one too large",
  "one that is no file, after one too large",
] as const;

/** How many paths that do not fail are in the call beside them. */
export const MANY_COUNTS = ["none beside", "a few beside", "300 in all"] as const;

/** The order the call names its paths in. */
export const MANY_ORDERS = [
  "by bytes",
  "by bytes, reversed",
  "drawn, with some asked twice",
] as const;

/** One call of `readFiles` on the first commit of the carrier. */
export interface ManyCall {
  readonly label: string;
  readonly failures: (typeof MANY_FAILURES)[number];
  readonly paths: ReadonlyArray<string>;
}

export interface ManyCarrier {
  readonly history: History;
  /** The limit on a file's size under which one kind of file is exactly at it and one is a byte over. */
  readonly limit: number;
  readonly calls: ReadonlyArray<ManyCall>;
  /** Each path the calls name, once, by its UTF-8 bytes. */
  readonly paths: ReadonlyArray<string>;
}

type Held = (typeof MANY_HOLDS)[number];

const REFUSED: ReadonlyArray<Held> = ["a folder", "a link", "a path below a link"];

const LARGE: ReadonlyArray<Held> = ["a file one byte over the limit"];

/** What `readFiles` must answer: each file by its path, or the one failure rule 2 of the ticket names. */
export type ManyModel =
  | { readonly kind: "files"; readonly files: ReadonlyMap<string, Uint8Array> }
  | { readonly kind: "not-a-file"; readonly path: string; readonly holds: string }
  | { readonly kind: "too-large"; readonly path: string };

/** Puts any of some paths in the order the list has them, so their bytes are compared once and not for every call. */
const inOrderOf = (
  sorted: ReadonlyArray<string>,
): ((paths: ReadonlyArray<string>) => ReadonlyArray<string>) => {
  const places = new Map(sorted.map((path, i) => [path, i]));

  return (paths) => [...new Set(paths)].sort((a, b) => (places.get(a) ?? 0) - (places.get(b) ?? 0));
};

/**
 * The answer for many paths of a carrier, made from the answer for each path alone: the first path by UTF-8 bytes that is no file, then the first
 * whose file is over the limit, then every file, with a path that holds nothing left out.
 */
export const manyModel = (
  carrier: ManyCarrier,
  paths: ReadonlyArray<string>,
  one: (path: string) => ReadModel | { readonly kind: "too-large"; readonly path: string },
): ManyModel => {
  const reads = inOrderOf(carrier.paths)(paths).map((path) => [path, one(path)] as const);

  for (const kind of ["not-a-file", "too-large"] as const) {
    for (const [, read] of reads) {
      if (read.kind === kind) {
        return read;
      }
    }
  }

  return {
    kind: "files",
    files: new Map(
      reads.flatMap(([path, read]) => (read.kind === "file" ? [[path, read.bytes]] : [])),
    ),
  };
};

/**
 * One commit that holds each kind of thing at each kind of name, across the top and two folders, with 300 small files beside them, and
 * a call for each way to fail, each count and each order. The two non-ASCII names sit in one folder, so their own order is what decides.
 */
export const manyCarrier = (texture: Texture): ManyCarrier => {
  const draw = new Draw(texture);
  const limit = 200 + draw.int(100);
  const shift = draw.int(3);
  const [p, q] = [draw.part(), draw.part()];
  const plain = Uint8Array.from([...draw.blob(), 0x0a]);
  const id = blobId(plain);

  const marks: Readonly<Record<(typeof MANY_NAMES)[number], string>> = {
    plain: "a",
    "a space": "a b ",
    "a tab": "a\tb",
    "a line break": "a\nb",
    "a quote": '"a',
    "a leading dash": "-a",
    "a colon": ":a:",
    "non-ASCII from U+E000 to U+FFFF": "\uFF5A",
    "non-ASCII past U+FFFF": "\u{1F600}",
    "an object's id": id,
    "an object's id and missing": `${id} missing`,
  };

  const files: Array<FileSpec> = [];
  const paths = new Map<string, string>();
  const key = (name: string, held: string): string => `${held} at ${name}`;

  for (const [n, name] of MANY_NAMES.entries()) {
    for (const [h, held] of MANY_HOLDS.entries()) {
      const above = ["", `d${p}/`, `d${p}/e${q}/`][(Math.ceil(n / 2) + h + shift) % 3] ?? "";
      const path = `${above}${marks[name]}${h}${p}`;
      const filled = (size: number): Uint8Array =>
        Uint8Array.from({ length: size }, (_, i) => (i * 7 + n) & 255);
      const own = Uint8Array.from([...at(texture.blobs, n), n, 0x0a]);

      const add = (content: Uint8Array, mode?: FileSpec["mode"]): string => {
        files.push(file(path, content, mode));

        return path;
      };

      const make: Readonly<Record<Held, () => string>> = {
        "a file": () => add(own),
        "an executable file": () => add(own.toReversed(), "100755"),
        "an empty file": () => add(new Uint8Array()),
        "a binary file": () => add(Uint8Array.of(0, 0xff, n, 0x0d, 0x0a, 0)),
        "the bytes of another file": () => add(plain),
        "a batch header": () => add(utf8(`${id} blob ${n}`)),
        "a batch header and a line break": () => add(utf8(`\n${id} blob 1\nx\n${id} blob ${n}\n`)),
        "a missing line of git's": () => add(utf8(`${id} missing\n`)),
        "a file of exactly the limit": () => add(filled(limit)),
        nothing: () => path,
        "nothing below a file": () => `${add(plain)}/z`,
        "a file one byte over the limit": () => add(filled(limit + 1)),
        "a folder": () => {
          files.push(file(`${path}/inner`, own));

          return path;
        },
        "a link": () => add(utf8(`t${n}`), "120000"),
        "a path below a link": () => `${add(utf8(`u${n}`), "120000")}/z`,
      };

      paths.set(key(name, held), make[held]());
    }
  }

  const bulk = Array.from({ length: 300 }, (_, i) =>
    file(`bulk${i % 4}${p}/f${i}`, Uint8Array.from([i % 50, ...at(texture.blobs, i % 50)])),
  );

  const holding = (holds: ReadonlyArray<Held>): ReadonlyArray<string> =>
    MANY_NAMES.flatMap((name) => holds.map((held) => paths.get(key(name, held)) ?? ""));

  const good = holding(
    MANY_HOLDS.filter((held) => !REFUSED.includes(held) && !LARGE.includes(held)),
  );

  const refused = holding(REFUSED);
  const large = holding(LARGE);

  const all = [...good, ...refused, ...large, ...bulk.map((each) => each.path)].sort(byBytes);
  const ordering = inOrderOf(all);
  const places = new Map(all.map((path, i) => [path, i]));
  const isBefore = (a: string, b: string): boolean => (places.get(a) ?? 0) < (places.get(b) ?? 0);

  // Two different paths of a list, then two that UTF-8 bytes and JavaScript's text put in another order.
  const two = (list: ReadonlyArray<string>): ReadonlyArray<string> => {
    const first = draw.int(list.length);

    return [at(list, first), at(list, first + 1 + draw.int(list.length - 1))];
  };

  const crossed = (list: ReadonlyArray<string>): ReadonlyArray<string> => {
    const pairs = list.flatMap((a) =>
      list.flatMap((b) => (a > b && isBefore(a, b) ? [[a, b] as const] : [])),
    );

    return at(pairs, draw.int(pairs.length));
  };

  const ordered = (first: "refused" | "large"): ReadonlyArray<string> => {
    const pairs = refused.flatMap((a) =>
      large.flatMap((b) => (isBefore(a, b) === (first === "refused") ? [[a, b] as const] : [])),
    );

    return at(pairs, draw.int(pairs.length));
  };

  const failing: Readonly<Record<(typeof MANY_FAILURES)[number], () => ReadonlyArray<string>>> = {
    none: () => [],
    "one that is no file": () => [at(refused, draw.int(refused.length))],
    "one too large": () => [at(large, draw.int(large.length))],
    "two that are no file": () => two(refused),
    "two too large": () => two(large),
    "two that are no file, whose byte order is not their text order": () => crossed(refused),
    "two too large, whose byte order is not their text order": () => crossed(large),
    "one that is no file, before one too large": () => ordered("refused"),
    "one that is no file, after one too large": () => ordered("large"),
  };

  const shuffled = (list: ReadonlyArray<string>): ReadonlyArray<string> =>
    list
      .map((path) => [draw.int(1_000_000), path] as const)
      .sort(([a], [b]) => a - b)
      .map(([, path]) => path);

  const calls = MANY_FAILURES.flatMap((failures) =>
    MANY_COUNTS.flatMap((count) =>
      MANY_ORDERS.map((order): ManyCall => {
        const bad = failing[failures]();

        const beside: Readonly<Record<typeof count, () => ReadonlyArray<string>>> = {
          "none beside": () => [],
          "a few beside": () => Array.from({ length: 5 }, () => at(good, draw.int(good.length))),
          "300 in all": () =>
            [...good, ...bulk.map((each) => each.path)].slice(0, 300 - bad.length),
        };

        const named = ordering([...bad, ...beside[count]()]);

        const placed: Readonly<Record<typeof order, () => ReadonlyArray<string>>> = {
          "by bytes": () => named,
          "by bytes, reversed": () => named.toReversed(),
          "drawn, with some asked twice": () => shuffled([...named, ...named.slice(0, 2)]),
        };

        return { label: `${failures}, ${count}, ${order}`, failures, paths: placed[order]() };
      }),
    ),
  );

  return {
    history: historyOf(texture, [[...files, ...bulk], [file(`o${p}`, plain)], []]),
    limit,
    calls: [
      ...calls,
      ...MANY_HOLDS.map((held): ManyCall => ({
        label: `one path, ${held}`,
        failures: REFUSED.includes(held)
          ? "one that is no file"
          : LARGE.includes(held)
            ? "one too large"
            : "none",
        paths: [paths.get(key(at(MANY_NAMES, draw.int(MANY_NAMES.length)), held)) ?? ""],
      })),
    ],
    paths: all,
  };
};

// ---------------------------------------------------------------------------------------------------------
// A commit read as an edit (ticket 4446)
// ---------------------------------------------------------------------------------------------------------

/** What a commit holds at the one path that changes. */
export const STATES = [
  "nothing",
  "an empty file",
  "text",
  "other text",
  "a binary file",
  "text that is not UTF-8",
  "an executable file",
  "an executable file with other text",
  "a link",
  "a link to elsewhere",
  "a folder of one file",
  "a folder of two files",
] as const;

/** What `readEdit` must answer, once `diff` has: the edit, or that it needs a mode. */
export type CommitModel =
  | { readonly kind: "edit"; readonly changes: ReadonlyArray<readonly [string, PathChange]> }
  | { readonly kind: "needs-mode" }
  | { readonly kind: "not-utf8"; readonly path: string };

/** One commit read as an edit on another: the two by index, and what must come back. */
export interface CommitCase {
  readonly label: string;
  readonly before: number;
  readonly commit: number;
  readonly expected: CommitModel;
}

export interface CommitCarrier {
  readonly history: History;
  readonly cases: ReadonlyArray<CommitCase>;
}

const sameContent = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((octet, i) => octet === b[i]);

/** The model of `readEdit`: text that is not UTF-8 is `diff`'s refusal and comes first, then a mode an edit cannot make, then the edit. */
export const commitModel = (
  before: ReadonlyArray<FileSpec>,
  after: ReadonlyArray<FileSpec>,
): CommitModel => {
  const compared = diffModel(before, after);

  if (compared.kind === "not-utf8") {
    return { kind: "not-utf8", path: compared.path };
  }

  const was = new Map(before.map((each) => [each.path, each]));
  const now = new Map(after.map((each) => [each.path, each]));
  const changes: Array<readonly [string, PathChange]> = [];
  let needs = false;

  for (const path of [...new Set([...was.keys(), ...now.keys()])].sort(byBytes)) {
    const [from, to] = [was.get(path), now.get(path)];

    if (
      from === undefined ||
      to === undefined ||
      from.mode !== to.mode ||
      !sameContent(from.content, to.content)
    ) {
      needs ||= from?.mode === "120000" || to?.mode === "120000";
      needs ||= to !== undefined && to.mode !== (from?.mode ?? "100644");
      changes.push([path, to?.content ?? "absent"]);
    }
  }

  return needs ? { kind: "needs-mode" } : { kind: "edit", changes };
};

/**
 * A commit for each state of one path beside files that never change, and commits of several paths each in a drawn state. Each commit of
 * the first kind is read as an edit on every other, so most are read on a commit that is not their parent; the drawn ones on each other.
 */
export const commitCarrier = (texture: Texture): CommitCarrier => {
  const draw = new Draw(texture);
  const [p, q] = [draw.part(), draw.part()];
  const text = `${draw.word().replaceAll("\0", "")}\nsame\n`;

  const held = (path: string, state: (typeof STATES)[number]): ReadonlyArray<FileSpec> => {
    const make: Readonly<Record<typeof state, () => ReadonlyArray<FileSpec>>> = {
      nothing: () => [],
      "an empty file": () => [file(path, new Uint8Array())],
      text: () => [file(path, utf8(text))],
      "other text": () => [file(path, utf8(`${text}more`))],
      "a binary file": () => [file(path, Uint8Array.of(0, 0xff, 0x0a, 1))],
      "text that is not UTF-8": () => [file(path, Uint8Array.of(0x63, 0xe9, 0x0a))],
      "an executable file": () => [file(path, utf8(text), "100755")],
      "an executable file with other text": () => [file(path, utf8(`${text}more`), "100755")],
      "a link": () => [file(path, utf8("there"), "120000")],
      "a link to elsewhere": () => [file(path, utf8("elsewhere"), "120000")],
      "a folder of one file": () => [file(`${path}/one`, utf8(text))],
      "a folder of two files": () => [
        file(`${path}/one`, utf8(text)),
        file(`${path}/two ${q}`, utf8("two\n")),
      ],
    };

    return make[state]();
  };

  const still = [
    file(`a${p}`, utf8("still\n")),
    file(`f${p}/x`, utf8("still\n"), "100755"),
    file(`f${p}/zl`, utf8("a"), "120000"),
  ];

  const one = STATES.map((state) => [...still, ...held(`f${p}/m ${q}`, state)]);

  // Several paths at once: any state, and only the states an edit can carry, so both kinds of answer come up with many paths.
  const several = Array.from({ length: 6 }, (_, k) => [
    ...still,
    ...Array.from({ length: 6 }, (_, i) =>
      held(
        i % 2 === 0 ? `m${i}${p}` : `g${p}/m${i}`,
        at(
          k < 2 ? STATES : [...STATES.slice(0, 5), ...STATES.slice(10)],
          draw.int(1_000) + 5 * k + i,
        ),
      ),
    ).flat(),
  ]);

  const trees = [...one, ...several];

  const pairs = [
    ...STATES.flatMap((from, i) => STATES.map((to, j) => [`${from} made ${to}`, i, j] as const)),
    ...several.flatMap((_, i) =>
      several.map(
        (_, j) => [`several paths, ${i} to ${j}`, one.length + i, one.length + j] as const,
      ),
    ),
  ];

  return {
    history: historyOf(texture, trees),
    cases: pairs.map(([label, before, commit]) => ({
      label,
      before,
      commit,
      expected: commitModel(trees[before] ?? [], trees[commit] ?? []),
    })),
  };
};

/** The model's answer for one path of a tree under a limit on a file's size. */
export const oneModel =
  (files: ReadonlyArray<FileSpec>, limit: number) =>
  (path: string): ReadModel | { readonly kind: "too-large"; readonly path: string } => {
    const read = readModel(files, path);

    return read.kind === "file" && read.bytes.length > limit ? { kind: "too-large", path } : read;
  };
