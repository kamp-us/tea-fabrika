// The change scenes of the local host's laws, (c) to (g) of the plan's Generators section: one base commit in a repository and its fork,
// a source branch drawn from wide and nested names, one to three ordered commits with drawn edits (the settings file missing, a folder
// and a link where a file is expected among them), unicode titles and descriptions, draft or not, accounts, and a schedule of moves.
// Every class is read off the drawn world by `reachedChanges`, so a class dropped from the generator fails the law that names it.
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Path } from "@kalfa/git/Tree";
import { Arbitrary, Schema } from "effect";

import { accountId, between, path as repositoryPath } from "../CodeHost.test-support.ts";
import { HostAccount } from "../HostAccount.ts";
import type { File, Seed } from "../HostCommit.test-support.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";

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
const HEX = [..."0123456789abcdef"];
/** Past ASCII inside the Basic Multilingual Plane, and outside it. */
const WIDE = ["é", "ɐ", "设", "ｚ", "\u{1F600}"];
/** What JSON and SQL text must keep: a quote, a backslash, a line break, a tab, a NUL. */
const TRICKY = ['"', "\\", "\n", "\t", "\0", "'"];

/** The kinds of a drawn edit: a new file, the README replaced, and the settings file added where none is. */
export const EDITS = ["new file", "replace", "settings"] as const;

/**
 * The moves of a schedule (d): a host commit, a person's move to a known commit, a delete, a read, a read paused between its two reads
 * while the host commits twice, and a host commit whose own catch-up is paused while a person moves the branch and a read records it.
 */
const MOVES = ["commit", "outside", "delete", "read", "stale", "stale commit"] as const;

type Move = (typeof MOVES)[number];

interface ChangeScene {
  readonly parts: readonly [string, string];
  readonly branch: string;
  readonly nested: boolean;
  readonly title: string;
  readonly description: string;
  readonly draft: boolean;
  readonly edits: ReadonlyArray<(typeof EDITS)[number]>;
  readonly noise: ReadonlyArray<number>;
  readonly hexes: readonly [string, string, string];
  readonly reviewer: number;
  readonly moves: ReadonlyArray<readonly [Move, number]>;
}

/** One drawn change scene. */
export const changeScene: Arbitrary.Arbitrary<ChangeScene> = Arbitrary.all({
  parts: Arbitrary.all([text(LOWER, 1, 6), text([...LOWER, ...WIDE], 1, 6)]),
  branch: text([...LOWER, "-", "_", ...WIDE], 0, 6),
  nested: Arbitrary.schema(Schema.Boolean),
  title: text([...LOWER, " ", ...WIDE, ...TRICKY], 0, 12),
  description: text([...LOWER, " ", ...WIDE, ...TRICKY], 0, 24),
  draft: Arbitrary.schema(Schema.Boolean),
  edits: Arbitrary.array(pick(EDITS), { minLength: 1, maxLength: 3 }),
  noise: Arbitrary.array(between(0, 255), { minLength: 0, maxLength: 6 }),
  hexes: Arbitrary.all([text(HEX, 39, 39), text(HEX, 39, 39), text(HEX, 39, 39)]),
  reviewer: between(1_000, 1_000_000),
  moves: Arbitrary.array(Arbitrary.all([pick(MOVES), between(0, 1_000)]), {
    minLength: 3,
    maxLength: 10,
  }),
});

const filePath = (value: string): Path => Schema.decodeUnknownSync(Path)(value);
const commitId = (value: string): CommitId => Schema.decodeUnknownSync(CommitId)(value);
const branchName = (value: string): Ref.BranchName =>
  Schema.decodeUnknownSync(Ref.BranchName)(value);

const encoder = new TextEncoder();
const file = (mode: File["mode"], value: string): File => ({ mode, bytes: encoder.encode(value) });

export interface ChangeWorld {
  readonly scene: ChangeScene;
  readonly seed: Seed;
  /** The repository changes are opened in, and its fork, which holds the base and a branch of the source's name. */
  readonly repository: RepositoryPath;
  readonly fork: RepositoryPath;
  /** The base commit, in both; a commit of the repository that no change holds. */
  readonly base: CommitId;
  readonly stray: CommitId;
  /** A commit no repository holds. */
  readonly absent: CommitId;
  readonly target: Ref.BranchName;
  /** The source of the change a law opens, and others beside it, none in another's way. */
  readonly source: Ref.BranchName;
  readonly second: Ref.BranchName;
  readonly racers: readonly [Ref.BranchName, Ref.BranchName, Ref.BranchName];
  readonly missing: Ref.BranchName;
  readonly paths: {
    readonly readme: Path;
    /** The settings file: no file is there in the base. */
    readonly settings: Path;
    /** A folder where a file is expected. */
    readonly folder: Path;
    /** A link where a file is expected. */
    readonly link: Path;
    /** A file that is not there, for `"absent"` alone. */
    readonly nothing: Path;
  };
  /** The edit of the n-th commit of a change: one change, never the parent's own bytes. */
  readonly edit: (n: number, kind: (typeof EDITS)[number]) => ReadonlyMap<Path, Uint8Array>;
  readonly reviewer: HostAccount;
  readonly title: string;
  readonly description: string;
}

/** The world of a change scene. */
export const changeWorld = (drawn: ChangeScene): ChangeWorld => {
  const [first, second] = drawn.parts;
  const repository = repositoryPath(`Ab${first}/${second}`);
  const fork = repositoryPath(`Ab${first}x/${second}`);
  const base = commitId(`a${drawn.hexes[0]}`);
  const stray = commitId(`b${drawn.hexes[1]}`);
  const absent = commitId(`c${drawn.hexes[2]}`);
  const word = `b${drawn.branch}`;
  const source = branchName(drawn.nested ? `fabrikalfa/7/${word}/help` : `fabrikalfa/7-${word}`);
  const paths = {
    readme: filePath("README.md"),
    settings: filePath(".kalfa/kalfa.toml"),
    folder: filePath("config/settings.toml"),
    link: filePath("config/link.toml"),
    nothing: filePath(".kalfa/other.toml"),
  };
  const files: ReadonlyMap<Path, File> = new Map([
    [paths.readme, file("100644", "readme\n")],
    [filePath("config/settings.toml/main.toml"), file("100644", "a = 1\n")],
    [paths.link, file("120000", "settings.toml/main.toml")],
  ]);
  const noise = drawn.noise.join(",");

  return {
    scene: drawn,
    repository,
    fork,
    base,
    stray,
    absent,
    target: branchName("main"),
    source,
    second: branchName(`${source}-second`),
    racers: [
      branchName(`${source}-race`),
      branchName(`${source}-left`),
      branchName(`${source}-right`),
    ],
    missing: branchName(`${source}-missing`),
    paths,
    edit: (n, kind) =>
      new Map([
        [
          kind === "new file"
            ? filePath(`notes/${n} ${WIDE[n % WIDE.length]}.md`)
            : kind === "replace"
              ? paths.readme
              : paths.settings,
          encoder.encode(`edit ${n} ${kind} ${noise}\n`),
        ],
      ]),
    reviewer: new HostAccount({ id: accountId(drawn.reviewer), name: `ada ${drawn.branch}` }),
    title: drawn.title,
    description: drawn.description,
    seed: {
      repositories: [
        {
          repository,
          commits: [
            { id: base, parents: [], message: "base\n", files },
            {
              id: stray,
              parents: [base],
              message: "stray\n",
              files: new Map([...files, [filePath("stray.md"), file("100644", "stray\n")]]),
            },
          ],
          branches: [
            [branchName("main"), base],
            [branchName("stray"), stray],
          ],
        },
        {
          repository: fork,
          commits: [{ id: base, parents: [], message: "base\n", files }],
          branches: [
            [branchName("main"), base],
            [source, base],
          ],
        },
      ],
    },
  };
};

/** The classes of the plan's Generators section (c) and (d) a world reaches, read off the world. */
export const reachedChanges = (world: ChangeWorld): string => {
  const held = world.seed.repositories[0]?.commits[0]?.files ?? new Map<Path, File>();
  const inFolder = (at: Path) => [...held.keys()].some((each) => each.startsWith(`${at}/`));
  const classes: ReadonlyArray<readonly [string, boolean]> = [
    ["settings missing", !held.has(world.paths.settings) && !inFolder(world.paths.settings)],
    ["a folder at the path", inFolder(world.paths.folder) && !held.has(world.paths.folder)],
    ["a link at the path", held.get(world.paths.link)?.mode === "120000"],
    ["absent on nothing", !held.has(world.paths.nothing) && !inFolder(world.paths.nothing)],
    ["one to three commits", world.scene.edits.length >= 1 && world.scene.edits.length <= 3],
    ["a fork beside", world.seed.repositories.some((each) => each.repository === world.fork)],
    ["a stray commit", world.stray !== world.base],
    ["moves", world.scene.moves.length >= 3],
  ];

  return classes.flatMap(([name, yes]) => (yes ? [] : [name])).join(", ");
};
