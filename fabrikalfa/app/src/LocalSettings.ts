/** The rows of the project's own file that its build host, its queue process and the project all read, and what stops them when they differ. */
import { Build, Settings } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import { Check, HostAccount, RefRule, RefRuleSettings, type RepositoryPath } from "@kalfa/codehost";
import type { RefRules } from "@kalfa/codehost/local";
import { Setting, SettingGroup } from "@kalfa/config";
import * as Ref from "@kalfa/git/Ref";
import { HumanId } from "@kalfa/identity";
import { BranchSettings, ciPaths, TurnSettings } from "@kalfa/os";
import { Array as Arr, Effect, Equal, Layer, Option, Result, Schema, String as Str } from "effect";

const file = ".kalfa/kalfa.toml";
/**
 * These files say what a merge needs, who has which power and what each agent of a job is told to be, so a change to one needs what a change to
 * CI does. With an agent's approval alone, a builder could change what its own reviewer is told.
 */
export const powers = [
  file,
  "fabrikalfa/app/.fabrikalfa/**",
  ".kalfa/packs/fabrika/role-briefs/**",
] as const;

/** Why a project can start `ci` and none of the programs that make changes, and what a person does about it. */
const Lacking = Schema.Struct({
  /** A sentence without its stop. */
  what: Schema.String,
  /** An order in small letters without its stop. */
  todo: Schema.String,
  /** It is mended in the project's file. */
  inFile: Schema.Boolean,
});
/** The local hosts do not say the same as the project's file, or the file does not agree with itself. */
export class HostsRefused extends Schema.TaggedError<HostsRefused>()("HostsRefused", {
  message: Schema.String,
  /** The fault is in the project's file, so a person mends it there. */
  inFile: Schema.optionalKey(Schema.Literal(true)),
  /** Nothing is wrong, and a host that the programs for changes need never ran. */
  lacking: Schema.optionalKey(Lacking),
}) {}
const isHostsRefused = Schema.is(HostsRefused);
export const refuse = (message: string) => new HostsRefused({ message });

const AccountRow = Schema.Struct({ id: HostAccount.AccountId, name: Schema.NonEmptyString });
const AccountTable = Schema.Struct({
  project: AccountRow,
  people: Schema.Array(
    Schema.Struct({
      ...AccountRow.fields,
      member: Schema.TemplateLiteralParser(["human:", HumanId]),
    }),
  ),
}).annotate({
  title: "a table of accounts",
  description:
    'Under [codehost.accounts], write project = { id = 2, name = "kalfa" } and people = [{ id = 1, name = "ada", member = "human:ada" }]. Each id is a whole number of its own, and a member is written as in [access].',
});
/** `codehost.accounts`: who writes on the local host, and who may review there. It has no default, and only the project's own file may set it. */
const accounts = Setting.make("codehost.accounts", AccountTable).pipe(
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.withDescription(
    "The accounts of the local code host: the one the project and its queue write as, as project, and the members who may review, as people.",
  ),
);
/** The accounts of the local code host, as the file lists them. */
interface Accounts {
  /** The account the project and its queue write as. It opens every change, so its approval never counts. */
  readonly project: HostAccount.HostAccount;
  /** The account of each member who may review. */
  readonly people: ReadonlyMap<HumanId, HostAccount.HostAccount>;
}

type Commands = ReadonlyMap<Build.JobName, Arr.NonEmptyReadonlyArray<string>>;
/** What the three processes must agree on. */
export interface ProjectRows {
  /** The jobs that count, which a merge needs. */
  readonly required: Arr.NonEmptyReadonlyArray<Build.JobName>;
  readonly commands: Commands;
  /** The rule of each target branch. */
  readonly rules: ReadonlyMap<Ref.BranchName, RefRule.RefRule>;
  readonly accounts: Accounts;
  /** The dollars one job may spend on paid turns before its person is asked. At zero no paid turn starts. */
  readonly budget: number;
}

const group = SettingGroup.make(
  "kalfa",
  Settings.jobs,
  Builds.commands,
  RefRuleSettings.rules,
  accounts,
  TurnSettings.budget,
);
const added = SettingGroup.make("kalfa", BranchSettings.ci);

/** Gives each row its host account. An id of two rows, or a member of two accounts, is refused. */
const toAccounts = Effect.fnUntraced(function* ({ project, people }: typeof AccountTable.Type) {
  const byId = Arr.groupBy([project, ...people], ({ id }) => String(id));
  for (const [id, rows] of Object.entries(byId))
    if (rows.length > 1)
      return yield* refuse(
        `More than one account under [codehost.accounts] in ${file} has the id ${id}: ${rows.map(({ name }) => name).join(", ")}. Give each account its own id.`,
      );
  const byMember = Arr.groupBy(people, ({ member }) => member.join(""));
  for (const [member, rows] of Object.entries(byMember))
    if (rows.length > 1)
      return yield* refuse(
        `${member} has more than one account under [codehost.accounts] in ${file}: ${rows.map(({ id }) => id).join(", ")}. Keep one of them.`,
      );
  return {
    project: new HostAccount.HostAccount({ ...project, kind: "bot" }),
    people: new Map(
      people.map(({ id, name, member: [, human] }) => [
        human,
        new HostAccount.HostAccount({ id, name, kind: "person" }),
      ]),
    ),
  } satisfies Accounts;
});

/** Refuses a rule that no review could ever meet: every change would wait for good. */
const checkReviews = Effect.fnUntraced(function* (
  rules: ProjectRows["rules"],
  { project, people }: Accounts,
) {
  const listed = [...people.values()].map(({ id }) => id);
  const needs = [...rules].flatMap(([branch, rule]) =>
    rule.needs.map(({ from, approvals }) => ({
      about: `The rule for ${branch} under [codehost.rules] in ${file}`,
      from: from === "any" ? from : [...new Set(from)],
      approvals,
    })),
  );
  // The names first: an id that is not listed is why too few people are left.
  for (const { about, from } of needs) {
    if (from === "any") continue;
    if (from.includes(project.id))
      return yield* refuse(
        `${about} asks for a review by account ${project.id}, which is the project's own. The project opens every change, so its approval never counts. Put the id of a person in its place.`,
      );
    const strangers = from.filter((id) => !listed.includes(id));
    if (strangers.length > 0)
      return yield* refuse(
        `${about} asks for a review by accounts that are not in people under [codehost.accounts]: ${strangers.join(", ")}. Add each one there, or take it out of the rule.`,
      );
  }
  for (const { about, from, approvals } of needs) {
    const able = from === "any" ? listed : from;
    if (approvals > able.length)
      return yield* refuse(
        `${about} asks for ${approvals} approvals, but only these accounts can give one: ${able.join(", ")}. Ask for fewer, or ${from === "any" ? "add people under [codehost.accounts]" : "add people to its from list"}.`,
      );
  }
});

const from = (folder: string) => ({ version: "0.0.0", repo: folder });
/** The tables of the file, checked, with a way to make the rules once the other paths that count as CI are known. */
const rowsOf = Effect.fn("fabrikalfa.hosts.rows")(function* (folder: string) {
  const values = yield* group.pipe(Effect.provide(SettingGroup.layer(group, from(folder))));
  const jobs = values.jobs.map(({ name }) => name);
  // The queue copies each job's result into the check of its name, and one name has one check.
  if (jobs.some((name) => name.toLowerCase() === "review"))
    return yield* refuse(
      `A job cannot be named review. That name belongs to the reviewer's verdict. Rename the job under [ci.jobs] in ${file}.`,
    );
  const commands: Commands = new Map(
    Object.entries(values.commands).map(([name, words]) => [Build.JobName.make(name), words]),
  );
  const idle = jobs.filter((name) => !commands.has(name));
  if (idle.length > 0)
    return yield* refuse(
      `These jobs have no command: ${idle.join(", ")}. Add one for each under [ci.local.commands] in ${file}.`,
    );
  const unknown = [...commands.keys()].filter((name) => !jobs.includes(name));
  if (unknown.length > 0)
    return yield* refuse(
      `These commands have no job: ${unknown.join(", ")}. Add the job under [ci.jobs] in ${file}, or remove the command.`,
    );
  const required = values.jobs.filter(({ counts }) => counts).map(({ name }) => name);
  if (!Arr.isReadonlyArrayNonEmpty(required)) return yield* Effect.die("the setting checks this");
  const checks = required.map((name) => Check.CheckName.make(name));
  const rulesWith = (more: readonly string[]): ProjectRows["rules"] =>
    new Map(
      Object.entries(values.rules).map(([branch, table]) => [
        Ref.BranchName.make(branch),
        RefRuleSettings.toRule(table, { checks, ci: ciPaths([...powers, ...more]) }),
      ]),
    );
  const accounts = yield* toAccounts(values.accounts);
  // No path changes who can give a review.
  const rules = rulesWith([]);
  yield* checkReviews(rules, accounts);
  const branches = [...rules.keys()];
  return { required, commands, branches, rulesWith, accounts, budget: values.budget };
});
const tablesOf = (folder: string) =>
  rowsOf(folder).pipe(
    Effect.catchTag("HostsRefused", ({ message }) =>
      Effect.fail(new HostsRefused({ message, inFile: true })),
    ),
  );
/**
 * Reads the project's file in this folder. A job without a command, a command without a job, a job named `review`, and a rule that the
 * listed people can never meet are refused.
 */
export const readRows = Effect.fnUntraced(function* (folder: string) {
  const { branches: _, rulesWith, ...tables } = yield* tablesOf(folder);
  const { ci } = yield* added.pipe(Effect.provide(SettingGroup.layer(added, from(folder))));
  return { ...tables, rules: rulesWith(ci) } satisfies ProjectRows;
});

/** A table of the file by its name, and whether nothing sets it. One with a mistake is set. */
const table = <S extends Setting.Any>(setting: S) => {
  const alone = SettingGroup.make("kalfa", setting);
  return {
    name: setting.name,
    isUnset: (folder: string) =>
      Layer.build(SettingGroup.layer(alone, from(folder))).pipe(
        Effect.scoped,
        Effect.as(false),
        Effect.catchTag("SettingsError", ({ reason }) => Effect.succeed(reason === "missing")),
      ),
  };
};
const commandTable = table(Builds.commands);
/** What the programs for changes need beside the jobs. */
const changeTables = [commandTable, table(RefRuleSettings.rules), table(accounts)];
const listed = (names: readonly string[]) =>
  [names.slice(0, -1).join(", "), names.at(-1)].filter((part) => part).join(" and ");

const ciAlone = (lacking: typeof Lacking.Type) => ({ _tag: "CiAlone", lacking }) as const;
/** What the file says before any setting of the programs for changes is read. */
export type Tables = Effect.Success<ReturnType<typeof tablesOf>>;
/**
 * Decides what a project can start, every program or `ci` alone, once, from its file and from its hosts. A file without commands has only
 * `ci`, whatever else it says, and so has a whole one that `ran` finds no queue process for. Only then are the other settings read: every
 * other file must be right, and every host must work by it when all of it `opens`.
 */
export const startable = Effect.fnUntraced(function* <E1, R1, A, E2, R2>(
  folder: string,
  ran: (tables: Tables) => Effect.Effect<unknown, E1, R1>,
  opens: (rows: ProjectRows) => Effect.Effect<A, E2, R2>,
) {
  const unset = yield* Effect.filter(changeTables, ({ isUnset }) => isUnset(folder));
  if (unset.includes(commandTable)) {
    const names = unset.map(({ name }) => name);
    return ciAlone({
      what: `The project's file lacks ${listed(names)}`,
      todo: `add ${names.length > 1 ? "them" : "it"} to kalfa.toml`,
      inFile: true,
    });
  }
  return yield* ran(yield* tablesOf(folder)).pipe(
    Effect.andThen(readRows(folder)),
    Effect.flatMap(opens),
    Effect.map((opened) => ({ _tag: "All", opened }) as const),
    Effect.catchIf(
      (error): error is typeof error & { readonly lacking: typeof Lacking.Type } =>
        isHostsRefused(error) && error.lacking !== undefined,
      ({ lacking }) => Effect.succeed(ciAlone(lacking)),
    ),
  );
});

/** The one branch that this project's changes go to, or why it has none. */
export const targetOf = (rules: ProjectRows["rules"]): Result.Result<Ref.BranchName, string> => {
  const names = [...rules.keys()];
  const [only, ...more] = names;
  return only !== undefined && more.length === 0
    ? Result.succeed(only)
    : Result.fail(
        `This project has merge rules for ${listed(names)}, and takes changes to one branch for now. To use changerequest, keep one [codehost.rules.<branch>] table in kalfa.toml.`,
      );
};

/** Stops on a build host that runs something else than the file says, and names the jobs it is about. */
export const checkCommands = Effect.fnUntraced(function* (
  { commands }: Pick<ProjectRows, "commands">,
  runs: Commands,
) {
  const names = [...new Set([...commands.keys(), ...runs.keys()])].filter(
    (name) => !Equal.equals(commands.get(name), runs.get(name)),
  );
  if (names.length > 0)
    return yield* refuse(
      `The build host does not run the commands in the project's kalfa.toml: ${names.join(", ")} ${names.length > 1 ? "differ" : "differs"}. Restart the build host.`,
    );
});

interface Hosts {
  readonly repository: RepositoryPath.RepositoryPath;
  readonly commands: Builds.History["commands"];
  readonly rules: Pick<RefRules["Service"], "read">;
}
/**
 * Stops a project whose build host works by other commands, or whose queue process did not put a rule in place for each branch of the file.
 * It answers with those rules.
 */
export const checkRan = Effect.fnUntraced(function* (
  { commands, branches }: Pick<Tables, "commands" | "branches">,
  hosts: Hosts,
) {
  const runs = yield* hosts.commands;
  if (Option.isSome(runs)) yield* checkCommands({ commands }, runs.value);
  // The queue process sets no rule before the build host has run, so the queue process alone would not help.
  const queueAfter = (action: "start" | "restart") =>
    Option.isSome(runs)
      ? `${action} the queue process`
      : `start the build host, then ${action} the queue process`;
  const found = yield* Effect.forEach(branches, (branch) =>
    Effect.map(hosts.rules.read(hosts.repository, branch), (rule) => ({ branch, rule })),
  );
  const saved = new Map(
    found.flatMap(({ branch, rule }) =>
      Option.isSome(rule) ? [[branch, rule.value] as const] : [],
    ),
  );
  const missing = branches.find((branch) => !saved.has(branch));
  if (missing !== undefined)
    return yield* new HostsRefused({
      // One that ran put every rule of its file in place at once.
      message: `There is no merge rule for ${missing} yet. ${Str.capitalize(queueAfter(saved.size > 0 ? "restart" : "start"))}.`,
      ...(saved.size === 0 && {
        lacking: {
          what: "No queue process has put the merge rules of the project's file in place yet",
          // One may run by an older file, whose rules were all for branches of other names.
          todo: `${queueAfter("start")}, or restart it if it runs, then start the project again`,
          inFile: false,
        },
      }),
    });
  return { saved, queueAfter };
});
/** Stops a project whose build host or queue still works by another file. A build host that never ran says nothing yet. */
export const checkHosts = Effect.fnUntraced(function* (
  { commands, rules }: Pick<ProjectRows, "commands" | "rules">,
  hosts: Hosts,
) {
  const { saved, queueAfter } = yield* checkRan({ commands, branches: [...rules.keys()] }, hosts);
  for (const [branch, found] of saved) {
    const rule = rules.get(branch)!;
    const parts = [
      ...(Equal.equals(found.checks, rule.checks) ? [] : ["checks"]),
      ...(Equal.equals(found.needs, rule.needs) ? [] : ["reviews"]),
    ];
    if (parts.length > 0)
      return yield* refuse(
        `The merge rule for ${branch} is not the one in ${file}: its ${parts.join(" and ")} differ. ${Str.capitalize(queueAfter("restart"))}.`,
      );
  }
});
