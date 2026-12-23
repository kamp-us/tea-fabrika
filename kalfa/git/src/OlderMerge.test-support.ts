// The merges that the laws of the older way are run on (I16 to I19): what each side can change (I16), the names a person's file can have (I17) and the
// shapes of history (I18), each a small closed set, and one repository opened twice, on a git that takes `--merge-base` and on one that does not.
// Real git runs in temp folders, so only an integration law imports this file.
import { expect } from "@effect/vitest";
import { Config, Effect, Option, Predicate, Result, Schema } from "effect";
import * as FileSystem from "effect/FileSystem";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as CommitId from "./CommitId.ts";
import {
  fastImport,
  git,
  importCommit,
  openRepository,
  pathSaying,
  underPath,
} from "./ProcessSeed.test-support.ts";
import * as Repository from "./Repository.ts";
import { settings } from "./RepositoryTest.test-support.ts";

type Entry = Parameters<typeof importCommit>[2][number];

/** What one path of a tree holds. */
type Held = Pick<Entry, "mode" | "content">;

/** A whole tree, by path. */
type Files = ReadonlyMap<string, Held>;

/** A change that one side makes to the base's files, on a copy of them. */
type Change = (files: Map<string, Held>) => void;

const encoder = new TextEncoder();

const commitIdFrom = (text: string): CommitId.CommitId =>
  Schema.decodeUnknownSync(CommitId.CommitId)(text);

const file = (content: string | Uint8Array, mode: Entry["mode"] = "100644"): Held => ({
  mode,
  content: Predicate.isString(content) ? encoder.encode(content) : content,
});

const link = (to: string): Held => file(to, "120000");

const submodule = (digit: string): Held => ({
  mode: "160000",
  content: { commit: digit.repeat(40) },
});

/** Twelve lines that hold the file's own word, so git's rename detection finds it again. `changed` ends one line in another way. */
const twelve = (word: string, changed?: readonly [line: number, end: string]): string =>
  Array.from(
    { length: 12 },
    (_, i) => `${word} line ${i + 1}${changed?.[0] === i + 1 ? changed[1] : ""}\n`,
  ).join("");

const BINARY = Uint8Array.from({ length: 1024 }, (_, i) => i % 256);

/** The files of the merge base in I16. */
export const BASE: Files = new Map([
  ["f", file(twelve("f"))],
  ["g", file(twelve("g"))],
  ["d/a", file(twelve("a"))],
  ["d/b", file(twelve("b"))],
  ["d/sub/c", file(twelve("c"))],
  ["bin", file(BINARY)],
  ["ln", link("f")],
  ["sm", submodule("1")],
]);

export const changed = (files: Files, change: Change): Files => {
  const copy = new Map(files);
  change(copy);

  return copy;
};

const put =
  (path: string, held: Held): Change =>
  (files) =>
    void files.set(path, held);

const drop =
  (path: string): Change =>
  (files) =>
    void files.delete(path);

/** Moves a file, or a folder with all it holds. */
const move =
  (from: string, to: string): Change =>
  (files) => {
    const before = [...files];

    for (const [path, held] of before) {
      if (path === from || path.startsWith(`${from}/`)) {
        files.delete(path);
        files.set(`${to}${path.slice(from.length)}`, held);
      }
    }
  };

const all =
  (...changes: ReadonlyArray<Change>): Change =>
  (files) => {
    for (const change of changes) {
      change(files);
    }
  };

/** The name of the merge driver that a tree's attributes ask for in I16. The law puts a command that fails under it. */
export const DRIVER = "named";

/** What one side can do to the base in I16: every one of these on ours meets every one on theirs. */
export const CHANGES: ReadonlyArray<readonly [label: string, change: Change]> = [
  ["nothing", () => undefined],
  ["edit the first line", put("f", file(twelve("f", [1, "!"])))],
  ["edit the first line another way", put("f", file(twelve("f", [1, "?"])))],
  ["edit the last line", put("f", file(twelve("f", [12, "!"])))],
  ["change the mode", put("f", file(twelve("f"), "100755"))],
  ["delete", drop("f")],
  ["rename", move("f", "h")],
  ["rename to another name", move("f", "k")],
  ["rename and edit", all(move("f", "h"), put("h", file(twelve("f", [12, "!"]))))],
  ["file to link", put("f", link("g"))],
  ["file to submodule", put("f", submodule("2"))],
  ["file to folder", all(drop("f"), put("f/x", file("x\n")))],
  ["a new file at a rename's target", put("h", file("new h\n"))],
  ["another new file there", put("h", file("other h\n"))],
  ["a new folder there", put("h/y", file("y\n"))],
  ["rename a folder", move("d", "e")],
  ["rename a folder to another name", move("d", "z")],
  ["a new file in the folder", put("d/new", file("n\n"))],
  ["rename a subfolder", move("d/sub", "d/other")],
  ["delete a folder", all(drop("d/a"), drop("d/b"), drop("d/sub/c"))],
  ["edit a binary file", put("bin", file(Uint8Array.from([...BINARY, 1])))],
  ["edit a binary file another way", put("bin", file(Uint8Array.from([...BINARY, 2])))],
  ["move a submodule", put("sm", submodule("3"))],
  ["move a submodule another way", put("sm", submodule("4"))],
  ["change a link", put("ln", link("g"))],
  ["delete a link", drop("ln")],
  [
    "a tree's attributes that merge by union, and an edit",
    all(put(".gitattributes", file("* merge=union\n")), put("f", file(twelve("f", [1, "%"])))),
  ],
  [
    "a tree's attributes that name a driver, and an edit",
    all(put(".gitattributes", file(`* merge=${DRIVER}\n`)), put("f", file(twelve("f", [1, "$"])))),
  ],
  ["empty the tree", (files) => files.clear()],
  ["swap two files", all(put("f", file(twelve("g"))), put("g", file(twelve("f"))))],
  ["a name with a line break", put("a\nb \u00e9", file("q\n"))],
];

// fast-import reads a path to the end of its line, so one with a line break is written in quotes. None here holds a quote or a backslash.
const written = (path: string): string =>
  path.includes("\n") ? `"${path.replaceAll("\n", "\\n")}"` : path;

/** Writes one commit for each tree, with no parent, so no two of them share a history. Gives their ids in order. */
export const commitTrees = (dir: string, name: string, trees: ReadonlyArray<Files>) =>
  Effect.map(
    fastImport(
      dir,
      Uint8Array.from(
        trees.flatMap((files, i) => [
          ...importCommit(
            i + 1,
            `refs/seed/${name}/${i}`,
            [...files].map(([path, held]) => ({ ...held, path: encoder.encode(written(path)) })),
          ),
        ]),
      ),
    ),
    (ids) => ids.map(commitIdFrom),
  );

/** One merge that a law asks for, and what the law calls it. */
interface Merge {
  readonly label: string;
  readonly mergeBase: CommitId.CommitId;
  readonly ours: CommitId.CommitId;
  readonly theirs: CommitId.CommitId;
}

// ---- I17: what a person's file can be called -------------------------------------------------------------------------------------------------------

/** The names a person's file can have that hold an id, each as the paths it takes. Git moves a file at `f` to `f~<id>`, or to `f~<id>_0` when that is taken. */
const NAMES: ReadonlyArray<readonly [label: string, paths: (id: string) => ReadonlyArray<string>]> =
  [
    ["f~<id>", (id) => [`f~${id}`]],
    ["f~<id>_0 beside f~<id>", (id) => [`f~${id}`, `f~${id}_0`]],
    ["~<id>", (id) => [`~${id}`]],
    ["a longer name that holds one", (id) => [`notes f~${id}.md`]],
    ["another file's name before it", (id) => [`g~${id}`]],
    ["a folder with that name", (id) => [`f~${id}/x`]],
  ];

/** How the two sides meet at `f`: what the side that changed it did, and what the other did. */
const MEETINGS: ReadonlyArray<readonly [label: string, one: Change, other: Change]> = [
  [
    "file against folder",
    put("f", file(twelve("f", [1, "!"]))),
    all(drop("f"), put("f/x", file("x\n"))),
  ],
  ["file against link", put("f", file(twelve("f", [1, "!"]))), put("f", link("g"))],
  ["file against submodule", put("f", file(twelve("f", [1, "!"]))), put("f", submodule("2"))],
  [
    "edit against edit",
    put("f", file(twelve("f", [1, "!"]))),
    put("f", file(twelve("f", [1, "?"]))),
  ],
  ["edit against delete", put("f", file(twelve("f", [1, "!"]))), drop("f")],
  ["edit against nothing", put("f", file(twelve("f", [1, "!"]))), () => undefined],
];

const SIDES = ["ours", "theirs"] as const;

const NAMED = ["ours", "theirs", "the base", "no commit"] as const;

const HOLDERS = [["ours"], ["theirs"], ["ours", "theirs"]] as const;

/** An id of forty digits that no commit has. */
const NO_COMMIT = "7".repeat(40);

/**
 * Every merge of I17, over a repository it fills. An id cannot stand in a tree of its own commit, since the id is a hash over that name: those rows are
 * left out here. The sides are written in two steps, so a tree can hold the id of the other side.
 */
export const namedMerges = (dir: string) =>
  Effect.gen(function* () {
    const base: Files = new Map([
      ["f", file(twelve("f"))],
      ["g", file(twelve("g"))],
    ]);
    const [mergeBase] = yield* commitTrees(dir, "base", [base]);

    if (mergeBase === undefined) {
      return yield* Effect.die("fast-import gave no base");
    }

    const rows = MEETINGS.flatMap(([meeting, one, other]) =>
      SIDES.flatMap((changer) =>
        NAMES.flatMap(([name, paths]) =>
          NAMED.flatMap((id) =>
            HOLDERS.filter((holders) => !holders.some((holder) => holder === id)).map(
              (holders) => ({
                meeting,
                label: `${meeting}, ${changer} is the first, ${name} with the id of ${id}, held by ${holders.join(" and ")}`,
                id,
                paths,
                holds: (side: (typeof SIDES)[number]) => holders.some((holder) => holder === side),
                tree: (side: (typeof SIDES)[number]) =>
                  changed(base, side === changer ? one : other),
              }),
            ),
          ),
        ),
      ),
    );

    const holding = (row: (typeof rows)[number], side: (typeof SIDES)[number], id: string): Files =>
      row.holds(side)
        ? changed(row.tree(side), all(...row.paths(id).map((path) => put(path, file("mine\n")))))
        : row.tree(side);

    // First every side whose names are known: all but one that holds the other side's id.
    const known = (id: (typeof NAMED)[number]): string =>
      id === "the base" ? mergeBase : NO_COMMIT;
    const waits = (row: (typeof rows)[number], side: (typeof SIDES)[number]): boolean =>
      row.holds(side) && (row.id === "ours" || row.id === "theirs");

    const first = rows.flatMap((row) =>
      SIDES.filter((side) => !waits(row, side)).map((side) => ({ row, side })),
    );
    const ids = new Map(
      (yield* commitTrees(
        dir,
        "first",
        first.map(({ row, side }) => holding(row, side, known(row.id))),
      )).map((id, i) => [`${first[i]?.side} ${first[i]?.row.label}`, id]),
    );

    const second = rows.flatMap((row) =>
      SIDES.filter((side) => waits(row, side)).map((side) => ({ row, side })),
    );
    const others = yield* commitTrees(
      dir,
      "second",
      second.map(({ row, side }) =>
        holding(row, side, ids.get(`${side === "ours" ? "theirs" : "ours"} ${row.label}`) ?? ""),
      ),
    );

    for (const [i, { row, side }] of second.entries()) {
      ids.set(`${side} ${row.label}`, commitIdFrom(others[i] ?? ""));
    }

    return rows.map((row) => ({
      meeting: row.meeting,
      label: row.label,
      mergeBase,
      ours: commitIdFrom(ids.get(`ours ${row.label}`) ?? ""),
      theirs: commitIdFrom(ids.get(`theirs ${row.label}`) ?? ""),
    }));
  });

export const MEETING_LABELS = MEETINGS.map(([label]) => label);

// ---- I18: the shapes of history ----------------------------------------------------------------------------------------------------------------------

/** The parent of a commit whose own past the repository lacks. */
const MISSING = "8".repeat(40);

type Making = (
  tree: "base" | "ours" | "theirs",
  parents?: ReadonlyArray<CommitId.CommitId>,
) => Effect.Effect<CommitId.CommitId, never, ChildProcessSpawner.ChildProcessSpawner>;

type Shape = (
  make: Making,
) => Effect.Effect<Omit<Merge, "label">, never, ChildProcessSpawner.ChildProcessSpawner>;

/** Where the merge base and the two sides lie. `make` writes a commit with the tree and the date of the one it names, and with no parent it starts a history. */
const SHAPES: ReadonlyArray<readonly [label: string, shape: Shape]> = [
  [
    "both sides are children of the base",
    Effect.fnUntraced(function* (make) {
      const mergeBase = yield* make("base");

      return {
        mergeBase,
        ours: yield* make("ours", [mergeBase]),
        theirs: yield* make("theirs", [mergeBase]),
      };
    }),
  ],
  [
    "ours is the base",
    Effect.fnUntraced(function* (make) {
      const mergeBase = yield* make("base");

      return { mergeBase, ours: mergeBase, theirs: yield* make("theirs", [mergeBase]) };
    }),
  ],
  [
    "theirs is the base",
    Effect.fnUntraced(function* (make) {
      const mergeBase = yield* make("base");

      return { mergeBase, ours: yield* make("ours", [mergeBase]), theirs: mergeBase };
    }),
  ],
  [
    "all are one commit",
    Effect.fnUntraced(function* (make) {
      const mergeBase = yield* make("base");

      return { mergeBase, ours: mergeBase, theirs: mergeBase };
    }),
  ],
  [
    "both sides are one commit",
    Effect.fnUntraced(function* (make) {
      const mergeBase = yield* make("base");
      const ours = yield* make("ours", [mergeBase]);

      return { mergeBase, ours, theirs: ours };
    }),
  ],
  [
    "the base descends from ours",
    Effect.fnUntraced(function* (make) {
      const ours = yield* make("ours");

      return { mergeBase: yield* make("base", [ours]), ours, theirs: yield* make("theirs") };
    }),
  ],
  [
    "the base descends from theirs",
    Effect.fnUntraced(function* (make) {
      const theirs = yield* make("theirs");

      return { mergeBase: yield* make("base", [theirs]), ours: yield* make("ours"), theirs };
    }),
  ],
  [
    "the base descends from both",
    Effect.fnUntraced(function* (make) {
      const ours = yield* make("ours");
      const theirs = yield* make("theirs");

      return { mergeBase: yield* make("base", [ours, theirs]), ours, theirs };
    }),
  ],
  [
    "ours descends from theirs",
    Effect.fnUntraced(function* (make) {
      const mergeBase = yield* make("base");
      const theirs = yield* make("theirs", [mergeBase]);

      return { mergeBase, ours: yield* make("ours", [theirs]), theirs };
    }),
  ],
  [
    "theirs descends from ours",
    Effect.fnUntraced(function* (make) {
      const mergeBase = yield* make("base");
      const ours = yield* make("ours", [mergeBase]);

      return { mergeBase, ours, theirs: yield* make("theirs", [ours]) };
    }),
  ],
  [
    "criss-cross",
    Effect.fnUntraced(function* (make) {
      const mergeBase = yield* make("base");
      const one = yield* make("ours", [mergeBase]);
      const other = yield* make("theirs", [mergeBase]);

      return {
        mergeBase,
        ours: yield* make("ours", [one, other]),
        theirs: yield* make("theirs", [other, one]),
      };
    }),
  ],
  [
    "no shared history",
    Effect.fnUntraced(function* (make) {
      return {
        mergeBase: yield* make("base"),
        ours: yield* make("ours"),
        theirs: yield* make("theirs"),
      };
    }),
  ],
];

/** When the base was written, beside ours at 10 and theirs at 20: git walks a history by its dates. */
const DATES = [
  ["before the sides", 5],
  ["between the sides", 15],
  ["after the sides", 25],
] as const;

/** Every shape, date and outcome of I18, over a repository it fills. With `missing`, each commit that starts a history names a parent the repository lacks. */
export const shapedMerges = (dir: string, missing: boolean) =>
  Effect.gen(function* () {
    const base: Files = new Map([
      ["f", file(twelve("f"))],
      ["g", file(twelve("g"))],
    ]);

    const trees = (yield* git(dir, [
      "rev-parse",
      ...(yield* commitTrees(dir, `shapes-${missing}`, [
        base,
        changed(base, put("f", file(twelve("f", [1, "!"])))),
        changed(base, put("f", file(twelve("f", [12, "!"])))),
        changed(base, put("f", file(twelve("f", [1, "?"])))),
      ])).map((id) => `${id}^{tree}`),
    ]))
      .trim()
      .split("\n");

    const rows = SHAPES.flatMap(([shape, build]) =>
      DATES.flatMap(([when, date]) =>
        (["clean", "conflict"] as const).map((outcome) => ({
          shape,
          build,
          outcome,
          date,
          label: `${shape}, the base dated ${when}, a ${outcome} merge`,
        })),
      ),
    );

    return yield* Effect.forEach(
      rows,
      Effect.fnUntraced(function* ({ shape, build, outcome, date, label }) {
        const kinds = {
          base: [trees[0], date],
          ours: [trees[1], 10],
          theirs: [trees[outcome === "clean" ? 2 : 3], 20],
        } as const;

        const make: Making = (kind, parents = []) => {
          const [tree, at] = kinds[kind];
          const above = parents.length === 0 && missing ? [MISSING] : parents;
          const person = `Ada <ada@example.test> ${1_700_000_000 + at} +0000`;

          return Effect.map(
            git(
              dir,
              ["hash-object", "-t", "commit", "-w", "--stdin"],
              encoder.encode(
                `tree ${tree}\n${above.map((id) => `parent ${id}\n`).join("")}author ${person}\ncommitter ${person}\n\n${label}, ${kind}\n`,
              ),
            ),
            (printed) => commitIdFrom(printed.trim()),
          );
        };

        return { shape, outcome, label, ...(yield* build(make)) };
      }),
      { concurrency: 8 },
    );
  });

// ---- One repository on two gits ----------------------------------------------------------------------------------------------------------------------

/** The version of the git on a `PATH`, as numbers. */
const versionOn = (dir: string, path: string) =>
  Effect.map(underPath(path)(git(dir, ["version"])), (text) => {
    const [, major, minor] = /^git version (\d+)\.(\d+)/.exec(text) ?? [];

    return { major: Number(major), minor: Number(minor) };
  });

const takesMergeBase = ({ major, minor }: { readonly major: number; readonly minor: number }) =>
  major > 2 || (major === 2 && minor >= 40);

/** One `merge-tree` that the older side ran. */
interface Ran {
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, unknown>>;
}

/** The process spawner, with each `merge-tree` written down, and each command that names no start folder started in `start`, as from a process that runs there. */
const watched = (
  real: ChildProcessSpawner.ChildProcessSpawner["Service"],
  ran: Array<Ran>,
  start: string | undefined,
) =>
  ChildProcessSpawner.make((command) => {
    if (!ChildProcess.isStandardCommand(command)) {
      return real.spawn(command);
    }

    const args = command.args.map(String);

    if (args.includes("merge-tree")) {
      ran.push({ args, env: { ...command.options.env } });
    }

    return real.spawn(
      ChildProcess.make(command.command, command.args, {
        ...command.options,
        ...(command.options.cwd === undefined && start !== undefined ? { cwd: start } : {}),
      }),
    );
  });

/**
 * The repository at `dir`, opened on two gits: `flagged` on one that takes `--merge-base`, the answer every other is held to, and `older` on one below 2.40.
 *
 * The first is the git on `KALFA_REFERENCE_PATH`, or else on `PATH`, and it must be 2.40 or newer, so a run on a real old git never compares the older way with
 * itself. The second is the git on `PATH` when that is older, and else the same git, that says it is 2.39.3 and refuses the flag.
 */
export const onTwoGits = (
  dir: string,
  start?: string,
  limits: Parameters<typeof settings>[0] = {},
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const path = yield* Config.String("PATH");
    const named = yield* Config.option(Config.String("KALFA_REFERENCE_PATH"));
    const reference = Option.getOrElse(named, () => path);
    const newer = yield* versionOn(dir, reference);
    expect(
      takesMergeBase(newer),
      `the git that says what is right is ${newer.major}.${newer.minor}: it must be 2.40 or newer, so name one with KALFA_REFERENCE_PATH`,
    ).toBe(true);

    const old = takesMergeBase(yield* versionOn(dir, path)) ? yield* pathSaying("2.39.3") : path;
    const ran: Array<Ran> = [];

    const openOn = (on: string, seen: Array<Ran>) =>
      underPath(on)(openRepository(dir, settings(limits))).pipe(
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          watched(spawner, seen, start),
        ),
      );

    return { flagged: yield* openOn(reference, []), older: yield* openOn(old, ran), ran };
  });

type TwoGits = Effect.Success<ReturnType<typeof onTwoGits>>;

const isConflict = Schema.is(Repository.Conflict);

/** The whole answer of a merge, as data: the tree's id, every path of the conflict, or the failure that is neither. */
const answerOf = (repo: Repository.Repository["Service"], { mergeBase, ours, theirs }: Merge) =>
  Effect.map(Effect.result(repo.mergeTrees({ mergeBase, ours, theirs })), (answer) => {
    if (Result.isSuccess(answer)) {
      return { tree: answer.success } as const;
    }

    return isConflict(answer.failure)
      ? ({ paths: answer.failure.paths } as const)
      : ({ failed: String(answer.failure), cause: JSON.stringify(answer.failure) } as const);
  });

type Answer = Effect.Success<ReturnType<typeof answerOf>>;

/** The refs and the commits a repository holds, and the names in its folder that a merge makes and must remove. */
const heldIn = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const objects = yield* git(dir, [
      "cat-file",
      "--batch-all-objects",
      "--batch-check=%(objecttype) %(objectname)",
    ]);

    return {
      refs: yield* git(dir, ["for-each-ref"]),
      commits: objects
        .split("\n")
        .filter((line) => line.startsWith("commit "))
        .toSorted(),
      folders: (yield* Effect.orDie(fs.readDirectory(dir))).filter((name) =>
        name.startsWith("kalfa-fetch-"),
      ),
    };
  });

/**
 * Asks both gits for every merge and holds the older way to the flag's answer, whole. It also holds that the older way ran for each, with no flag, and that
 * the repository has no new commit, no new ref and no folder left. Gives what the flag answered, by the merge's label.
 */
export const expectSame = (dir: string, gits: TwoGits, merges: ReadonlyArray<Merge>, place = "") =>
  Effect.gen(function* () {
    const before = yield* heldIn(dir);
    const from = gits.ran.length;

    const answers = yield* Effect.forEach(
      merges,
      (merge) =>
        Effect.gen(function* () {
          return {
            label: `${place}${merge.label}`,
            right: yield* answerOf(gits.flagged, merge),
            older: yield* answerOf(gits.older, merge),
          };
        }),
      { concurrency: 6 },
    );

    expect(
      answers.filter(({ right }) => "failed" in right).slice(0, 3),
      `${place}the newer git answers every merge`,
    ).toEqual([]);

    const wrong = answers.filter(
      ({ right, older }) => JSON.stringify(right) !== JSON.stringify(older),
    );
    expect(
      wrong.slice(0, 3),
      `${place}${wrong.length} of ${answers.length} merges answer another way without --merge-base`,
    ).toEqual([]);

    const ran = gits.ran.slice(from);
    expect(ran.length, `${place}each merge ran one merge-tree`).toBe(merges.length);
    expect(
      ran.filter(
        ({ args, env }) =>
          !Predicate.isString(env["GIT_GRAFT_FILE"]) ||
          args.some((word) => word.startsWith("--merge-base")),
      ),
      `${place}each ran the older way`,
    ).toEqual([]);

    expect(yield* heldIn(dir), `${place}no commit, no ref and no folder is new`).toEqual(before);

    return new Map<string, Answer>(answers.map(({ label, right }) => [label, right]));
  });
