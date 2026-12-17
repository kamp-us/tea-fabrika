// What two or more groups of the shared laws of Repository share: reading a history back, the failure or the answer a
// call must give, the outcome of a diff, a read and an edit, and the `Laws` type every group has; the laws of fetch
// take `Laws` too, as `Laws<FetchSubject>`. Each group file, SharedLaws.<group>.test-support.ts, imports what it uses
// from here. RepositoryTest.test-support.ts is the suite a runner calls, so these are not exported from there.
import { expect } from "@effect/vitest";
import { Effect, Option, Result, Schema } from "effect";

import * as Commit from "./Commit.ts";
import type * as CommitId from "./CommitId.ts";
import * as Diff from "./Diff.ts";
import {
  EDIT_CLASSES,
  READ_CLASSES,
  readModel,
  reachedReadClasses,
  textModel,
  type ReadCarrier,
  type ReadCase,
  type ReadModel,
  reachedEditClasses,
  SHAPE_CLASSES,
  shapes,
  toPlain,
  type DiffModel,
  editModel,
  reachedTreeEditClasses,
  TREE_EDIT_CLASSES,
  type EditCarrier,
  type EditModel,
  type FileSpec,
  type FlatSignature,
  type TreeEditCarrier,
  type TreeEditCase,
  type History,
  type Shape,
  type Texture,
} from "./History.test-support.ts";
import {
  editFrom,
  encodeCommit,
  idAt,
  toSignature,
  treeAt,
  type Fields,
} from "./Laws.test-support.ts";
import type { Run } from "./Rebase.test-support.ts";
import { expectFailure, settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import type { Seeded, Subject } from "./RepositoryTest.test-support.ts";
import * as Tree from "./Tree.ts";

export const nodeAt = (history: History, i: number): History["nodes"][number] => {
  const node = history.nodes[i];

  if (node === undefined) {
    throw new Error(`no commit ${i}`);
  }

  return node;
};

export const nonEmpty = <A>(items: ReadonlyArray<A>): readonly [A, ...Array<A>] => {
  const [first, ...rest] = items;

  if (first === undefined) {
    throw new Error("a range needs one include");
  }

  return [first, ...rest];
};

/** What `readCommit` of commit `i` must answer, as plain data. */
export const expectedCommit = (
  history: History,
  ids: ReadonlyArray<CommitId.CommitId>,
  trees: ReadonlyArray<Tree.TreeId>,
  i: number,
): typeof Commit.Commit.Encoded => {
  const node = history.nodes[i];

  if (node === undefined) {
    throw new Error(`no commit ${i}`);
  }

  return {
    id: idAt(ids, i),
    tree: treeAt(trees, i),
    parents: node.parents.map((parent) => idAt(ids, parent)),
    author: toPlain(node.author),
    committer: toPlain(node.committer),
    message: node.message,
  };
};

export const everyShape = (texture: Texture): ReadonlyArray<Shape> => {
  const all = shapes(texture);
  expect(
    all.map((shape) => shape.label),
    "the generator reaches every shape class",
  ).toEqual(SHAPE_CLASSES);

  return all;
};

export const DEFAULT = settings();

export const readBack = (
  seeded: Seeded,
  history: History,
  label: string,
): Effect.Effect<void, unknown> =>
  Effect.forEach(
    history.nodes,
    (_, i) =>
      Effect.map(seeded.repository.readCommit(idAt(seeded.ids, i)), (commit) => {
        expect(encodeCommit(commit), `${label}: commit ${i}`).toEqual(
          expectedCommit(history, seeded.ids, seeded.trees, i),
        );
      }),
    { concurrency: 1 },
  );

export const isMissing = Schema.is(Repository.NoSuchCommit);

export const failure = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<E, never> =>
  Effect.flip(effect).pipe(Effect.orDie);

/** The failure of a call that must fail: a call that answers is a failed law, with `label` to say which. */
export const refused = <A, E>(
  effect: Effect.Effect<A, E>,
  label: string,
): Effect.Effect<E | undefined> =>
  Effect.map(Effect.result(effect), (result) => {
    expect(Result.isFailure(result), `${label} fails`).toBe(true);

    return Result.isFailure(result) ? result.failure : undefined;
  });

/** The answer of a call that must answer: a call that fails is a failed law, with `label` to say which. */
export const answered = <A, E>(
  effect: Effect.Effect<A, E>,
  label: string,
): Effect.Effect<A | undefined> =>
  Effect.map(Effect.result(effect), (result) => {
    expect(Result.isSuccess(result), `${label} answers`).toBe(true);

    return Result.isSuccess(result) ? result.success : undefined;
  });

// Each is built when it is called, so a suite that is loaded before the product names exist still loads.
export const encodeDiff = (files: Diff.Diff) =>
  Schema.encodeSync(Schema.Array(Diff.FileChange))(files);

const isNotUtf8 = (error: unknown): error is Repository.NotUtf8 =>
  Schema.is(Repository.NotUtf8)(error);

/** What a `diff` call came to, as plain data a law compares whole: the files, or the failure and, for `NotUtf8`, the path it names. */
type Outcome =
  | { readonly files: ReadonlyArray<object> }
  | { readonly failure: string; readonly path?: string };

export const diffResult = <E>(result: Result.Result<Diff.Diff, E>): Outcome => {
  if (Result.isSuccess(result)) {
    return { files: encodeDiff(result.success) };
  }

  const error: unknown = result.failure;

  return isNotUtf8(error)
    ? { failure: "NotUtf8", path: error.path }
    : { failure: "another failure" };
};

/** What the model says a `diff` call comes to. */
export const expectedOutcome = (model: DiffModel): Outcome =>
  model.kind === "files" ? { files: model.files } : { failure: "NotUtf8", path: model.path };

export const everyEditClass = (carrier: EditCarrier): EditCarrier => {
  expect(reachedEditClasses(carrier), "the generator reaches every edit class").toEqual(
    EDIT_CLASSES,
  );

  return carrier;
};

export const pathFrom = (text: string): Tree.Path => Schema.decodeUnknownSync(Tree.Path)(text);

/** What a read at one path comes to under a size limit: the model's answer, or a file too large to read. */
type ReadOutcome =
  | ReadModel
  | { readonly kind: "too-large"; readonly path: string; readonly most: number };

const readOutcome = (model: ReadModel, path: string, limit: number): ReadOutcome =>
  model.kind === "file" && model.bytes.length > limit
    ? { kind: "too-large", path, most: limit }
    : model;

/** The answer of `readFile` or `readText` is the outcome: its bytes or text, none, or the failure and the fields it holds. */
const expectRead = <A, B>(
  place: string,
  result: Result.Result<Option.Option<A>, unknown>,
  outcome: ReadOutcome,
  unwrap: (found: A) => B,
  want: B | undefined,
): void => {
  if (outcome.kind === "not-a-file" || outcome.kind === "too-large") {
    expect(Result.isFailure(result), `${place}: fails`).toBe(true);

    if (Result.isFailure(result)) {
      if (outcome.kind === "not-a-file") {
        expectFailure(
          result.failure,
          Repository.NotAFile,
          { path: outcome.path, holds: outcome.holds },
          place,
        );
      } else {
        expectFailure(
          result.failure,
          Repository.FileTooLarge,
          { path: outcome.path, most: outcome.most },
          place,
        );
      }
    }

    return;
  }

  expect(Result.isSuccess(result), `${place}: answers`).toBe(true);

  if (Result.isSuccess(result)) {
    if (outcome.kind === "none") {
      expect(Option.isNone(result.success), `${place}: is none`).toBe(true);
    } else {
      expect(Option.isSome(result.success), `${place}: is a file`).toBe(true);
      expect(Option.map(result.success, unwrap), `${place}: the file as it is`).toEqual(
        Option.some(want),
      );
    }
  }
};

/** Every read of a carrier on a seeded store, `readFile` and `readText` both, against the model under a limit on a file's size. */
export const readAll = (
  seeded: Seeded,
  carrier: ReadCarrier,
  label: string,
  limit: number,
  kinds: {
    readonly raw?: boolean;
    readonly text?: boolean;
    readonly only?: (each: ReadCase) => boolean;
  } = {},
): Effect.Effect<number> =>
  Effect.gen(function* () {
    let reads = 0;

    for (const each of carrier.cases.filter(kinds.only ?? (() => true))) {
      reads += 1;
      const commit = idAt(seeded.ids, each.commit);
      const place = `${label}: ${each.label}`;
      const outcome = readOutcome(each.expected, each.path, limit);

      if (kinds.raw !== false) {
        const raw = yield* Effect.result(seeded.repository.readFile(commit, pathFrom(each.path)));
        const bytes = each.expected.kind === "file" ? each.expected.bytes : undefined;
        expectRead(`${place}, readFile`, raw, outcome, (found) => found, bytes);
      }

      if (kinds.text === false) {
        continue;
      }

      const text = yield* Effect.result(seeded.repository.readText(commit, pathFrom(each.path)));
      const decoded = each.expected.kind === "file" ? textModel(each.expected.bytes) : undefined;

      if (outcome.kind === "file" && decoded === undefined) {
        expect(Result.isFailure(text), `${place}, readText: bytes that are not UTF-8 fail`).toBe(
          true,
        );

        if (Result.isFailure(text)) {
          expectFailure(
            text.failure,
            Repository.NotUtf8,
            { path: each.path },
            `${place}, readText`,
          );
        }
      } else {
        expectRead(`${place}, readText`, text, outcome, (found) => found, decoded);
      }
    }

    return reads;
  });

export const everyReadClass = (
  carrier: ReadCarrier,
  prefixes: ReadonlyArray<string>,
): ReadCarrier => {
  expect(
    reachedReadClasses(carrier).filter((label) =>
      prefixes.some((prefix) => label.startsWith(prefix)),
    ),
    "the generator reaches every read class",
  ).toEqual(READ_CLASSES.filter((label) => prefixes.some((prefix) => label.startsWith(prefix))));

  return carrier;
};

/** What a case must answer under a limit on a file's size: the model, over the files of the commit the edit is made on. */
export const editWant = (carrier: TreeEditCarrier, each: TreeEditCase, limit: number): EditModel =>
  editModel(carrier.history.nodes[each.base]?.files ?? [], each.changes, limit);

/** The tree id or the failure `editTree` gives is the model's: the tree of the commit that holds the model's files, or the refusal. */
export const expectEdit = (
  place: string,
  result: Result.Result<Tree.TreeId, unknown>,
  model: EditModel,
  tree: Tree.TreeId | undefined,
): void => {
  if (model.kind === "files") {
    expect(Result.isSuccess(result), `${place}: answers`).toBe(true);

    if (Result.isSuccess(result)) {
      expect(result.success, `${place}: the tree of the model's files`).toBe(tree);
    }

    return;
  }

  expect(Result.isFailure(result), `${place}: fails`).toBe(true);

  if (Result.isFailure(result)) {
    if (model.kind === "too-large") {
      expectFailure(
        result.failure,
        Repository.FileTooLarge,
        { path: model.path, most: model.most },
        place,
      );
    } else if (model.kind === "not-a-file") {
      expectFailure(
        result.failure,
        Repository.NotAFile,
        { path: model.path, holds: model.holds },
        place,
      );
    } else {
      expectFailure(
        result.failure,
        Repository.PathInTheWay,
        { path: model.path, other: model.other },
        place,
      );
    }
  }
};

/** Every edit class is reached, and each case comes to what it was drawn to come to when no file is too large. */
export const everyTreeEditClass = (carrier: TreeEditCarrier): TreeEditCarrier => {
  expect(reachedTreeEditClasses(carrier), "the generator reaches every edit class").toEqual([
    ...TREE_EDIT_CLASSES,
  ]);

  for (const each of carrier.cases) {
    const model = editWant(carrier, each, Number.MAX_SAFE_INTEGER);
    const meant = each.intent === "tree" || each.intent === "no change" ? "files" : each.intent;
    expect(model.kind, `${each.label}: the case comes to what it is drawn to`).toBe(meant);

    if (each.tight !== undefined) {
      expect(
        editWant(carrier, each, each.tight).kind,
        `${each.label}: a tight limit makes it too large first`,
      ).toBe("too-large");
    }
  }

  return carrier;
};

/** Runs one case of the carrier on a seeded store, as the law's `k`th, and gives `editTree`'s result. */
export const editing = (seeded: Seeded, each: TreeEditCase, k: number) =>
  Effect.result(
    seeded.repository.editTree(idAt(seeded.ids, each.base), editFrom(each.changes, k % 2 === 1)),
  );

export const answerTree = (seeded: Seeded, each: TreeEditCase): Tree.TreeId | undefined =>
  each.node === undefined ? undefined : treeAt(seeded.trees, each.node);

const AUTHOR: FlatSignature = {
  name: "Writer",
  email: "writer@example.test",
  seconds: 1_500_000_000,
  offset: "+0000",
};

/**
 * A commit on a tree made by `editTree`, and each of the given paths read at it: the model's bytes, none or the refusal, as the
 * model's files say. Reading is what shows that a tree an edit answered holds the files, and that its blobs can be read back.
 */
export const readEdited = (
  seeded: Seeded,
  tree: Tree.TreeId,
  files: ReadonlyArray<FileSpec>,
  paths: ReadonlyArray<string>,
  place: string,
): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    const commit = yield* seeded.repository.writeCommit({
      tree,
      parents: [],
      author: toSignature(AUTHOR),
      message: "edited\n",
    });

    for (const path of paths) {
      const read = yield* Effect.result(seeded.repository.readFile(commit.id, pathFrom(path)));
      const model = readModel(files, path);
      const bytes = model.kind === "file" ? model.bytes : undefined;
      expectRead(
        `${place}: ${path} read back`,
        read,
        readOutcome(model, path, DEFAULT.limits.blob),
        (found) => found,
        bytes,
      );
    }
  });

export const treeIdFrom = (text: string): Tree.TreeId =>
  Schema.decodeUnknownSync(Tree.TreeId)(text);

export const writeCall = (repo: Repository.Repository["Service"], fields: Fields) =>
  repo.writeCommit({
    tree: fields.tree,
    parents: fields.parents,
    author: toSignature(fields.author),
    message: fields.message,
  });

/** One group of laws, registered for one subject at one run setting. The shared laws of Repository take `Subject`. */
export type Laws<S = Subject> = (subject: S, run: Run) => void;
