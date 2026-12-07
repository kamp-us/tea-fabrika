import { runsFor } from "@kampus/vitest";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { workflowReaders } from "./folders.test-support.ts";
import { heads, missing, type Rule } from "./folders.ts";

// Today's CI, serving both versions. Covers folders.ts (ticket 3503): the first folders a glob names, and which of them
// git tracks no path under. Tools take a glob that matches nothing without a word, so after a folder moves, this is
// what finds the rules still naming the old place. A world is a set of tracked folders and a set of gone ones; every
// gone folder has a look-alike sibling that is tracked (`<name>alfa`), the way `fabrikalfa` stands beside `fabrika`.
// Each draw is one glob built from a class whose heads are known, then asked of the real code. Each plant was run once
// on folders.ts and undone, and is named in the commit body.

const RUNS = runsFor({ fast: 200, full: 1000 });

const Name = fc.stringMatching(/^[a-z][a-z0-9-]{0,7}$/);

/** A glob's first folders as the generator knows them, each with whether git tracks it. */
type Head = { readonly head: string; readonly tracked: boolean };

type Kind = "a" | "b" | "c" | "d" | "e" | "g" | "h";

type Glob = { readonly kind: Kind; readonly glob: string; readonly heads: ReadonlyArray<Head> };

type World = {
  readonly live: ReadonlyArray<string>;
  readonly dead: ReadonlyArray<string>;
  /** What `git ls-files` would print: a file under each live folder, a look-alike sibling of each gone one, and a top-level file for each live name. */
  readonly tracked: ReadonlyArray<string>;
};

const world = (live: ReadonlyArray<string>, dead: ReadonlyArray<string>): World => ({
  live,
  dead,
  tracked: [
    ...live.flatMap((name) => [`${name}/src/file.ts`, `${name}.config.ts`]),
    ...dead.map((name) => `${name}alfa/src/file.ts`),
  ],
});

/** Two lists of names with no name in both, and no gone name whose look-alike is also a name in play. */
const Worlds: fc.Arbitrary<World> = fc
  .record({
    live: fc.uniqueArray(Name, { minLength: 1, maxLength: 4 }),
    dead: fc.uniqueArray(Name, { minLength: 1, maxLength: 4 }),
  })
  .filter(({ live, dead }) => {
    const names = new Set([...live, ...dead]);

    return names.size === live.length + dead.length && dead.every((name) => !names.has(`${name}alfa`));
  })
  .map(({ live, dead }) => world(live, dead));

/** What may follow a first folder: nothing, a wildcard, or a later segment that names another folder. */
const Rest = (names: ReadonlyArray<string>): fc.Arbitrary<string> =>
  fc.oneof(
    fc.constant(""),
    fc.constant("/**"),
    fc.constant("/src/*.test.ts"),
    fc.constantFrom(...names).map((name) => `/${name}/**`),
  );

const head = (name: string, state: World): Head => ({ head: name, tracked: state.live.includes(name) });

/** A list member and the folders it names: a name, a name with a path, a name with a nested list, or a list in a list. */
type Member = { readonly text: string; readonly names: ReadonlyArray<string> };

const Member = (name: string, other: string): fc.Arbitrary<Member> =>
  fc.constantFrom<Member>(
    { text: name, names: [name] },
    { text: `${name}/sub/**`, names: [name] },
    { text: `${name}/{x,y}/z`, names: [name] },
    { text: `{${name},${other}}`, names: [name, other] },
  );

const Globs = (state: World): fc.Arbitrary<Glob> => {
  const names = [...state.live, ...state.dead];
  const Top = fc.constantFrom(...names);

  return fc.oneof(
    // (a) a plain path
    fc
      .tuple(Top, Rest(names))
      .map(([name, rest]): Glob => ({ kind: "a", glob: `${name}${rest}`, heads: [head(name, state)] })),
    // (b) a brace list in the first segment, members live or gone, each a name, a path, a nested list or a list in a
    // list; two members may share a folder, which the glob then names once
    fc.array(fc.tuple(Top, Top), { minLength: 2, maxLength: 4 }).chain((pairs) =>
      fc
        .tuple(fc.tuple(...pairs.map(([name, other]) => Member(name, other))), Rest(names))
        .map(([members, rest]): Glob => ({
          kind: "b",
          glob: `{${members.map(({ text }) => text).join(",")}}${rest}`,
          heads: [...new Set(members.flatMap(({ names: named }) => named))].map((name) => head(name, state)),
        })),
    ),
    // (c) a glob-led or special entry: no head
    fc
      .tuple(Top, fc.constantFrom("**/", "*/", "*.", "**/*."))
      .map(([name, lead]): Glob => ({ kind: "c", glob: `${lead}${name}`, heads: [] })),
    fc.constantFrom("$TURBO_DEFAULT$", "**", "*", "!(a|b)/x").map((glob): Glob => ({ kind: "c", glob, heads: [] })),
    // (d) a negation
    fc
      .tuple(Top, Rest(names))
      .map(([name, rest]): Glob => ({ kind: "d", glob: `!${name}${rest}`, heads: [head(name, state)] })),
    // (e) an anchored path, as CODEOWNERS and .gitignore write it
    fc
      .tuple(Top, Rest(names))
      .map(([name, rest]): Glob => ({ kind: "e", glob: `/${name}${rest}`, heads: [head(name, state)] })),
    // (g) a top-level file: its head is the file, found among the tracked paths themselves
    Top.map((name): Glob => ({
      kind: "g",
      glob: `${name}.config.ts`,
      heads: [{ head: `${name}.config.ts`, tracked: state.live.includes(name) }],
    })),
    // (h) a brace list with exactly one gone member among live ones
    fc
      .tuple(
        fc.constantFrom(...state.dead),
        fc.shuffledSubarray([...state.live], { minLength: 1, maxLength: Math.min(3, state.live.length) }),
      )
      .chain(([gone, kept]) => {
        const all = [gone, ...kept];

        return fc.shuffledSubarray(all, { minLength: all.length, maxLength: all.length });
      })
      .map((members): Glob => ({
        kind: "h",
        glob: `{${members.join(",")}}/**`,
        heads: members.map((name) => head(name, state)),
      })),
  );
};

/** One world and a list of rules, each a glob from one of the classes, and the file that holds it. */
const Draws = Worlds.chain((state) =>
  fc.record({
    state: fc.constant(state),
    rules: fc.array(fc.tuple(fc.constantFrom("a.json", "b.yaml", "CODEOWNERS"), Globs(state)), {
      minLength: 1,
      maxLength: 8,
    }),
  }),
);

const KINDS: ReadonlyArray<Kind> = ["a", "b", "c", "d", "e", "g", "h"];

it("heads: a glob's first folders are read from its first segment alone, or each member of its brace list, in every class", () => {
  const seen = new Set<Kind>();

  fc.assert(
    fc.property(Draws, ({ rules }) => {
      for (const [, { kind, glob, heads: expected }] of rules) {
        seen.add(kind);

        expect({ kind, glob, heads: heads(glob) }).toEqual({
          kind,
          glob,
          heads: expected.map(({ head: name }) => name),
        });
      }
    }),
    { seed: 3503, numRuns: RUNS },
  );

  expect([...seen].toSorted(), "every class is drawn").toEqual(KINDS);
});

it("missing: a rule is named once for each first folder git tracks no path under, whole name against whole name", () => {
  fc.assert(
    fc.property(Draws, ({ state, rules }) => {
      const given: ReadonlyArray<Rule> = rules.map(([file, { glob }]) => ({ file, glob }));
      const expected = rules.flatMap(([file, { glob, heads: found }]) =>
        found.filter(({ tracked }) => !tracked).map(({ head: name }) => ({ file, glob, head: name })),
      );

      expect(missing(given, state.tracked)).toEqual(expected);
    }),
    { seed: 3503, numRuns: RUNS },
  );
});

it("vector: the globs the repo's rule files hold today read as the folders they name", () => {
  const cases: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
    ["{kalfa,fabrika,scripts}/**/!(*integration*|*visual*).test.{ts,tsx}", ["kalfa", "fabrika", "scripts"]],
    [".github/ci/**/!(*integration*|*visual*).test.ts", [".github"]],
    ["{kalfa,fabrika/packages,fabrika/programs,fabrika/apps}/*/vitest.config.ts", ["kalfa", "fabrika"]],
    ["!/fabrika/apps/fabrika/fixtures/port-home/*/.alchemy/", ["fabrika"]],
    ["/frozen/packages/fabrika-design/tokens/", ["frozen"]],
    ["**/fixtures/**", []],
    ["$TURBO_DEFAULT$", []],
    ["stylelint.config.ts", ["stylelint.config.ts"]],
  ];

  for (const [glob, expected] of cases) {
    expect({ glob, heads: heads(glob) }).toEqual({ glob, heads: expected });
  }
});

type Form = { readonly where: string; readonly glob: string; readonly yaml: string };

/** A workflow naming `folder` the three ways one starts on or runs in a folder: `paths`, `paths-ignore`, `working-directory`. */
const forms = (folder: string): ReadonlyArray<Form> => [
  {
    where: "paths",
    glob: `${folder}/**`,
    yaml: `on:\n  pull_request:\n    paths:\n      - ${folder}/**\n`,
  },
  {
    where: "paths-ignore",
    glob: `${folder}/*.md`,
    yaml: `on:\n  push:\n    paths-ignore:\n      - ${folder}/*.md\n`,
  },
  {
    where: "working-directory",
    glob: `${folder}/app`,
    yaml: `jobs:\n  j:\n    steps:\n      - run: true\n        working-directory: ${folder}/app\n`,
  },
];

it("workflows: every workflow git tracks is read for the folders it names, and no other file under .github/workflows is", () => {
  fc.assert(
    fc.property(
      Name,
      Name,
      fc.constantFrom(...forms("x").keys()),
      fc.constantFrom("yaml", "yml"),
      (folder, file, form, ext) => {
        const workflow = `.github/workflows/${file}.${ext}`;
        const tracked = [
          workflow,
          `.github/workflows/${file}/nested.yaml`,
          `.github/workflows/${file}.md`,
          "README.md",
        ];
        const { glob, yaml } = forms(folder)[form] ?? { glob: "", yaml: "" };
        const read = (path: string): string => {
          if (path !== workflow) {
            throw new Error(`read ${path}, which is no workflow git tracks`);
          }

          return yaml;
        };
        const rules = Object.values(workflowReaders(read, tracked)).flatMap((reader) => reader.rules);

        expect(missing(rules, tracked)).toEqual([{ file: workflow, glob, head: folder }]);
      },
    ),
    { seed: 3503, numRuns: RUNS },
  );
});
