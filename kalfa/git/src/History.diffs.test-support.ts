// What `diff` must answer: the files of two commits and the change between them as the model names it. Part of the
// history value; History.test-support.ts re-exports what the laws use.

import { createHash } from "node:crypto";

import { Predicate, Result, Schema } from "effect";

import type { FileSpec, History } from "./History.draw.test-support.ts";
import { utf8, byBytes } from "./History.values.test-support.ts";

// ---------------------------------------------------------------------------------------------------------
// Edits: the files of two commits, and the change between them as the model names it (ticket 1933)
// ---------------------------------------------------------------------------------------------------------

export const NO_BYTES = new Uint8Array();

/** One character for each byte, so a text of bytes compares and prints exactly. */
const latin1 = (octets: Uint8Array): string =>
  Array.from(octets, (octet) => String.fromCharCode(octet)).join("");

export const joined = (...parts: ReadonlyArray<string | ReadonlyArray<number>>): Uint8Array =>
  Uint8Array.from(
    parts.flatMap((part) => (Predicate.isString(part) ? [...utf8(part)] : [...part])),
  );

/** git's own rule for a file it does not split into lines: a NUL byte among the first 8000. */
const hasNul = (octets: Uint8Array): boolean => octets.subarray(0, 8000).includes(0);

/** The lines of a file, each with its own end. A last line with no newline has none. */
const splitLines = (octets: Uint8Array): ReadonlyArray<string> => {
  const text = latin1(octets);
  const found: Array<string> = [];
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") {
      found.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }

  return start < text.length ? [...found, text.slice(start)] : found;
};

/** One line of a diff as the model names it: removed from the old file or added to the new one, where it sits, and its own bytes as text. */
export interface LineEdit {
  readonly kind: "Removed" | "Added";
  readonly at: number;
  readonly text: string;
}

/**
 * The lines removed and added from one smallest diff, each block with its removed lines first, each with where it sits counting
 * from 1: in the old file for a removed line, in the new file for an added one. A file the generator draws has one smallest diff,
 * so any smallest diff is the one git prints.
 */
const lineEdits = (
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
): ReadonlyArray<LineEdit> => {
  const n = before.length;
  const m = after.length;
  // `longest.get(i, j)` is the length of the longest common run of `before` from i and `after` from j.
  const table = new Map<number, number>();
  const longest = (i: number, j: number): number =>
    i >= n || j >= m ? 0 : (table.get(i * (m + 1) + j) ?? 0);

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table.set(
        i * (m + 1) + j,
        before[i] === after[j]
          ? longest(i + 1, j + 1) + 1
          : Math.max(longest(i + 1, j), longest(i, j + 1)),
      );
    }
  }

  const edits: Array<LineEdit> = [];
  let i = 0;
  let j = 0;

  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) {
      i += 1;
      j += 1;
    } else if (j >= m || (i < n && longest(i + 1, j) >= longest(i, j + 1))) {
      edits.push({ kind: "Removed", at: i + 1, text: before[i] ?? "" });
      i += 1;
    } else {
      edits.push({ kind: "Added", at: j + 1, text: after[j] ?? "" });
      j += 1;
    }
  }

  return edits;
};

const lineChanges = (
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  lineEdits(before, after).map((edit) => `${edit.kind === "Removed" ? "-" : "+"}${edit.text}`);

const isLink = (mode: FileSpec["mode"]): boolean => mode === "120000";

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((octet, i) => octet === b[i]);

// What a changed file adds to the key: a binary file by the bytes on both sides (git names it by its two blobs), a text file by
// its removed and added lines in order. `all` is a file that changed kind, whose every old line is removed and every new one added.
const body = (
  before: Uint8Array | undefined,
  after: Uint8Array | undefined,
  all: boolean,
): ReadonlyArray<string> => {
  if (hasNul(before ?? NO_BYTES) || hasNul(after ?? NO_BYTES)) {
    return [
      "binary",
      before === undefined ? "-" : latin1(before),
      after === undefined ? "-" : latin1(after),
    ];
  }

  const old = splitLines(before ?? NO_BYTES);
  const next = splitLines(after ?? NO_BYTES);

  return all
    ? [...old.map((line) => `-${line}`), ...next.map((line) => `+${line}`)]
    : lineChanges(old, next);
};

const section = (
  path: string,
  before: FileSpec | undefined,
  after: FileSpec | undefined,
): ReadonlyArray<string> => {
  if (before === undefined && after !== undefined) {
    return ["new", path, after.mode, ...body(undefined, after.content, false)];
  }

  if (before !== undefined && after === undefined) {
    return ["deleted", path, before.mode, ...body(before.content, undefined, false)];
  }

  if (before === undefined || after === undefined) {
    return [];
  }

  if (isLink(before.mode) !== isLink(after.mode)) {
    return ["kind", path, before.mode, after.mode, ...body(before.content, after.content, true)];
  }

  const modes = before.mode === after.mode ? [] : [`mode ${before.mode} ${after.mode}`];

  return sameBytes(before.content, after.content)
    ? ["modified", path, ...modes]
    : ["modified", path, ...modes, ...body(before.content, after.content, false)];
};

const changedSections = (
  before: ReadonlyArray<FileSpec>,
  after: ReadonlyArray<FileSpec>,
): ReadonlyArray<{
  readonly path: string;
  readonly from: FileSpec | undefined;
  readonly to: FileSpec | undefined;
}> => {
  const was = new Map(before.map((each) => [each.path, each]));
  const now = new Map(after.map((each) => [each.path, each]));

  return [...new Set([...was.keys(), ...now.keys()])]
    .sort(byBytes)
    .map((path) => ({ path, from: was.get(path), to: now.get(path) }))
    .filter(
      ({ from, to }) =>
        from === undefined ||
        to === undefined ||
        from.mode !== to.mode ||
        !sameBytes(from.content, to.content),
    );
};

/**
 * The model's name for the change from one set of files to another: what a patch id must be equal for. It holds each changed
 * file in path byte order, with its path, a mode only where it is new, gone or changed, and its removed and added lines with
 * their own ends, or both sides' bytes for a binary file. It holds no blob id of a text file and no line number. Two changes
 * have one patch id exactly when their keys are equal, and `undefined` is no change.
 */
export const changeKey = (
  before: ReadonlyArray<FileSpec>,
  after: ReadonlyArray<FileSpec>,
): string | undefined => {
  const sections = changedSections(before, after).map(({ path, from, to }) =>
    section(path, from, to),
  );

  return sections.length === 0 ? undefined : JSON.stringify(sections);
};

/** How many files two sets of files differ in: a file that changes kind counts once. */
export const changedFiles = (
  before: ReadonlyArray<FileSpec>,
  after: ReadonlyArray<FileSpec>,
): number => changedSections(before, after).length;

/** The bytes of content a diff compares: each changed file's bytes before and after, none for a side the file lacks. */
export const comparedBytes = (
  before: ReadonlyArray<FileSpec>,
  after: ReadonlyArray<FileSpec>,
): number =>
  changedSections(before, after).reduce(
    (total, { from, to }) => total + (from?.content.length ?? 0) + (to?.content.length ?? 0),
    0,
  );

/** The id git gives a blob: the sha-1 of `blob <size>`, a NUL byte and its bytes. */
export const blobId = (content: Uint8Array): string =>
  createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");

export const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** A line as bytes of text (one character for each byte) read as UTF-8, or `undefined` when its bytes are not UTF-8. */
const decodedLine = (line: string): string | undefined => {
  const decoded = Result.try(() =>
    strictUtf8.decode(Uint8Array.from(line, (character) => character.charCodeAt(0))),
  );

  return Result.isSuccess(decoded) ? decoded.success : undefined;
};

const ModelEntry = Schema.Struct({ mode: Schema.String, blob: Schema.String });

const RemovedLine = Schema.TaggedStruct("Removed", { at: Schema.Int, text: Schema.String });

const AddedLine = Schema.TaggedStruct("Added", { at: Schema.Int, text: Schema.String });

const TextContent = Schema.TaggedStruct("Text", {
  lines: Schema.Array(Schema.Union([RemovedLine, AddedLine])),
});

const BinaryContent = Schema.TaggedStruct("Binary", {});

const ModelContentSchema = Schema.Union([TextContent, BinaryContent]);

const NewFile = Schema.TaggedStruct("New", {
  path: Schema.String,
  after: ModelEntry,
  content: ModelContentSchema,
});

const DeletedFile = Schema.TaggedStruct("Deleted", {
  path: Schema.String,
  before: ModelEntry,
  content: ModelContentSchema,
});

const ModifiedFile = Schema.TaggedStruct("Modified", {
  path: Schema.String,
  before: ModelEntry,
  after: ModelEntry,
  content: ModelContentSchema,
});

/**
 * The model's diff, as plain data in the form `Diff.FileChange` encodes to. The laws build every expected value with these, so no
 * tag is written by hand, and compare an adapter's encoded answer with them.
 */
export const ModelDiff = {
  Removed: RemovedLine,
  Added: AddedLine,
  Text: TextContent,
  Binary: BinaryContent,
  Content: ModelContentSchema,
  New: NewFile,
  Deleted: DeletedFile,
  Modified: ModifiedFile,
  File: Schema.Union([NewFile, DeletedFile, ModifiedFile]),
} as const;

export type ModelContent = typeof ModelDiff.Content.Type;

export type ModelFile = typeof ModelDiff.File.Type;

/** What `diff` must answer: the files, or the first file in path byte order whose lines are not UTF-8. */
export type DiffModel =
  | { readonly kind: "files"; readonly files: ReadonlyArray<ModelFile> }
  | { readonly kind: "not-utf8"; readonly path: string };

const modelEntry = (spec: FileSpec) => ({ mode: spec.mode, blob: blobId(spec.content) });

// The content of one changed file, or undefined when a line of it is not UTF-8. Bytes that did not change (a mode-only change)
// hold no line, binary or not, as git prints no line for them; a file that changes kind (a link made a file) removes every old
// line and adds every new one.
const modelContent = (
  from: FileSpec | undefined,
  to: FileSpec | undefined,
): ModelContent | undefined => {
  const kind = from !== undefined && to !== undefined && isLink(from.mode) !== isLink(to.mode);

  if (!kind && from !== undefined && to !== undefined && sameBytes(from.content, to.content)) {
    return ModelDiff.Text.make({ lines: [] });
  }

  if (hasNul(from?.content ?? NO_BYTES) || hasNul(to?.content ?? NO_BYTES)) {
    return ModelDiff.Binary.make({});
  }

  const old = splitLines(from?.content ?? NO_BYTES);
  const next = splitLines(to?.content ?? NO_BYTES);

  const edits: ReadonlyArray<LineEdit> = kind
    ? [
        ...old.map((text, i): LineEdit => ({ kind: "Removed", at: i + 1, text })),
        ...next.map((text, i): LineEdit => ({ kind: "Added", at: i + 1, text })),
      ]
    : lineEdits(old, next);

  const lines: Array<typeof RemovedLine.Type | typeof AddedLine.Type> = [];

  for (const edit of edits) {
    const text = decodedLine(edit.text);

    if (text === undefined) {
      return undefined;
    }

    lines.push(
      edit.kind === "Removed"
        ? ModelDiff.Removed.make({ at: edit.at, text })
        : ModelDiff.Added.make({ at: edit.at, text }),
    );
  }

  return ModelDiff.Text.make({ lines });
};

const modelFile = (
  path: string,
  from: FileSpec | undefined,
  to: FileSpec | undefined,
  content: ModelContent,
): ModelFile | undefined => {
  if (from === undefined) {
    return to === undefined
      ? undefined
      : ModelDiff.New.make({ path, after: modelEntry(to), content });
  }

  return to === undefined
    ? ModelDiff.Deleted.make({ path, before: modelEntry(from), content })
    : ModelDiff.Modified.make({ path, before: modelEntry(from), after: modelEntry(to), content });
};

/**
 * What `diff` must answer for two sets of files: every file they differ in, in path byte order, with its entries on the sides it
 * has and its lines as one smallest diff gives them; `[]` for the same files. A text file that holds a line that is not UTF-8
 * fails the whole diff, naming the first such file in path order.
 */
export const diffModel = (
  before: ReadonlyArray<FileSpec>,
  after: ReadonlyArray<FileSpec>,
): DiffModel => {
  const files: Array<ModelFile> = [];

  for (const { path, from, to } of changedSections(before, after)) {
    const content = modelContent(from, to);

    if (content === undefined) {
      return { kind: "not-utf8", path };
    }

    const made = modelFile(path, from, to, content);

    if (made !== undefined) {
      files.push(made);
    }
  }

  return { kind: "files", files };
};

/** How many lines a model diff holds in all. */
export const diffLines = (files: ReadonlyArray<ModelFile>): number =>
  files.reduce(
    (total, each) =>
      total + (Predicate.isTagged(each.content, "Text") ? each.content.lines.length : 0),
    0,
  );

/** One edit the generator draws: the commits it goes from and to, the files of both, and the model's key of the change. */
export interface EditCase {
  readonly label: string;
  /** The classes of the plan this case reaches. */
  readonly classes: ReadonlyArray<string>;
  /** Indexes into the carrier's history. */
  readonly from: number;
  readonly to: number;
  readonly before: ReadonlyArray<FileSpec>;
  readonly after: ReadonlyArray<FileSpec>;
  readonly key: string | undefined;
}

export interface EditCarrier {
  readonly history: History;
  readonly cases: ReadonlyArray<EditCase>;
  /** Each group is the cases that are one edit on bases that differ: their keys, and so their ids, are equal. */
  readonly same: ReadonlyArray<ReadonlyArray<number>>;
  /** The drawn edit every `variants` case is one change away from. */
  readonly drawn: number;
  readonly variants: ReadonlyArray<number>;
}
