/**
 * What the laws of `find` share (ticket 3504, F1 to F4): a path of folders from a top folder down to the folder `kalfa`
 * ran in, each folder holding `.git`, `package.json`, both or neither; the classes (a) to (f) of the plan, each made from
 * the one drawn path; the file system that answers `exists` from it; and the model of the answer, written apart from the
 * code that finds it.
 */
import { Effect, FileSystem, Layer, Path, Schema } from "effect";

/** What one folder of the path holds. */
interface Holds {
  readonly git: boolean;
  readonly pkg: boolean;
}

const Folder = Schema.String.check(Schema.isPattern(/^[a-z]{2,5}$/u));

const Holding = Schema.Struct({ git: Schema.Boolean, pkg: Schema.Boolean });

/** A path of one to six folders below `/top`, with what each holds. */
export const Walk = Schema.Struct({
  names: Schema.Array(Folder).check(
    Schema.isMinLength(6),
    Schema.isMaxLength(6),
    Schema.makeFilter((names: ReadonlyArray<string>) => new Set(names).size === names.length),
  ),
  holds: Schema.Array(Holding).check(Schema.isMinLength(6), Schema.isMaxLength(6)),
  length: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 })),
});

type Drawn = typeof Walk.Type;

/** One class of tree: its id, the folders from the top down to `here`, and what each holds. */
export interface Tree {
  readonly id: string;
  readonly folders: ReadonlyArray<string>;
  readonly holds: ReadonlyArray<Holds>;
}

const set = (
  holds: ReadonlyArray<Holds>,
  index: number,
  change: Partial<Holds>,
): ReadonlyArray<Holds> => holds.map((each, n) => (n === index ? { ...each, ...change } : each));

/** The folder at `index`, as the path from `/top`. */
const folderAt = (names: ReadonlyArray<string>, index: number): string =>
  `/top/${names.slice(0, index + 1).join("/")}`;

/** Every class of tree a drawn path makes: as drawn (a), two `.git` (b), a package at the root and between (c), a package only above the nearest `.git` (d), no `.git` at all (e), and `here` holding both (f). */
export const classes = (draw: Drawn): ReadonlyArray<Tree> => {
  const names = draw.names.slice(0, draw.length);
  const base = draw.holds.slice(0, draw.length);
  const last = draw.length - 1;
  const none = base.map(() => ({ git: false, pkg: false }));

  return [
    { id: "a", folders: names, holds: base },
    {
      id: "b",
      folders: names,
      holds: set(set(none, 0, { git: true, pkg: true }), last, { git: true, pkg: true }),
    },
    {
      id: "c",
      folders: names,
      holds: set(
        set(set(none, 0, { git: true, pkg: true }), last, { pkg: true }),
        Math.floor(last / 2),
        { pkg: true },
      ),
    },
    { id: "d", folders: names, holds: set(set(none, 0, { pkg: last > 0 }), last, { git: true }) },
    { id: "e", folders: names, holds: base.map((each) => ({ ...each, git: false })) },
    { id: "f", folders: names, holds: set(base, last, { git: true, pkg: true }) },
  ];
};

export const CLASS_IDS = ["a", "b", "c", "d", "e", "f"];

/** The path of every folder of a tree, top first. */
export const paths = (tree: Tree): ReadonlyArray<string> =>
  tree.folders.map((_, index) => folderAt(tree.folders, index));

/** A file system whose `exists` is true for the `.git` and `package.json` the tree holds, and nothing else. */
export const layer = (tree: Tree): Layer.Layer<FileSystem.FileSystem | Path.Path> => {
  const present = new Set(
    paths(tree).flatMap((folder, index) => [
      ...(tree.holds[index]?.git === true ? [`${folder}/.git`] : []),
      ...(tree.holds[index]?.pkg === true ? [`${folder}/package.json`] : []),
    ]),
  );

  return Layer.merge(
    FileSystem.layerNoop({ exists: (path) => Effect.succeed(present.has(path)) }),
    Path.layer,
  );
};

/** What `find` must answer, by the plan's rule: the root is the nearest folder with `.git`, else the nearest package's; the package is the nearest folder at or above `here`, never above the root, with `package.json`. `undefined` is the refusal. */
export const model = (
  tree: Tree,
): { readonly root: string; readonly here: string; readonly package: string } | undefined => {
  const all = paths(tree);
  const nearest = (test: (holds: Holds) => boolean): number | undefined => {
    for (let index = all.length - 1; index >= 0; index--) {
      if (test(tree.holds[index] ?? { git: false, pkg: false })) {
        return index;
      }
    }

    return undefined;
  };

  const git = nearest((holds) => holds.git);
  const pkg = nearest((holds) => holds.pkg);
  const root = git ?? pkg;

  if (root === undefined || pkg === undefined || pkg < root) {
    return undefined;
  }

  return { root: all[root] ?? "", here: all.at(-1) ?? "", package: all[pkg] ?? "" };
};
