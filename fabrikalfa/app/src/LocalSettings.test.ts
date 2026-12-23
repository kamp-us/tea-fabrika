// The rows of the project's own file that the build host, the queue process and the project all read (ticket 4192). Each law reads a whole
// file's text through the real reader. The expected rule is written out here, never taken from the code.
import { expect, it } from "@effect/vitest";
import { Author, Check, HostAccount, RefRule, Review } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Path as File } from "@kalfa/git/Tree";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Exit, FileSystem, Layer, Option, Path, Schema } from "effect";

import { checkHosts, readRows } from "./LocalSettings.ts";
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

const disk = (text: string) =>
  Layer.merge(
    FileSystem.layerNoop({
      readFileString: (path) => Effect.succeed(path === "/p/.kalfa/kalfa.toml" ? text : ""),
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
};
const textOf = (parts: Partial<Record<keyof typeof GOOD | "more", readonly string[]>> = {}) =>
  Object.values({ ...GOOD, ...parts })
    .flat()
    .join("\n") + "\n";

const commit = CommitId.make("a".repeat(40));
const account = (id: number, kind: "person" | "bot") =>
  new HostAccount.HostAccount({ id: HostAccount.AccountId.make(id), name: "n" + id, kind });

// Plants: leave out the project file's own path; take the file's needs in place of the CI one; count a job that does not count.
it.effect.prop(
  "F1: a branch's rule asks for the jobs that count and a listed person's review of every CI path, then what the file adds",
  {
    ci: pick([[], ["infra/**"], ["infra/**", "Dockerfile"]]),
    adds: Schema.Boolean,
    qualified: between(1, 3),
    path: pick([
      ".kalfa/kalfa.toml",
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
        !["docs/a.md", "src/kalfa.toml"].includes(path) &&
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
] as const)("F2: a file with $why stops the start and says so", ({ parts, tag, says }) =>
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
