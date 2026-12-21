// The values and generators the host commit laws share: a scene drawn from plain text, numbers and bytes, the world of
// commits, branches and asks it makes, the files the rule gives an edit, and a stand-in commit service that counts its asks.
// `CodeHostTest.test-support.ts` and this package's own laws both read them, so a host adapter passes the
// same laws as `/memory` does.
//
// A generator's reach is part of its law: `reachedCommits` names the classes of the plan's Generators section, each read
// off the drawn world itself, so a class dropped from the generator fails the law that names it, loudly.
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Path } from "@kalfa/git/Tree";
import type * as Tree from "@kalfa/git/Tree";
import { Arbitrary, Effect, Schema } from "effect";
import { Base64, Base64Url, Hex } from "effect/encoding";

import { between, path as repositoryPath } from "./CodeHost.test-support.ts";
import * as Errors from "./Errors.ts";
import * as HostCommit from "./HostCommit.ts";
import type { Adapter } from "./internal/write.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

// ---------------------------------------------------------------------------------------------------------
// What a runner seeds and reads back
// ---------------------------------------------------------------------------------------------------------

/** A file as a test seeds it and reads it back: its mode and its bytes. */
export interface File {
  readonly mode: Tree.Mode;
  readonly bytes: Uint8Array;
}

/** A commit a host holds, as a test reads it back: its parents, its message, and its files with their modes. */
export interface Held {
  readonly parents: ReadonlyArray<CommitId>;
  readonly message: string;
  readonly files: ReadonlyMap<Path, File>;
}

/** A commit to seed: its id and what it holds. Its parents are seeded before it. */
export interface SeedCommit extends Held {
  readonly id: CommitId;
}

/** One repository to seed: its commits, parents first, and its branches. */
export interface SeedRepository {
  readonly repository: RepositoryPath;
  readonly commits: ReadonlyArray<SeedCommit>;
  readonly branches: ReadonlyArray<readonly [Ref.BranchName, CommitId]>;
}

/** What a new host holds. */
export interface Seed {
  readonly repositories: ReadonlyArray<SeedRepository>;
}

/** How the next commit writes fail: the host is down, it says no, it answers what cannot be read, or it does not answer clearly and the write applies or not. */
export type Trouble =
  | Errors.HostUnavailable
  | Errors.HostRefused
  | Errors.HostUnreadable
  | { readonly _tag: "Unclear"; readonly applies: boolean };

// ---------------------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------------------

const pick = <const A extends ReadonlyArray<string>>(values: A): Arbitrary.Arbitrary<A[number]> =>
  Arbitrary.schema(Schema.Literals(values));

const text = (
  alphabet: ReadonlyArray<string>,
  minLength: number,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet), { minLength, maxLength }).pipe(
    Arbitrary.map((characters) => characters.join("")),
  );

const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

const DIGITS = [..."0123456789"];

const HEX = [..."0123456789abcdef"];

/** Past U+024F inside the Basic Multilingual Plane, from U+E000 up, and outside the plane. */
const WIDE = ["é", "ɐ", "设", "ｚ", "\u{1F600}"];

/** The opening and closing marks of the word H10 looks for: no repository path, branch name or id holds either. */
const MARKS = ["«", "»"] as const;

const encoder = new TextEncoder();

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The text of bytes, or none when they are not UTF-8. */
const textOf = (bytes: Uint8Array): string | undefined => {
  try {
    return utf8.decode(bytes);
  } catch {
    return undefined;
  }
};

export const filePath = (value: string): Path => Schema.decodeUnknownSync(Path)(value);

const commitId = (value: string): CommitId => Schema.decodeUnknownSync(CommitId)(value);

const branchName = (value: string): Ref.BranchName =>
  Schema.decodeUnknownSync(Ref.BranchName)(value);

/** A part of a branch name by git's rules: a letter first, then letters, digits, marks and wide characters, never `.` at an end. */
const branchPart: Arbitrary.Arbitrary<string> = text(
  [...LOWER, ...DIGITS, "-", "_", "!", "+", ...WIDE],
  0,
  6,
).pipe(Arbitrary.map((rest) => `b${rest}`));

/** A part of a repository path: a letter first, so never `.` or `..`. */
const repositoryPart: Arbitrary.Arbitrary<string> = text(
  [...LOWER, ...DIGITS, "-", "_", ...WIDE],
  0,
  6,
).pipe(Arbitrary.map((rest) => `r${rest}`));

const byte = between(0, 255);

// ---------------------------------------------------------------------------------------------------------
// The scene: plain drawn text, numbers and bytes
// ---------------------------------------------------------------------------------------------------------

interface CommitScene {
  readonly parts: readonly [string, string];
  readonly word: string;
  readonly wide: string;
  readonly words: readonly [string, string];
  readonly hexes: readonly [string, string];
  readonly branch: string;
  readonly noise: ReadonlyArray<number>;
}

/** One drawn scene: everything a commit world is made of. */
export const commitScene: Arbitrary.Arbitrary<CommitScene> = Arbitrary.all({
  parts: Arbitrary.all([repositoryPart, repositoryPart]),
  word: text(LOWER, 1, 6),
  wide: pick(WIDE),
  words: Arbitrary.all([text([...LOWER, " "], 0, 10), text([...LOWER, " "], 0, 10)]),
  hexes: Arbitrary.all([text(HEX, 39, 39), text(HEX, 39, 39)]),
  branch: branchPart,
  noise: Arbitrary.array(byte, { minLength: 0, maxLength: 8 }),
});

// ---------------------------------------------------------------------------------------------------------
// The world a scene makes
// ---------------------------------------------------------------------------------------------------------

/** One ask of the world, with the class of the plan's Generators section it draws. */
interface Ask {
  readonly label: string;
  readonly ask: HostCommit.HostCommit;
}

export interface CommitWorld {
  readonly scene: CommitScene;
  readonly seed: Seed;
  /** The repository the asks write to, and the fork beside it that shares its first commit. */
  readonly repository: RepositoryPath;
  readonly fork: RepositoryPath;
  /** The first commit, held in both; its child, held in `repository` only; a commit held in `fork` only, whose id is the first a host could make. */
  readonly c0: CommitId;
  readonly c1: CommitId;
  readonly cf: CommitId;
  readonly files0: ReadonlyMap<Path, File>;
  readonly files1: ReadonlyMap<Path, File>;
  /** The word every path, message and content holds, and no span may. */
  readonly mark: string;
  readonly paths: {
    readonly doc: Path;
    readonly exe: Path;
    readonly link: Path;
    readonly folder: Path;
    readonly solo: Path;
    readonly old: Path;
    readonly newTop: Path;
    readonly newDeep: Path;
    readonly nothing: Path;
    readonly throughLink: Path;
    readonly belowKept: Path;
    readonly pair: Path;
    readonly pairBelow: Path;
    readonly madeFolder: Path;
    readonly empty: Path;
    readonly nul: Path;
    readonly notUtf8: Path;
  };
  readonly contents: {
    readonly main: Uint8Array;
    readonly empty: Uint8Array;
    readonly nul: Uint8Array;
    readonly notUtf8: Uint8Array;
  };
  readonly message: string;
  readonly branches: {
    /** At `c1` in `repository` and at `c0` in `fork`: the same name in both. */
    readonly x: Ref.BranchName;
    /** At `c0` in `repository`: older than `c1`, as a person moved it back. */
    readonly back: Ref.BranchName;
    /** No branch of this name. */
    readonly gone: Ref.BranchName;
    /** No branch of this name: a new branch makes it. */
    readonly fresh: Ref.BranchName;
    /** At `c1` in `repository`: a branch below it is in its way. */
    readonly t: Ref.BranchName;
    readonly belowT: Ref.BranchName;
    /** Above `x`, and below `x`: both in the way of `x`. */
    readonly aboveX: Ref.BranchName;
    readonly belowX: Ref.BranchName;
    /** At `cf` in `fork`. */
    readonly forkOnly: Ref.BranchName;
    /** No branch of this name, and two below it: `ｚ` comes first by UTF-8 bytes, `😀` first by UTF-16 code units. */
    readonly above2: Ref.BranchName;
    readonly firstByBytes: Ref.BranchName;
    readonly firstByUnits: Ref.BranchName;
  };
  /** The asks that make a commit, (a) to (h) and (r)'s file made a folder. */
  readonly commits: ReadonlyArray<Ask>;
  readonly asks: {
    readonly a: HostCommit.HostCommit;
    readonly eAlone: HostCommit.HostCommit;
    readonly noChange: ReadonlyArray<Ask>;
    readonly staleBack: HostCommit.HostCommit;
    readonly staleGone: HostCommit.HostCommit;
    readonly newFresh: HostCommit.HostCommit;
    readonly newExisting: ReadonlyArray<Ask>;
    readonly inTheWay: ReadonlyArray<Ask & { readonly other: Ref.BranchName }>;
    readonly unknownParent: HostCommit.HostCommit;
    readonly notAFile: ReadonlyArray<
      Ask & { readonly path: Path; readonly holds: "folder" | "link" }
    >;
    readonly pathInTheWay: ReadonlyArray<Ask & { readonly path: Path; readonly other: Path }>;
    readonly twoRules: ReadonlyArray<Ask & { readonly fails: string }>;
  };
  readonly troubles: ReadonlyArray<
    Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable
  >;
  readonly unclear: ReadonlyArray<boolean>;
}

const file = (mode: Tree.Mode, bytes: Uint8Array): File => ({ mode, bytes });

type Change = Uint8Array | "absent";

/** The world of a scene. */
export const commitWorld = (drawn: CommitScene): CommitWorld => {
  const mark = `${MARKS[0]}${drawn.word}${MARKS[1]}`;
  const { wide } = drawn;
  const [first, second] = drawn.parts;
  const repository = repositoryPath(`Ab${first}/${second}`);
  const fork = repositoryPath(`Ab${first}x/${second}`);
  const c0 = commitId(`a${drawn.hexes[0]}`);
  const c1 = commitId(`b${drawn.hexes[1]}`);
  // The id a host would make first: a host never gives a new commit a seeded id.
  const cf = commitId(`${"0".repeat(39)}1`);

  const paths = {
    doc: filePath(`${mark}doc.md`),
    exe: filePath(`run ${mark}.sh`),
    link: filePath(`link${mark}`),
    folder: filePath(`dir${mark}`),
    solo: filePath(`solo${mark}/only.txt`),
    old: filePath(`old${mark}.txt`),
    newTop: filePath(`-new ${mark} ${wide}.txt`),
    newDeep: filePath(`fresh${mark}/two ${wide}/x.txt`),
    nothing: filePath(`none${mark}.txt`),
    throughLink: filePath(`link${mark}/inner`),
    belowKept: filePath(`${mark}doc.md/x`),
    pair: filePath(`pair${mark}`),
    pairBelow: filePath(`pair${mark}/x`),
    madeFolder: filePath(`${mark}doc.md/inner ${wide}`),
    empty: filePath(`f${mark}/empty`),
    nul: filePath(`f${mark}/nul`),
    notUtf8: filePath(`f${mark}/not utf-8`),
  };

  const noise = Uint8Array.from(drawn.noise);
  const marked = encoder.encode(`${mark} ${drawn.words[0]}\n`);

  const contents = {
    main: marked,
    empty: new Uint8Array(),
    nul: Uint8Array.from([...marked, 0, ...noise]),
    notUtf8: Uint8Array.from([...marked, 0xff, 0xfe, ...noise]),
  };

  const files0: ReadonlyMap<Path, File> = new Map([
    [paths.doc, file("100644", encoder.encode(`${mark} the doc\n`))],
    [paths.exe, file("100755", encoder.encode(`#!/bin/sh\necho ${mark}\n`))],
    [paths.link, file("120000", encoder.encode(`${mark}target`))],
    [filePath(`dir${mark}/a.txt`), file("100644", encoder.encode(`${mark} a\n`))],
    [filePath(`dir${mark}/sub/b ${wide}.txt`), file("100644", encoder.encode(`${mark} b\n`))],
    [paths.solo, file("100644", encoder.encode(`${mark} only\n`))],
  ]);

  const files1: ReadonlyMap<Path, File> = new Map([
    ...files0,
    [paths.old, file("100644", encoder.encode(`${mark} old ${drawn.words[1]}\n`))],
  ]);

  const p = drawn.branch;

  const branches = {
    x: branchName(`try/${p}`),
    back: branchName(`back/${p}`),
    gone: branchName(`gone/${p}`),
    fresh: branchName(`new/${p}/${wide}`),
    t: branchName(`t${p}`),
    belowT: branchName(`t${p}/y`),
    aboveX: branchName("try"),
    belowX: branchName(`try/${p}/z`),
    forkOnly: branchName(`fork/${p}`),
    above2: branchName(`w${p}`),
    firstByBytes: branchName(`w${p}/\u{FF5A}`),
    firstByUnits: branchName(`w${p}/\u{1F600}`),
  };

  const message = ` ${mark} ${wide}\u{1F600}\n\n${drawn.words[1]}\n`;

  const seed: Seed = {
    repositories: [
      {
        repository,
        commits: [
          { id: c0, parents: [], message: `first ${mark}\n`, files: files0 },
          { id: c1, parents: [c0], message: `second ${mark}\n`, files: files1 },
        ],
        branches: [
          [branches.x, c1],
          [branches.back, c0],
          [branches.t, c1],
          // The one that is not first by bytes is seeded first, so an adapter that takes the first it finds shows.
          [branches.firstByUnits, c1],
          [branches.firstByBytes, c0],
        ],
      },
      {
        repository: fork,
        commits: [
          { id: c0, parents: [], message: `first ${mark}\n`, files: files0 },
          { id: cf, parents: [c0], message: `fork ${mark}\n`, files: files0 },
        ],
        branches: [
          [branches.x, c0],
          [branches.forkOnly, cf],
        ],
      },
    ],
  };

  const on = (branch: Ref.BranchName, parent: CommitId) =>
    new HostCommit.OnBranch({ branch, parent });
  const made = (branch: Ref.BranchName, parent: CommitId) =>
    new HostCommit.NewBranch({ branch, parent });

  const ask = (
    where: HostCommit.OnBranch | HostCommit.NewBranch,
    changes: ReadonlyArray<readonly [Path, Change]>,
  ): HostCommit.HostCommit =>
    new HostCommit.HostCommit({ repository, on: where, changes: new Map(changes), message });

  const atX = on(branches.x, c1);

  const commits: ReadonlyArray<Ask> = [
    { label: "(a) a held file replaced", ask: ask(atX, [[paths.doc, contents.main]]) },
    { label: "(b) the executable replaced", ask: ask(atX, [[paths.exe, contents.main]]) },
    {
      label: "(c)(h) a new file at the top and two deep in a new folder",
      ask: ask(atX, [
        [paths.newTop, contents.main],
        [paths.newDeep, contents.main],
      ]),
    },
    {
      label: "(d) a held file and the last file of a folder removed",
      ask: ask(atX, [
        [paths.doc, "absent"],
        [paths.solo, "absent"],
      ]),
    },
    {
      label: "(e) absent on nothing beside one real change",
      ask: ask(atX, [
        [paths.nothing, "absent"],
        [paths.old, contents.main],
      ]),
    },
    {
      label: "(f) empty bytes, a NUL and bytes that are not UTF-8",
      ask: ask(atX, [
        [paths.empty, contents.empty],
        [paths.nul, contents.nul],
        [paths.notUtf8, contents.notUtf8],
      ]),
    },
    {
      label: "(r) a file removed and a file added below it",
      ask: ask(atX, [
        [paths.doc, "absent"],
        [paths.madeFolder, contents.main],
      ]),
    },
  ];

  const a = commits[0]?.ask ?? ask(atX, [[paths.doc, contents.main]]);
  const own = files1.get(paths.doc)?.bytes ?? contents.main;

  return {
    scene: drawn,
    seed,
    repository,
    fork,
    c0,
    c1,
    cf,
    files0,
    files1,
    mark,
    paths,
    contents,
    message,
    branches,
    commits,
    asks: {
      a,
      eAlone: ask(atX, [[paths.nothing, "absent"]]),
      noChange: [
        { label: "(i) the empty edit", ask: ask(atX, []) },
        {
          label: "(i) a file replaced with its own bytes",
          ask: ask(atX, [[paths.doc, own.slice()]]),
        },
        { label: "(e) absent on nothing, alone", ask: ask(atX, [[paths.nothing, "absent"]]) },
      ],
      staleBack: ask(on(branches.back, c1), [[paths.doc, contents.main]]),
      staleGone: ask(on(branches.gone, c1), [[paths.doc, contents.main]]),
      newFresh: ask(made(branches.fresh, c1), [[paths.doc, contents.main]]),
      newExisting: [
        {
          label: "(l) a new branch that exists at the parent",
          ask: ask(made(branches.x, c1), [[paths.doc, contents.main]]),
        },
        {
          label: "(l) a new branch that exists elsewhere",
          ask: ask(made(branches.x, c0), [[paths.doc, contents.main]]),
        },
      ],
      inTheWay: [
        {
          label: "(m) a new branch below a branch",
          ask: ask(made(branches.belowT, c1), [[paths.doc, contents.main]]),
          other: branches.t,
        },
        {
          label: "(m) a new branch above a branch",
          ask: ask(made(branches.aboveX, c1), [[paths.doc, contents.main]]),
          other: branches.x,
        },
        {
          label: "(m) a new branch below a branch with a slash",
          ask: ask(made(branches.belowX, c1), [[paths.doc, contents.main]]),
          other: branches.x,
        },
        {
          label: "(m) a new branch above two branches: the first by UTF-8 bytes is named",
          ask: ask(made(branches.above2, c1), [[paths.doc, contents.main]]),
          other: branches.firstByBytes,
        },
      ],
      unknownParent: ask(on(branches.x, cf), [[paths.doc, contents.main]]),
      notAFile: [
        {
          label: "(p) a folder replaced",
          ask: ask(atX, [[paths.folder, contents.main]]),
          path: paths.folder,
          holds: "folder",
        },
        {
          label: "(p) a folder removed",
          ask: ask(atX, [[paths.folder, "absent"]]),
          path: paths.folder,
          holds: "folder",
        },
        {
          label: "(q) a link replaced",
          ask: ask(atX, [[paths.link, contents.main]]),
          path: paths.link,
          holds: "link",
        },
        {
          label: "(q) a link removed",
          ask: ask(atX, [[paths.link, "absent"]]),
          path: paths.link,
          holds: "link",
        },
        {
          label: "(q) a path through a link",
          ask: ask(atX, [[paths.throughLink, contents.main]]),
          path: paths.link,
          holds: "link",
        },
      ],
      pathInTheWay: [
        {
          label: "(r) a new file below a kept file",
          ask: ask(atX, [[paths.belowKept, contents.main]]),
          path: paths.belowKept,
          other: paths.doc,
        },
        {
          label: "(r) two new files, one below the other",
          ask: ask(atX, [
            [paths.pair, contents.main],
            [paths.pairBelow, contents.main],
          ]),
          path: paths.pairBelow,
          other: paths.pair,
        },
      ],
      twoRules: [
        {
          label: "(s) an unknown parent on a removed branch",
          ask: ask(on(branches.gone, cf), [[paths.doc, contents.main]]),
          fails: "NoSuchCommit",
        },
        {
          label: "(s) a folder replaced on a stale branch",
          ask: ask(on(branches.back, c1), [[paths.folder, contents.main]]),
          fails: "NotAFile",
        },
        {
          label: "(s) a new file below a kept file on a stale branch",
          ask: ask(on(branches.back, c1), [[paths.belowKept, contents.main]]),
          fails: "PathInTheWay",
        },
        {
          label: "(s) the empty edit on a stale branch",
          ask: ask(on(branches.back, c1), []),
          fails: "NoChange",
        },
      ],
    },
    troubles: [
      new Errors.HostUnavailable({}),
      new Errors.HostRefused({ reason: "denied" }),
      new Errors.HostUnreadable({}),
    ],
    unclear: [true, false],
  };
};

// ---------------------------------------------------------------------------------------------------------
// The rule's files, written here by its words and not by any adapter
// ---------------------------------------------------------------------------------------------------------

/** The files after an edit: a replaced file keeps its mode, a new file is `100644`, `"absent"` removes a file and is nothing on nothing. */
export const expectedFiles = (
  parent: ReadonlyMap<Path, File>,
  changes: HostCommit.HostCommit["changes"],
): ReadonlyMap<Path, File> => {
  const files = new Map(parent);

  for (const [at, change] of changes) {
    if (change === "absent") {
      files.delete(at);
    } else {
      files.set(at, file(parent.get(at)?.mode ?? "100644", change));
    }
  }

  return files;
};

/** Files as plain data in path order, so two sets of files compare with `toEqual`, bytes included. */
export const plainFiles = (files: ReadonlyMap<Path, File>) =>
  [...files]
    .map(([at, each]) => ({ path: at, mode: each.mode, bytes: [...each.bytes] }))
    .toSorted((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));

/** Every folder a path sits in, the top one first. */
const folders = (at: string): ReadonlyArray<string> =>
  at
    .split("/")
    .slice(0, -1)
    .map((_, index, parts) => parts.slice(0, index + 1).join("/"));

// ---------------------------------------------------------------------------------------------------------
// Reach
// ---------------------------------------------------------------------------------------------------------

/** The classes of the plan's Generators section a world reaches, each read off the world, in the plan's order. */
export const reachedCommits = (world: CommitWorld): string => {
  const { files1, paths, asks, branches, contents, message, mark } = world;
  const changesOf = (label: string) =>
    world.commits.find((each) => each.label.startsWith(label))?.ask.changes;
  const heldFolder = (at: string) => [...files1.keys()].some((each) => each.startsWith(`${at}/`));
  const isNew = (at: Path) =>
    !files1.has(at) && !heldFolder(at) && !folders(at).some((each) => files1.has(filePath(each)));
  const seeded = (repository: RepositoryPath) =>
    world.seed.repositories.find((each) => each.repository === repository);
  const branchIn = (repository: RepositoryPath, name: Ref.BranchName) =>
    seeded(repository)?.branches.find(([each]) => each === name)?.[1];
  const heldIn = (repository: RepositoryPath, id: CommitId) =>
    seeded(repository)?.commits.some((each) => each.id === id) ?? false;
  const everyPath = [...Object.values(paths), ...files1.keys()];

  const a = changesOf("(a)");
  const b = changesOf("(b)");
  const c = changesOf("(c)");
  const d = changesOf("(d)");
  const e = changesOf("(e)");
  const f = changesOf("(f)");
  const r = changesOf("(r)");

  const classes: ReadonlyArray<readonly [string, boolean]> = [
    [
      "a",
      asks.a.on._tag === "OnBranch" &&
        branchIn(world.repository, asks.a.on.branch) === asks.a.on.parent &&
        [...(a ?? [])].some(
          ([at, change]) => change !== "absent" && files1.get(at)?.mode === "100644",
        ),
    ],
    [
      "b",
      [...(b ?? [])].some(
        ([at, change]) => change !== "absent" && files1.get(at)?.mode === "100755",
      ),
    ],
    [
      "c",
      [...(c?.keys() ?? [])].some((at) => !at.includes("/") && isNew(at)) &&
        [...(c?.keys() ?? [])].some((at) => folders(at).length >= 2 && isNew(at)),
    ],
    [
      "d",
      [...(d ?? [])].some(
        ([at, change]) => change === "absent" && files1.has(at) && !folders(at).length,
      ) &&
        [...(d ?? [])].some(
          ([at, change]) =>
            change === "absent" &&
            folders(at).length > 0 &&
            [...files1.keys()].filter((each) => each.startsWith(`${folders(at)[0]}/`)).length === 1,
        ),
    ],
    [
      "e",
      [...(e ?? [])].some(
        ([at, change]) => change === "absent" && !files1.has(at) && !heldFolder(at),
      ) &&
        [...(e ?? [])].some(([, change]) => change !== "absent") &&
        [...asks.eAlone.changes].every(([at, change]) => change === "absent" && !files1.has(at)),
    ],
    [
      "f",
      [...(f?.values() ?? [])].some((each) => each !== "absent" && each.length === 0) &&
        [...(f?.values() ?? [])].some((each) => each !== "absent" && each.includes(0)) &&
        [...(f?.values() ?? [])].some((each) => each !== "absent" && textOf(each) === undefined),
    ],
    [
      "g",
      /\P{ASCII}/u.test(message) &&
        message.slice(0, -1).includes("\n") &&
        message.endsWith("\n") &&
        message.startsWith(" "),
    ],
    [
      "h",
      world.commits.some((each) =>
        [...each.ask.changes.keys()].some(
          (at) => at.includes(" ") && at.startsWith("-") && /\P{ASCII}/u.test(at),
        ),
      ),
    ],
    [
      "i",
      asks.noChange.some((each) => each.ask.changes.size === 0) &&
        asks.noChange.some((each) =>
          [...each.ask.changes].some(([at, change]) => {
            const held = files1.get(at)?.bytes;

            return (
              change !== "absent" &&
              held !== undefined &&
              held !== change &&
              held.join() === change.join()
            );
          }),
        ),
    ],
    [
      "j",
      branchIn(world.repository, branches.back) === world.c0 &&
        seeded(world.repository)
          ?.commits.find((each) => each.id === world.c1)
          ?.parents.includes(world.c0) === true &&
        asks.staleBack.on.parent === world.c1 &&
        branchIn(world.repository, branches.gone) === undefined &&
        asks.staleGone.on._tag === "OnBranch",
    ],
    [
      "k",
      asks.newFresh.on._tag === "NewBranch" &&
        branchIn(world.repository, asks.newFresh.on.branch) === undefined,
    ],
    [
      "l",
      asks.newExisting.some(
        (each) =>
          each.ask.on._tag === "NewBranch" &&
          branchIn(world.repository, each.ask.on.branch) === each.ask.on.parent,
      ) &&
        asks.newExisting.some((each) => {
          const at = branchIn(world.repository, each.ask.on.branch);

          return each.ask.on._tag === "NewBranch" && at !== undefined && at !== each.ask.on.parent;
        }),
    ],
    [
      "m",
      asks.inTheWay.some((each) => each.ask.on.branch.startsWith(`${each.other}/`)) &&
        asks.inTheWay.some((each) => each.other.startsWith(`${each.ask.on.branch}/`)) &&
        asks.inTheWay.every(
          (each) =>
            branchIn(world.repository, each.other) !== undefined &&
            branchIn(world.repository, each.ask.on.branch) === undefined,
        ) &&
        asks.inTheWay.some((each) => {
          const beside = (seeded(world.repository)?.branches ?? [])
            .map(([name]) => name)
            .filter((name) => name.startsWith(`${each.ask.on.branch}/`));

          // Two in the way, and UTF-16 order puts the other one first.
          return (
            beside.length === 2 && beside.some((name) => name !== each.other && name < each.other)
          );
        }),
    ],
    [
      "n",
      heldIn(world.fork, asks.unknownParent.on.parent) &&
        !heldIn(world.repository, asks.unknownParent.on.parent),
    ],
    [
      "o",
      branchIn(world.repository, branches.x) !== undefined &&
        branchIn(world.fork, branches.x) !== undefined &&
        branchIn(world.repository, branches.x) !== branchIn(world.fork, branches.x),
    ],
    [
      "p",
      heldFolder(paths.folder) &&
        asks.notAFile.filter((each) => each.holds === "folder").length === 2,
    ],
    [
      "q",
      files1.get(paths.link)?.mode === "120000" &&
        asks.notAFile.some((each) => each.ask.changes.has(paths.throughLink)) &&
        asks.notAFile.filter((each) => each.holds === "link").length === 3,
    ],
    [
      "r",
      files1.has(paths.doc) &&
        !files1.has(paths.pair) &&
        r?.get(paths.doc) === "absent" &&
        folders(paths.madeFolder).includes(paths.doc),
    ],
    [
      "s",
      ["NoSuchCommit", "NotAFile", "PathInTheWay", "NoChange"].every((fails) =>
        asks.twoRules.some((each) => each.fails === fails),
      ),
    ],
    [
      "t",
      ["HostUnavailable", "HostRefused", "HostUnreadable"].every((tag) =>
        world.troubles.some((each) => each._tag === tag),
      ),
    ],
    ["u", world.unclear.includes(true) && world.unclear.includes(false)],
    [
      "w",
      everyPath.every((each) => each.includes(mark)) &&
        message.includes(mark) &&
        [contents.main, contents.nul, contents.notUtf8].every(
          (each) =>
            [...each.subarray(0, encoder.encode(mark).length)].join() ===
            [...encoder.encode(mark)].join(),
        ),
    ],
  ];

  return classes.flatMap(([id, yes]) => (yes ? [id] : [])).join("");
};

/** What `reachedCommits` must give for every world. */
export const COMMIT_REACHED = "abcdefghijklmnopqrstuw";

// ---------------------------------------------------------------------------------------------------------
// What a span may never hold (w)
// ---------------------------------------------------------------------------------------------------------

/** Bytes in base64, padded and not, in its URL form and in hex: a span that holds bytes or text that way shows one of them. */
const encodedForms = (bytes: Uint8Array): ReadonlyArray<string> => {
  const padded = Base64.encode(bytes);

  return bytes.length === 0
    ? []
    : [padded, padded.replace(/=+$/u, ""), Base64Url.encode(bytes), Hex.encode(bytes)];
};

/**
 * Every form in which a path, the message or a content of a world could leak into a span: the mark as text, in JSON and as byte numbers
 * (`String([...bytes])` of anything that holds it), and each path, message and content whole in base64 and hex.
 */
export const leakForms = (world: CommitWorld): ReadonlyArray<string> => {
  const mark = encoder.encode(world.mark);
  const texts = [...Object.values(world.paths), ...world.files1.keys(), world.message];

  return [
    world.mark,
    JSON.stringify(world.mark).slice(1, -1),
    [...mark].join(","),
    ...texts.flatMap((each) => encodedForms(encoder.encode(each))),
    ...Object.values(world.contents).flatMap(encodedForms),
  ];
};

// ---------------------------------------------------------------------------------------------------------
// Asks the Schema refuses (v)
// ---------------------------------------------------------------------------------------------------------

/** An ask as its encoded value, so a law can break it one way at a time. */
export const encodedAsk = (ask: HostCommit.HostCommit) =>
  Schema.encodeSync(HostCommit.HostCommit)(ask);

/** Encoded asks the Schema refuses, each by one fault. */
export const refusedAsks = (
  world: CommitWorld,
): ReadonlyArray<readonly [label: string, input: unknown]> => {
  const good = encodedAsk(world.asks.a);
  const bytes = world.contents.main;

  return [
    ["an empty message", { ...good, message: "" }],
    ["a NUL in the message", { ...good, message: `${world.message}\0` }],
    ["a lone high surrogate in the message", { ...good, message: `${world.message}\uD83D` }],
    ["a lone low surrogate in the message", { ...good, message: `\uDE00${world.message}` }],
    ["a pair of surrogates the wrong way round", { ...good, message: `\uDE00\uD83D` }],
    ["a key that is no git path: .git/x", { ...good, changes: new Map([[".git/x", bytes]]) }],
    [
      "a key that is no git path: a//b",
      { ...good, changes: new Map([[`a${world.mark}//b`, bytes]]) },
    ],
    [
      "a change that is neither bytes nor absent",
      { ...good, changes: new Map([[world.paths.doc, "gone"]]) },
    ],
    ["a branch with no parent", { ...good, on: { _tag: "OnBranch", branch: world.branches.x } }],
  ];
};

export const REFUSED_ASK_CLASSES = [
  "an empty message",
  "a NUL in the message",
  "a lone high surrogate in the message",
  "a lone low surrogate in the message",
  "a pair of surrogates the wrong way round",
  "a key that is no git path: .git/x",
  "a key that is no git path: a//b",
  "a change that is neither bytes nor absent",
  "a branch with no parent",
] as const;

// ---------------------------------------------------------------------------------------------------------
// A stand-in adapter for the core's own law
// ---------------------------------------------------------------------------------------------------------

/** What a stand-in's writes were handed. */
export interface Calls {
  readonly asks: Array<HostCommit.HostCommit>;
}

/** An adapter's commit function that answers `answer` every time, and keeps each ask it was handed. */
export const countingCommits =
  (
    answer: Effect.Effect<CommitId, HostCommit.Failure | Errors.HostUnreadable | Errors.WriteError>,
    calls: Calls,
  ): Adapter<"commit"> =>
  (ask) =>
    Effect.suspend(() => {
      calls.asks.push(ask);

      return answer;
    });
