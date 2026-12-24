// The rows of the project's own file that the build host, the queue process and the project all read (ticket 4192). Each law reads a whole
// file's text through the real reader. The expected rule is written out here, never taken from the code.
import { readFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Author, Check, HostAccount, RefRule, Review } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Path as File } from "@kalfa/git/Tree";
import { HumanId } from "@kalfa/identity";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Array as Arr,
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Result,
  Schema,
} from "effect";

import {
  checkHosts,
  checkRan,
  type ProjectRows,
  readRows,
  startable,
  targetOf,
} from "./LocalSettings.ts";
import {
  between,
  commands,
  lint,
  main,
  pick,
  repository,
  rows,
  rule,
} from "./QueueProcess.test-support.ts";

const disk = (text: string, home = "") =>
  Layer.merge(
    FileSystem.layerNoop({
      readFileString: (path) => Effect.succeed(path === "/p/.kalfa/kalfa.toml" ? text : home),
    }),
    Path.layer,
  );
const read = (text: string) => readRows("/p").pipe(Effect.provide(disk(text)));

const GOOD = {
  jobs: [
    "[ci.jobs]",
    "lint = { counts = true }",
    "tests = { counts = true }",
    "docs = { counts = false }",
  ],
  commands: [
    "[ci.local.commands]",
    'docs = ["pnpm", "docs"]',
    'lint = ["pnpm", "lint"]',
    'tests = ["pnpm", "test"]',
  ],
  main: ["[codehost.rules.main]", "qualified = [12, 14]", "needs = []"],
  accounts: [
    "[codehost.accounts]",
    'project = { id = 7, name = "kalfa" }',
    "people = [",
    ...[12, 13, 14, 16, 99].map(
      (id) => `  { id = ${id}, name = "n${id}", member = "human:m${id}" },`,
    ),
    "]",
  ],
};
const textOf = (parts: Partial<Record<keyof typeof GOOD | "more", readonly string[]>> = {}) =>
  Object.values({ ...GOOD, ...parts })
    .flat()
    .join("\n") + "\n";

const commit = CommitId.make("a".repeat(40));
const account = (id: number, kind: "person" | "bot") =>
  new HostAccount.HostAccount({ id: HostAccount.AccountId.make(id), name: "n" + id, kind });

// A11 of ticket 4442 too: an agent's approval alone changes no role brief.
// Plants: leave out the project file's own path; leave out the role briefs; take the file's needs in place of the CI one; count a job that does not count.
it.effect.prop(
  "F1: a branch's rule asks for the jobs that count and a listed person's review of every CI path, then what the file adds",
  {
    ci: pick([[], ["infra/**"], ["infra/**", "Dockerfile"]]),
    adds: Schema.Boolean,
    qualified: between(1, 3),
    path: pick([
      ".kalfa/kalfa.toml",
      ".kalfa/packs/fabrika/role-briefs/planner.md",
      ".kalfa/packs/fabrika/README.md",
      "fabrikalfa/app/.fabrikalfa/fabrikalfa.toml",
      ".github/workflows/check.yaml",
      "infra/a/b.ts",
      "docs/a.md",
      "src/kalfa.toml",
    ]),
  },
  ({ ci, adds, qualified, path }) =>
    Effect.gen(function* () {
      const ids = [12, 14, 16].slice(0, qualified);
      const need = { paths: ["docs/**"], approvals: 1, from: "any", person: false };
      const { required, rules } = yield* read(
        textOf({
          main: [
            "[codehost.rules.main]",
            `qualified = [${ids.join(", ")}]`,
            adds
              ? 'needs = [{ paths = ["docs/**"], approvals = 1, from = "any", person = false }]'
              : "needs = []",
            '[codehost.rules."release/1"]',
            "qualified = [99]",
            "needs = []",
          ],
          more: ["[delivery]", `ci = ${JSON.stringify(ci)}`],
        }),
      );
      expect(required).toEqual(["lint", "tests"]);
      expect([...rules.keys()]).toEqual(["main", "release/1"]);
      const rule = rules.get(Ref.BranchName.make("main"))!;
      expect(rule.checks).toEqual(["lint", "tests"]);
      expect(rule.needs[0]).toMatchObject({ approvals: 1, from: ids, person: true });
      expect(rule.needs.slice(1)).toEqual(adds ? [need] : []);
      expect(rules.get(Ref.BranchName.make("release/1"))!.needs[0]!.from).toEqual([99]);

      const lacks = (reviewer?: HostAccount.HostAccount) =>
        RefRule.missing({
          rule: Option.some(rule),
          ci: [],
          commit,
          author: new Author.Account({ account: account(7, "bot") }),
          reviews: new Review.ReviewList({
            reviews: reviewer ? [new Review.Approve({ reviewer, commit })] : [],
          }),
          checks: Check.CheckSet.from(
            ["lint", "tests"].map(
              (name) => new Check.Check({ name: Check.CheckName.make(name), state: "Passed" }),
            ),
          ),
          paths: Option.some([Schema.decodeUnknownSync(File)(path)]),
        }).length > 0;
      const isCi =
        !["docs/a.md", "src/kalfa.toml", ".kalfa/packs/fabrika/README.md"].includes(path) &&
        (path !== "infra/a/b.ts" || ci.length > 0);
      if (isCi) {
        expect(lacks(), path + " with no review").toBe(true);
        expect(lacks(account(13, "person")), "a person who is not listed").toBe(true);
        expect(lacks(account(12, "bot")), "a listed account that is no person").toBe(true);
        expect(lacks(account(12, "person")), "a listed person").toBe(false);
      } else expect(lacks()).toBe(adds && path === "docs/a.md");
    }),
  { arbitrary: { runs: runsFor({ fast: 60, full: 400 }) } },
);

// Plants: start with another default, or with none; take the default for a zero; read another group's key.
it.effect.prop(
  "F2: the turn budget is the file's own amount, also zero, and 30 dollars when nobody chose one",
  { dollars: between(0, 90), chosen: Schema.Boolean },
  ({ dollars, chosen }) =>
    Effect.gen(function* () {
      const more = chosen ? ["[turns]", `budget = ${dollars}`] : [];
      expect((yield* read(textOf({ more }))).budget).toBe(chosen ? dollars : 30);
    }),
  { arbitrary: { runs: runsFor({ fast: 20, full: 100 }) } },
);

const PROJECT = 'project = { id = 7, name = "kalfa" }';
const faultOf = (text: string) =>
  Effect.map(Effect.exit(read(text)), (exit) => {
    const error = Option.getOrUndefined(Exit.findErrorOption(exit));
    return error && { tag: error._tag, message: error.message };
  });

// Plants: skip the comparison of jobs and commands, one way and the other; give a forgotten key a default.
it.effect.each([
  { why: "no jobs", parts: { jobs: [] }, tag: "SettingsError", says: ["ci.jobs"] },
  {
    why: "no commands",
    parts: { commands: [] },
    tag: "SettingsError",
    says: ["ci.local.commands"],
  },
  { why: "no rules", parts: { main: [] }, tag: "SettingsError", says: ["codehost.rules"] },
  {
    why: "an empty table of rules",
    parts: { main: ["[codehost.rules]"] },
    tag: "SettingsError",
    says: ["codehost.rules"],
  },
  {
    why: "no needs",
    parts: { main: ["[codehost.rules.main]", "qualified = [1]"] },
    tag: "SettingsError",
    says: ["codehost.rules", "line 9"],
  },
  {
    why: "no qualified",
    parts: { main: ["[codehost.rules.main]", "needs = []"] },
    tag: "SettingsError",
    says: ["codehost.rules", "line 9"],
  },
  {
    why: "nobody qualified",
    parts: { main: ["[codehost.rules.main]", "qualified = []", "needs = []"] },
    tag: "SettingsError",
    says: ["codehost.rules"],
  },
  {
    why: "a misspelled key",
    parts: { main: [...GOOD.main, "need = []"] },
    tag: "SettingsError",
    says: ["codehost.rules", "line 12"],
  },
  {
    why: "a bad branch name",
    parts: { main: ['[codehost.rules."a..b"]', ...GOOD.main.slice(1)] },
    tag: "SettingsError",
    says: ["codehost.rules"],
  },
  {
    why: "no accounts",
    parts: { accounts: [] },
    tag: "SettingsError",
    says: ["codehost.accounts"],
  },
  ...[
    { why: "no account of the project's", line: "people = []" },
    { why: "no people", line: PROJECT },
    { why: "a person who is no member", line: `${PROJECT}\npeople = [{ id = 12, name = "ada" }]` },
    {
      why: "a member that is no human",
      line: `${PROJECT}\npeople = [{ id = 12, name = "ada", member = "agent:ada" }]`,
    },
    {
      why: "a member with a bad id",
      line: `${PROJECT}\npeople = [{ id = 12, name = "ada", member = "human:a b" }]`,
    },
    {
      why: "an account that is no number",
      line: `${PROJECT}\npeople = [{ id = "ada", name = "ada", member = "human:ada" }]`,
    },
    {
      why: "an account with no name to show",
      line: `${PROJECT}\npeople = [{ id = 12, name = "", member = "human:ada" }]`,
    },
  ].map(({ why, line }) => ({
    why,
    parts: { accounts: ["[codehost.accounts]", line] },
    tag: "SettingsError",
    // What to write comes with the refusal.
    says: ["codehost.accounts", "line 1", 'member = "human:'],
  })),
  {
    why: "a job without a command",
    parts: { commands: GOOD.commands.slice(0, 3) },
    tag: "HostsRefused",
    says: ["no command: tests.", "[ci.local.commands]"],
  },
  {
    why: "a command without a job",
    parts: { jobs: GOOD.jobs.slice(0, 3) },
    tag: "HostsRefused",
    says: ["no job: docs.", "[ci.jobs]", "or remove the command"],
  },
])("F2: a file with $why stops the start and says so", ({ parts, tag, says }) =>
  Effect.gen(function* () {
    expect(yield* faultOf(textOf()), "the good file").toBeUndefined();
    const fault = yield* faultOf(textOf(parts));
    expect(fault?.tag).toBe(tag);
    for (const word of says) expect(fault?.message).toContain(word);
  }),
);

// V2 of ticket 3842. Plants: remove the check; compare the name as it is written; look only at the jobs that count.
it.effect.prop(
  "V2 no CI job may be named review, in any letter case, whether it counts or not and wherever it stands, and any other name may",
  {
    upper: between(0, 63),
    counts: Schema.Boolean,
    place: between(0, 3),
    around: pick(["s", "er", "-1", ".a", "_"]),
    before: Schema.Boolean,
  },
  ({ upper, counts, place, around, before }) =>
    Effect.gen(function* () {
      const name = [..."review"]
        .map((letter, n) => ((upper >> n) & 1 ? letter.toUpperCase() : letter))
        .join("");
      const having = (job: string) => {
        const jobs = GOOD.jobs.slice(1);
        return textOf({
          jobs: [
            GOOD.jobs[0]!,
            ...jobs.slice(0, place),
            `"${job}" = { counts = ${counts} }`,
            ...jobs.slice(place),
          ],
          commands: [...GOOD.commands, `"${job}" = ["pnpm", "review"]`],
        });
      };
      expect(yield* faultOf(having(name)), name).toEqual({
        tag: "HostsRefused",
        message:
          "A job cannot be named review. That name belongs to the reviewer's verdict. Rename the job under [ci.jobs] in .kalfa/kalfa.toml.",
      });
      const other = before ? "a" + around + name : name + around;
      expect(yield* faultOf(having(other)), other).toBeUndefined();
      expect([...(yield* read(having(other))).commands.keys()]).toContain(other);
    }),
  { arbitrary: { runs: runsFor({ fast: 60, full: 400 }) } },
);

const KEYS = {
  jobs: "ci.jobs",
  commands: "ci.local.commands",
  main: "codehost.rules",
  accounts: "codehost.accounts",
} as const;
const parts = Object.keys(KEYS) as (keyof typeof KEYS)[];
// The reader says one missing key at a time, and this holds what a person who follows it gets: only keys that are missing, each once, and
// then a file that reads. Plants: a refusal that names no key; a default for the accounts.
it.effect.prop(
  "R2: a file that lacks any of the jobs, commands, rules and accounts names one that it lacks, until each one is back",
  { left: between(1, 2 ** parts.length - 1) },
  ({ left }) =>
    Effect.gen(function* () {
      let lacks = parts.filter((_part, at) => (left >> at) % 2 === 1);
      while (lacks.length > 0) {
        const fault = yield* faultOf(textOf(Object.fromEntries(lacks.map((part) => [part, []]))));
        expect(fault?.tag).toBe("SettingsError");
        const named = parts.filter((part) => fault!.message.includes(KEYS[part]));
        expect(named).toHaveLength(1);
        expect(lacks).toContain(named[0]);
        lacks = lacks.filter((part) => part !== named[0]);
      }
      expect(yield* faultOf(textOf())).toBeUndefined();
    }),
  { arbitrary: { runs: runsFor({ fast: 60, full: 200 }) } },
);

/** What the hosts of a project hold as it starts. */
type Holds = Parameters<typeof checkHosts>[1];
/** Decides what the project of this file starts, on hosts that hold this about its rows. */
const starts = (
  text: string,
  holds: (rows: Pick<ProjectRows, "commands" | "rules">) => Omit<Holds, "repository">,
  home = "",
) =>
  startable(
    "/p",
    ({ commands, branches, rulesWith }) =>
      checkRan(
        { commands, branches },
        { repository, ...holds({ commands, rules: rulesWith([]) }) },
      ),
    (rows) => Effect.as(checkHosts(rows, { repository, ...holds(rows) }), rows),
  ).pipe(Effect.provide(disk(text, home)), Effect.exit);

/** Each table that the change programs alone need, and ways to write it wrong. The first way holds nothing, and it is still there. */
const WRONG = {
  commands: [["[ci.local.commands]"], ["[ci.local.commands]", "lint = []"]],
  main: [["[codehost.rules]"], ["[codehost.rules.main]", "needs = []"]],
  accounts: [["[codehost.accounts]"], ["[codehost.accounts]", "people = []"]],
} as const;
const tables = Arr.fromRecord(WRONG).map(([part]) => part);
const HOW = ["absent", "good", 0, 1] as const;
const STATES = ["never", "this file", "another"] as const;
// O3 of ticket 4307. Every way that each table can be there, 4 for each of 3, on hosts that never ran, ran by this file or ran by another, so
// nothing is drawn. Plants: count a table with a mistake as absent; count a saved rule that does not fit as one that is not there; ask for the
// rules and the accounts too before `ci` alone may start.
it.effect.each(
  Arr.makeBy(HOW.length ** tables.length, (n) => ({
    how: tables.map((_, at) => HOW[Math.floor(n / HOW.length ** at) % HOW.length]!),
  })),
)(
  "O3 a file without commands starts `ci` alone, so does a whole one whose queue process never ran, one that both hosts work by starts all, and any other is refused: $how",
  ({ how }) =>
    Effect.gen(function* () {
      const text = textOf(
        Object.fromEntries(
          tables.map((part, at) => {
            const is = how[at]!;
            return [part, is === "good" ? GOOD[part] : is === "absent" ? [] : WRONG[part][is]];
          }),
        ),
      );
      const ran = <A>(state: (typeof STATES)[number], by: A, another: A) =>
        state === "never" ? Option.none() : Option.some(state === "another" ? another : by);
      for (const builder of STATES)
        for (const queue of STATES) {
          const on = `build host: ${builder}, queue process: ${queue}`;
          const said = yield* starts(text, (rows) => ({
            commands: Effect.succeed(ran(builder, rows.commands, fewer)),
            rules: {
              read: (_path, target) => {
                const mine = rows.rules.get(target)!;
                return Effect.succeed(ran(queue, mine, { ...mine, needs: [] }));
              },
            },
          }));
          const fault = Option.getOrUndefined(Exit.findErrorOption(said));
          if (how[0] === "absent") {
            const lacks = tables.filter((_, at) => how[at] === "absent").map((part) => KEYS[part]);
            const listed = [lacks.slice(0, -1).join(", "), lacks.at(-1)].filter((part) => part);
            expect(said, on).toMatchObject({
              value: {
                _tag: "CiAlone",
                lacking: { what: "The project's file lacks " + listed.join(" and "), inFile: true },
              },
            });
          } else if (how.some((is) => is !== "good")) {
            // It names a table that is wrong or not there, never a good one.
            const named = tables.filter((part) => fault?.message.includes(KEYS[part]));
            expect(named, `${fault?.message}`).toHaveLength(1);
            expect(how[tables.indexOf(named[0]!)]).not.toBe("good");
          } else if (builder === "another" || queue === "another") {
            expect(fault?._tag, on).toBe("HostsRefused");
            expect(fault?.message).toContain(
              builder === "another" ? "Restart the build host." : "estart the queue process.",
            );
          } else if (queue === "never") {
            expect(said, on).toMatchObject({
              value: {
                _tag: "CiAlone",
                lacking: {
                  what: RULES,
                  todo: builder === "never" ? "start the build host, then " + START : START,
                  inFile: false,
                },
              },
            });
          } else
            expect(said, on).toMatchObject({
              value: { _tag: "All", opened: yield* read(text) },
            });
        }
    }),
);
const RULES = "No queue process has put the merge rules of the project's file in place yet";
// It may run now by the older file of a rule that was renamed since, and then a second one would not start.
const START = "start the queue process, or restart it if it runs, then start the project again";
// The file has two rules, and the queue process put these branches' rules in place, by the names they had then. Plant: look at the first
// branch alone; say to start a queue process that ran.
it.effect.each([
  { has: ["main"], missing: "release/1" },
  { has: ["release/1"], missing: "main" },
  { has: [], missing: undefined },
  { has: ["trunk"], missing: undefined },
])(
  "O3 a queue process that put one of two rules in place ran by another file, and one whose rules all have other names leaves `ci`: $has",
  ({ has, missing }) =>
    Effect.gen(function* () {
      const said = yield* starts(
        textOf({ main: [...GOOD.main, '[codehost.rules."release/1"]', ...GOOD.main.slice(1)] }),
        (rows) => ({
          commands: Effect.succeedSome(rows.commands),
          rules: {
            read: (_path, target) =>
              Effect.succeed(
                has.some((branch) => branch === target)
                  ? Option.fromUndefinedOr(rows.rules.get(target))
                  : Option.none(),
              ),
          },
        }),
      );
      if (missing)
        expect(Option.getOrUndefined(Exit.findErrorOption(said))?.message).toBe(
          `There is no merge rule for ${missing} yet. Restart the queue process.`,
        );
      else
        expect(said).toMatchObject({
          value: { _tag: "CiAlone", lacking: { what: RULES, todo: START, inFile: false } },
        });
    }),
);

// Amendments 10 and 11 of ticket 4307. The installed O1 holds the settings that the hosts read. Plants: let such a setting refuse; read it before
// the tables are right.
it.effect.each([
  { place: "the project's file", more: ["[delivery]", 'ci = "scripts/**"'], home: "", env: {} },
  {
    place: "a person's own file",
    more: [],
    home: '[delivery]\nci = ["scripts/**"]\n',
    env: {},
  },
  { place: "the environment", more: [], home: "", env: { KALFA_DELIVERY_CI: "x" } },
])(
  "O3 a wrong setting that `ci` does not use leaves `ci` alone and is named, whether the queue process ran or not, and a table that is wrong too refuses: $place",
  ({ more, home, env }) =>
    Effect.gen(function* () {
      const name = Object.keys(env)[0] ?? "delivery.ci";
      for (const { is, tables, says } of [
        { is: "right", tables: {}, says: undefined },
        { is: "without commands", tables: { commands: [] }, says: undefined },
        { is: "without accounts", tables: { accounts: [] }, says: "codehost.accounts" },
        { is: "wrong in a rule", tables: { main: WRONG.main[1] }, says: "codehost.rules" },
        {
          is: "without the command of one job",
          tables: { commands: GOOD.commands.slice(0, -1) },
          says: "These jobs have no command: tests.",
        },
        {
          is: "with a rule that nobody can meet",
          tables: { main: [GOOD.main[0]!, "qualified = [5]", "needs = []"] },
          says: "asks for a review by accounts that are not in people",
        },
      ])
        for (const builds of [false, true])
          for (const queue of [false, true]) {
            const on = `tables: ${is}, build host ran: ${builds}, queue process ran: ${queue}`;
            const said = yield* starts(
              textOf({ ...tables, more }),
              (rows) => ({
                commands: Effect.succeed(builds ? Option.some(rows.commands) : Option.none()),
                rules: {
                  read: (_path, target) =>
                    Effect.succeed(
                      queue ? Option.fromUndefinedOr(rows.rules.get(target)) : Option.none(),
                    ),
                },
              }),
              home,
            );
            if (says)
              expect(Option.getOrUndefined(Exit.findErrorOption(said))?.message, on).toContain(
                says,
              );
            else
              expect(said, on).toMatchObject({
                value: {
                  _tag: "CiAlone",
                  ...(is === "right" && { wrong: { message: expect.stringContaining(name) } }),
                },
              });
          }
    }).pipe(
      Effect.provide(
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: "/person", ...env } })),
      ),
    ),
);

const branchNames = Arbitrary.array(
  Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z]{1,6}(?:\/[a-z0-9]{1,4})?$/u))),
  { minLength: 1, maxLength: 5 },
);
// B1 of ticket 4307, the part without a project. Plants: take the first name; leave out the last name.
it.prop(
  "B1 pure: one rule gives the branch that changes go to, and more give none and one line that holds each branch once",
  { drawn: branchNames },
  ({ drawn }) => {
    const names = [...new Set(drawn)].map((name) => Ref.BranchName.make(name));
    const found = targetOf(new Map(names.map((name) => [name, rule])));
    if (names.length === 1) {
      expect(found).toEqual(Result.succeed(names[0]));
      return;
    }
    expect(Result.isFailure(found)).toBe(true);
    const line = Result.getOrElse(found, (why) => why);
    const [, held] = /^This project has merge rules for (.+), and takes /u.exec(line)!;
    expect(held!.split(/, | and /u)).toEqual(names);
  },
  { arbitrary: { runs: runsFor({ fast: 60, full: 400 }) } },
);

// Plants: drop the files mark, then the file-only mark.
it.effect.prop(
  "R1: a person's own file or a variable that names the accounts stops the start, whether the project's file has them or not",
  { has: pick([true, false]), from: pick(["home", "variable"]), id: between(1, 99) },
  ({ has, from, id }) =>
    Effect.gen(function* () {
      const project = { id, name: "other" };
      const people = [12, 14].map((each) => ({
        id: each,
        name: "eve",
        member: `human:eve${each}`,
      }));
      const home = [
        "[codehost.accounts]",
        `project = { id = ${id}, name = "other" }`,
        `people = [${people.map((each) => `{ id = ${each.id}, name = "eve", member = "${each.member}" }`).join(", ")}]`,
      ].join("\n");
      const env = {
        HOME: "/home",
        ...(from === "variable"
          ? { KALFA_CODEHOST_ACCOUNTS: JSON.stringify({ project, people }) }
          : {}),
      };
      const exit = yield* Effect.exit(
        readRows("/p").pipe(
          Effect.provide(
            Layer.merge(
              disk(textOf(has ? {} : { accounts: [] }), from === "home" ? home : ""),
              ConfigProvider.layer(ConfigProvider.fromEnv({ env })),
            ),
          ),
        ),
      );
      const error = Option.getOrUndefined(Exit.findErrorOption(exit));
      expect(error?._tag).toBe("SettingsError");
      expect(error?.message).toContain("codehost.accounts");
      // The place it was found, or a project file that lacks the table would pass for a refusal of this one.
      expect(error?.message).toContain(
        from === "home" ? "~/.kalfa/kalfa.toml" : "KALFA_CODEHOST_ACCOUNTS",
      );
      // Refused for where it is, never for how its value is written.
      if (from === "variable") expect(error).toMatchObject({ reason: "scope" });
    }),
  { arbitrary: { runs: runsFor({ fast: 40, full: 200 }) } },
);

/** The people a drawn table starts from, and the ids nobody in any table has. */
const PEOPLE = [101, 102, 103, 104];
const NOBODY = [301, 302];
const BRANCHES = ["main", "release/1"];
const drawnIds = Arbitrary.array(pick([...PEOPLE, 101, 102, 101, 102, 200, ...NOBODY]), {
  minLength: 1,
  maxLength: 3,
});
const drawnRule = Arbitrary.all({
  // Most rules name people alone, or no drawn file would ever be a good one.
  wild: pick([false, false, true]),
  qualified: drawnIds,
  needs: Arbitrary.array(
    Arbitrary.all({
      from: Arbitrary.all({ any: pick([true, false, false]), ids: drawnIds }),
      /** How many approvals more than the people who can give one. */
      over: pick([-2, -1, 0, 0, 0, 1]),
      person: pick([true, false]),
    }),
    { maxLength: 2 },
  ),
});
const drawnTable = {
  people: between(1, PEOPLE.length),
  twist: pick(["none", "none", "none", "none", "id", "project's id", "member"]),
  rules: Arbitrary.array(drawnRule, { minLength: 1, maxLength: BRANCHES.length }),
};

/** The things that occur more than once. */
const twice = <A>(all: ReadonlyArray<A>) => [
  ...new Set(all.filter((each, at) => all.indexOf(each) !== at)),
];
// Plants: skip each of the five refusals; check `qualified` only; count a listed id twice; take the bot for a person; look at the rules
// before the table; look at the first branch alone.
it.effect.prop(
  "R1: a file is refused unless its people can meet each rule, for the true cause, and a file that is taken gives each person's account",
  drawnTable,
  ({ people: size, twist, rules: drawn }) =>
    Effect.gen(function* () {
      const project = { id: 200, name: "kalfa" };
      const people = PEOPLE.slice(0, size).map((id) => ({ id, name: "n" + id, member: "m" + id }));
      const [first] = people;
      if (twist === "id") people.push({ ...first!, name: "again", member: "again" });
      if (twist === "project's id") people.push({ id: 200, name: "again", member: "again" });
      if (twist === "member") people.push({ ...first!, id: 105 });
      const listed = new Set(people.map(({ id }) => id));
      const rules = drawn.map(({ wild, qualified, needs }, at) => {
        // A tame rule names people of the table alone.
        const known = (ids: ReadonlyArray<number>) =>
          wild ? ids : ids.map((id) => (listed.has(id) ? id : 101));
        return {
          branch: BRANCHES[at]!,
          qualified: known(qualified),
          needs: needs.map(({ from, over, person }) => {
            const ids = from.any ? ("any" as const) : known(from.ids);
            const able = ids === "any" ? [...listed] : [...new Set(ids)];
            return { from: ids, able, approvals: Math.max(0, able.length + over), person };
          }),
        };
      });
      const text = textOf({
        accounts: [
          "[codehost.accounts]",
          `project = { id = ${project.id}, name = "${project.name}" }`,
          `people = [${people
            .map(
              ({ id, name, member }) =>
                `{ id = ${id}, name = "${name}", member = "human:${member}" }`,
            )
            .join(", ")}]`,
        ],
        main: rules.flatMap(({ branch, qualified, needs }) => [
          `[codehost.rules."${branch}"]`,
          `qualified = [${qualified.join(", ")}]`,
          `needs = [${needs
            .map(
              ({ from, approvals, person }) =>
                `{ paths = ["**"], approvals = ${approvals}, from = ${JSON.stringify(from)}, person = ${person} }`,
            )
            .join(", ")}]`,
        ]),
      });

      // What is wrong with the drawn table, the first cause first. Any fault of the first cause that has one may be the one that is said.
      const named = rules.flatMap(({ branch, qualified, needs }) =>
        [...qualified, ...needs.flatMap(({ from }) => (from === "any" ? [] : from))].map(
          (id) => [branch, id] as const,
        ),
      );
      const causes = [
        twice([project.id, ...people.map(({ id }) => id)]).map((id) => ["[codehost.accounts]", id]),
        twice(people.map(({ member }) => member)).map((member) => [
          "[codehost.accounts]",
          "human:" + member,
        ]),
        named
          .filter(([, id]) => !listed.has(id))
          .map(([branch, id]) => [
            "[codehost.rules]",
            branch,
            id,
            id === project.id ? "the project's own" : "[codehost.accounts]",
          ]),
        rules.flatMap(({ branch, needs }) =>
          needs
            .filter(({ approvals, able }) => approvals > able.length)
            .map(({ approvals, able }) => [
              "[codehost.rules]",
              branch,
              `${approvals} approval`,
              ...able,
            ]),
        ),
      ];
      const cause = causes.find((faults) => faults.length > 0);
      const fault = yield* faultOf(text);
      if (cause) {
        expect(fault?.tag, text).toBe("HostsRefused");
        const said = cause.filter((words) =>
          words.every((word) => fault!.message.includes(`${word}`)),
        );
        expect(said, `${fault!.message}\n${text}`).not.toEqual([]);
        return;
      }
      expect(fault, text).toBeUndefined();

      const { accounts, rules: made } = yield* read(text);
      expect({ ...accounts.project }).toEqual({ ...project, kind: "bot" });
      expect(accounts.people.size).toBe(people.length);
      for (const { id, name, member } of people)
        expect({ ...accounts.people.get(HumanId.make(member)) }).toEqual({
          id,
          name,
          kind: "person",
        });
      // With everybody's approval nothing is missing, so no change waits for good.
      for (const rule of made.values())
        expect(
          RefRule.missing({
            rule: Option.some(rule),
            ci: [],
            commit,
            author: new Author.Account({ account: accounts.project }),
            reviews: new Review.ReviewList({
              reviews: [...accounts.people.values()].map(
                (reviewer) => new Review.Approve({ reviewer, commit }),
              ),
            }),
            checks: Check.CheckSet.from(
              rule.checks.map((name) => new Check.Check({ name, state: "Passed" })),
            ),
            paths: Option.some([Schema.decodeUnknownSync(File)(".kalfa/kalfa.toml")]),
          }),
        ).toEqual([]);
    }),
  { arbitrary: { runs: runsFor({ fast: 200, full: 2000 }) } },
);

const fewer = new Map([[lint, ["pnpm", "lint"] as const]]);
const need = { paths: ["**"], approvals: 1, from: "any", person: true } as const;
const more = Check.CheckName.make("docs");

// Plants: skip each comparison in turn; read no rule as an equal one; stop when the build host never ran.
it.effect.each([
  { why: "all is as the file says", says: undefined },
  { why: "the build host never ran", runs: undefined, says: undefined },
  { why: "it runs fewer jobs", runs: fewer, says: ["tests differs", "Restart the build host."] },
  { why: "there is no rule", host: undefined, says: ["main", "queue process"] },
  {
    why: "the rule has other checks",
    host: { ...rule, checks: [more] },
    says: ["main", "its checks", "queue process"],
  },
  {
    why: "the rule has other reviews",
    host: { ...rule, needs: [need] },
    says: ["main", "its reviews", "queue process"],
  },
  {
    why: "the rule differs in both",
    host: { checks: [], needs: [need] },
    says: ["main", "its checks and reviews"],
  },
])("F2: the project starts only on hosts that hold what the file says: $why", (given) =>
  Effect.gen(function* () {
    const runs = "runs" in given ? given.runs : commands;
    const host = "host" in given ? given.host : rule;
    const exit = yield* Effect.exit(
      checkHosts(rows, {
        repository,
        commands: Effect.succeed(Option.fromUndefinedOr(runs)),
        rules: {
          read: (path, target) =>
            Effect.succeed(
              path === repository && target === main ? Option.fromUndefinedOr(host) : Option.none(),
            ),
        },
      }),
    );
    const error = Option.getOrUndefined(Exit.findErrorOption(exit));
    if (!given.says) return expect(Exit.isSuccess(exit)).toBe(true);
    expect(error?._tag).toBe("HostsRefused");
    for (const word of given.says) expect(error?.message).toContain(word);
  }),
);

// Plant: compare the first branch alone.
it.effect(
  "F2: the rule of every branch in the file is compared, and the line names the one that differs",
  () =>
    Effect.gen(function* () {
      const other = Ref.BranchName.make("release/1");
      const exit = yield* Effect.exit(
        checkHosts(
          {
            ...rows,
            rules: new Map([
              [main, rule],
              [other, rule],
            ]),
          },
          {
            repository,
            commands: Effect.succeedSome(commands),
            rules: {
              read: (_path, target) =>
                Effect.succeedSome(target === other ? { ...rule, needs: [need] } : rule),
            },
          },
        ),
      );
      expect(Option.getOrUndefined(Exit.findErrorOption(exit))?.message).toContain("release/1");
    }),
);

const FILE = readFileSync(new URL("../../../.kalfa/kalfa.toml", import.meta.url), "utf8");
const anyPath = { paths: ["**"], approvals: 1, from: [1], person: true };

// Plants: remove a table of the file; name another person in it; leave a path out of `delivery.ci`.
it.effect.each([
  { form: "with a review of every change", needs: [anyPath] },
  { form: "without one, as ticket 4208 leaves it", needs: [] },
])(
  "R6: this repository's own file starts the queue process and the project $form: one check counts, and only the listed person's review does",
  ({ needs }) =>
    Effect.gen(function* () {
      const row = needs.length
        ? 'needs = [{ paths = ["**"], approvals = 1, from = [1], person = true }]'
        : "needs = []";
      expect(FILE.match(/^needs = .*$/gmu)).toHaveLength(1);
      const { required, commands, rules, accounts } = yield* read(
        FILE.replace(/^needs = .*$/mu, row),
      );
      expect([required, [...commands.keys()]]).toEqual([["clean"], ["clean"]]);
      expect([...rules.keys()]).toEqual(["main"]);
      const rule = rules.get(main)!;
      expect(rule.checks).toEqual(["clean"]);
      expect(rule.needs.slice(1)).toEqual(needs);
      const { project, people } = accounts;
      expect([project.id, project.kind]).toEqual([2, "bot"]);
      expect([...people].map(([human, { id, kind }]) => [human, id, kind])).toEqual([
        ["owner", 1, "person"],
      ]);
      const missing = (path: string, reviewer?: HostAccount.HostAccount) =>
        RefRule.missing({
          rule: Option.some(rule),
          ci: [],
          commit,
          author: new Author.Account({ account: project }),
          reviews: new Review.ReviewList({
            reviews: reviewer ? [new Review.Approve({ reviewer, commit })] : [],
          }),
          checks: Check.CheckSet.from([
            new Check.Check({ name: Check.CheckName.make("clean"), state: "Passed" }),
          ]),
          paths: Option.some([Schema.decodeUnknownSync(File)(path)]),
        }).length > 0;
      // What a check runs, who has which power, and the pipeline itself.
      const ci = [
        "package.json",
        "turbo.json",
        "pnpm-workspace.yaml",
        "patches/one.patch",
        ".github/workflows/check.yaml",
        ".kalfa/kalfa.toml",
      ];
      for (const path of [...ci, "README.md"]) {
        expect(missing(path), path).toBe(ci.includes(path) || needs.length > 0);
        expect(missing(path, people.get(HumanId.make("owner"))), path).toBe(false);
      }
    }),
);
