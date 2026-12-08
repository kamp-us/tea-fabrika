import { runsFor } from "@kampus/vitest";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { compiledFiles, workflowReaders } from "./folders.test-support.ts";
import { heads, missing, type Rule, unmatched, unreached } from "./folders.ts";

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

// Ticket 3505: a glob whose first folder is tracked can still match nothing, after a move inside that folder.

/** A tracked path: `<top>/<mid>/<name>.<ext>`. No name starts with `gone`, so a gone name is in no tracked path. */
type Path = { readonly top: string; readonly mid: string; readonly name: string; readonly ext: string };

const Live = Name.filter((name) => !name.startsWith("gone"));

const Paths: fc.Arbitrary<ReadonlyArray<Path>> = fc.uniqueArray(
  fc.record({ top: Live, mid: Live, name: Live, ext: fc.constantFrom("ts", "md", "json") }),
  { minLength: 1, maxLength: 20, selector: ({ top, mid, name, ext }) => `${top}/${mid}/${name}.${ext}` },
);

const full = ({ top, mid, name, ext }: Path): string => `${top}/${mid}/${name}.${ext}`;

/** Globs that match the tracked path: its own name, a wildcard over it, its folders, an anchored folder, a leading brace list whose members all match, a later one with one live member. */
const hits = (path: Path): ReadonlyArray<string> => [
  full(path),
  `${path.top}/**`,
  `${path.top}/${path.mid}/*.${path.ext}`,
  `${path.top}/*/${path.name}.${path.ext}`,
  `/${path.top}/${path.mid}/`,
  `{${path.top},${path.top}/${path.mid}}/**`,
  `${path.top}/{${path.mid},gone-mid}/**`,
  `${path.name}.${path.ext}`,
  `**/${path.mid}/**`,
];

/** Globs whose first folder is tracked and that match nothing: a gone folder, a gone file, a gone extension. */
const misses = (path: Path): ReadonlyArray<string> => [
  `${path.top}/gone-mid/**`,
  `${path.top}/${path.mid}/gone-name.${path.ext}`,
  `${path.top}/${path.mid}/*.gone`,
  `/${path.top}/gone-mid/`,
  `{${path.top}/gone-a,${path.top}/gone-b}/**`,
  `gone-name.${path.ext}`,
];

const Draw = Paths.chain((paths) =>
  fc.record({
    paths: fc.constant(paths),
    rules: fc.array(
      fc.record({
        path: fc.constantFrom(...paths),
        hit: fc.boolean(),
        negated: fc.boolean(),
        pick: fc.nat(),
        file: fc.constantFrom("a.json", "b.yaml", "CODEOWNERS"),
      }),
      { minLength: 1, maxLength: 8 },
    ),
  }),
);

it("unmatched: a rule is named when its whole glob matches no tracked file or folder, whether it is a negation or not", () => {
  fc.assert(
    fc.property(Draw, ({ paths, rules }) => {
      const drawn = rules.map(({ path, hit, negated, pick, file }) => {
        const globs = hit ? hits(path) : misses(path);
        const glob = `${negated ? "!" : ""}${globs[pick % globs.length]}`;

        return { rule: { file, glob }, hit };
      });

      expect(
        unmatched(
          drawn.map(({ rule }) => rule),
          paths.map(full),
        ),
      ).toEqual(drawn.filter(({ hit }) => !hit).map(({ rule }) => rule));
    }),
    { seed: 3505, numRuns: RUNS },
  );
});

/** A tracked tree and one rule whose leading brace list holds live and gone members, though the whole glob matches. */
const Braced = fc
  .record({
    top: Name,
    live: fc.uniqueArray(Name, { minLength: 1, maxLength: 3 }),
    gone: fc.uniqueArray(Name, { minLength: 0, maxLength: 3 }),
    after: fc.constantFrom("", "/**", "/x.ts"),
    negated: fc.boolean(),
    order: fc.nat(),
  })
  // A one-member list is no brace list to a glob matcher, so every draw holds two members or more.
  .filter(
    ({ live, gone }) =>
      live.length + gone.length >= 2 && new Set([...live, ...gone]).size === live.length + gone.length,
  );

it("unmatched: a brace member that matches no tracked path on its own is named though another member makes the whole glob match", () => {
  fc.assert(
    fc.property(Braced, ({ top, live, gone, after, negated, order }) => {
      const tracked = live.map((name) => `${top}/${name}/x.ts`);
      const all = [...live.map((name) => ({ name, dead: false })), ...gone.map((name) => ({ name, dead: true }))];
      // Rotate so a dead member may stand anywhere in the list, first or last.
      const turned = [...all.slice(order % all.length), ...all.slice(0, order % all.length)];
      const sign = negated ? "!" : "";
      const rule: Rule = {
        file: "a.json",
        glob: `${sign}{${turned.map(({ name }) => `${top}/${name}`).join(",")}}${after}`,
      };
      const firstGone = turned.find(({ dead }) => dead);

      expect(unmatched([rule], tracked)).toEqual(
        firstGone === undefined ? [] : [{ ...rule, glob: `${sign}${top}/${firstGone.name}${after}` }],
      );
    }),
    { seed: 3553, numRuns: RUNS },
  );
});

it("scenario: a glob that only a variable can resolve is no miss", () => {
  const rules: ReadonlyArray<Rule> = ["$TURBO_DEFAULT$", "${{ matrix.dir }}/x", "$TURBO_ROOT$/a/b.ts"].map((glob) => ({
    file: "turbo.json",
    glob,
  }));

  expect(unmatched(rules, ["a/b.ts"])).toEqual([]);
});

it("scenario: a glob is read case by case on every machine, as CI's Linux reads it", () => {
  const rules: ReadonlyArray<Rule> = [{ file: ".oxlintrc.json", glob: "app/**/*Test.ts" }];

  expect(unmatched(rules, ["app/src/x.test.ts"])).toEqual(rules);
  expect(unmatched(rules, ["app/src/xTest.ts"])).toEqual([]);
});

// Ticket 3535: a glob can match a tracked file and still reach no check, when no package's typecheck compiles that file.

type Reach = "a" | "b" | "c" | "d" | "f";

/** Globs by class: `reached` is whether some compiled source file (a `.d.ts` is none) matches. */
const reach = (
  folder: string,
): ReadonlyArray<{ readonly kind: Reach; readonly glob: string; readonly reached: boolean }> => [
  { kind: "a", glob: `${folder}/**/*.ts`, reached: true },
  { kind: "a", glob: `${folder}/src/main.ts`, reached: true },
  { kind: "a", glob: `${folder}/**/*.tsx`, reached: true },
  { kind: "a", glob: "**/*.test.ts", reached: true },
  { kind: "b", glob: `gone-${folder}/**`, reached: false },
  { kind: "b", glob: `${folder}/src/gone.ts`, reached: false },
  { kind: "b", glob: `${folder}/**/*.gone`, reached: false },
  { kind: "c", glob: `${folder}.config.ts`, reached: false },
  { kind: "d", glob: `${folder}/src/types.d.ts`, reached: false },
  { kind: "d", glob: `${folder}/**/*.d.ts`, reached: false },
  { kind: "f", glob: `${folder}/src/*Test.ts`, reached: false },
];

const Reaches = fc.uniqueArray(Live, { minLength: 1, maxLength: 4 }).chain((folders) =>
  fc.record({
    folders: fc.constant(folders),
    rules: fc.array(
      fc.tuple(fc.constantFrom(...folders), fc.nat(), fc.constantFrom("tsconfig.include", "tsconfig.exclude")),
      { minLength: 1, maxLength: 10 },
    ),
  }),
);

it("unreached: a rule is named when no compiled source file matches its glob, tracked or not, declaration or not, in every class", () => {
  fc.assert(
    fc.property(Reaches, ({ folders, rules }) => {
      // Each folder: compiled sources, a compiled declaration file and a tracked top-level file nobody compiles.
      const compiled = folders.flatMap((folder) => [
        `${folder}/src/main.ts`,
        `${folder}/src/view.tsx`,
        `${folder}/src/main.test.ts`,
        `${folder}/src/types.d.ts`,
      ]);
      const drawn = rules.map(([folder, pick, file]) => {
        const choices = reach(folder);
        const choice = choices[pick % choices.length] ?? { kind: "a" as const, glob: "", reached: true };

        return { rule: { file, glob: choice.glob }, kind: choice.kind, reached: choice.reached };
      });

      expect(
        unreached(
          drawn.map(({ rule }) => rule),
          compiled,
        ),
      ).toEqual(drawn.filter(({ reached }) => !reached).map(({ rule }) => rule));
    }),
    { seed: 3535, numRuns: RUNS },
  );
});

it("unreached: every class of rule is drawn", () => {
  const kinds = new Set(reach("x").map(({ kind }) => kind));

  expect([...kinds].toSorted()).toEqual(["a", "b", "c", "d", "f"]);
});

it("compiledFiles: a file the compiler lists that git does not track is no compiled file, whatever target the typecheck script names", () => {
  fc.assert(
    fc.property(
      Live,
      fc.uniqueArray(fc.record({ name: Live, tracked: fc.boolean() }), {
        minLength: 1,
        maxLength: 6,
        selector: ({ name }) => name,
      }),
      fc.constantFrom("tsc --noEmit -p .", "tsc --noEmit -p . && tsc --noEmit -p tsconfig.worker.json"),
      (folder, files, script) => {
        const manifest = `${folder}/package.json`;
        const listed = files.map(({ name }) => `./src/${name}.ts`);
        const tracked = [
          manifest,
          ...files.filter(({ tracked: kept }) => kept).map(({ name }) => `${folder}/src/${name}.ts`),
        ];
        const read = () => JSON.stringify({ scripts: { typecheck: script } });
        const showConfig = () => JSON.stringify({ files: listed });

        expect(compiledFiles("/repo", read, tracked, showConfig).toSorted()).toEqual(
          files
            .filter(({ tracked: kept }) => kept)
            .map(({ name }) => `${folder}/src/${name}.ts`)
            .toSorted(),
        );
      },
    ),
    { seed: 3535, numRuns: RUNS },
  );
});
