/** The rows of the project's own file that its build host, its queue process and the project all read, and what stops them when they differ. */
import { Build, Settings } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import { Check, RefRule, RefRuleSettings, type RepositoryPath } from "@kalfa/codehost";
import type { RefRules } from "@kalfa/codehost/local";
import { SettingGroup } from "@kalfa/config";
import * as Ref from "@kalfa/git/Ref";
import { BranchSettings, ciPaths, TurnSettings } from "@kalfa/os";
import { Array as Arr, Effect, Equal, Option, Schema } from "effect";

const file = ".kalfa/kalfa.toml";
/** These files say what a merge needs and who has which power, so a change to one needs what a change to CI does. */
export const powers = [file, "fabrikalfa/app/.fabrikalfa/**"] as const;

/** The local hosts do not say the same as the project's file, or the file does not agree with itself. */
class HostsRefused extends Schema.TaggedError<HostsRefused>()("HostsRefused", {
  message: Schema.String,
}) {}
export const refuse = (message: string) => new HostsRefused({ message });

type Commands = ReadonlyMap<Build.JobName, Arr.NonEmptyReadonlyArray<string>>;
/** What the three processes must agree on. */
export interface ProjectRows {
  /** The jobs that count, which a merge needs. */
  readonly required: Arr.NonEmptyReadonlyArray<Build.JobName>;
  readonly commands: Commands;
  /** The rule of each target branch. */
  readonly rules: ReadonlyMap<Ref.BranchName, RefRule.RefRule>;
  /** The dollars one job may spend on paid turns before its person is asked. At zero no paid turn starts. */
  readonly budget: number;
}

const group = SettingGroup.make(
  "kalfa",
  Settings.jobs,
  Builds.commands,
  RefRuleSettings.rules,
  BranchSettings.ci,
  TurnSettings.budget,
);

/** Reads the project's file in this folder. A job without a command, a command without a job, or a job named `review` is refused. */
export const readRows = Effect.fn("fabrikalfa.hosts.rows")(function* (folder: string) {
  const values = yield* group.pipe(
    Effect.provide(SettingGroup.layer(group, { version: "0.0.0", repo: folder })),
  );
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
  const terms = {
    checks: required.map((name) => Check.CheckName.make(name)),
    ci: ciPaths([...powers, ...values.ci]),
  };
  const rules = new Map(
    Object.entries(values.rules).map(([branch, table]) => [
      Ref.BranchName.make(branch),
      RefRuleSettings.toRule(table, terms),
    ]),
  );
  return { required, commands, rules, budget: values.budget } satisfies ProjectRows;
});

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
      `The build host does not run the commands in ${file}: ${names.join(", ")} ${names.length > 1 ? "differ" : "differs"}. Restart the build host.`,
    );
});

/** Stops a project whose build host or queue still works by another file. A build host that never ran says nothing yet. */
export const checkHosts = Effect.fnUntraced(function* (
  rows: ProjectRows,
  hosts: {
    readonly repository: RepositoryPath.RepositoryPath;
    readonly commands: Builds.History["commands"];
    readonly rules: Pick<RefRules["Service"], "read">;
  },
) {
  const runs = yield* hosts.commands;
  if (Option.isSome(runs)) yield* checkCommands(rows, runs.value);
  // The queue process sets no rule before the build host has run, so the queue process alone would not help.
  const queueAfter = (action: "Start" | "Restart") =>
    Option.isSome(runs)
      ? `${action} the queue process.`
      : `Start the build host, then ${action.toLowerCase()} the queue process.`;
  for (const [branch, rule] of rows.rules) {
    const found = yield* hosts.rules.read(hosts.repository, branch);
    if (Option.isNone(found))
      return yield* refuse(`There is no merge rule for ${branch} yet. ${queueAfter("Start")}`);
    const parts = [
      ...(Equal.equals(found.value.checks, rule.checks) ? [] : ["checks"]),
      ...(Equal.equals(found.value.needs, rule.needs) ? [] : ["reviews"]),
    ];
    if (parts.length > 0)
      return yield* refuse(
        `The merge rule for ${branch} is not the one in ${file}: its ${parts.join(" and ")} differ. ${queueAfter("Restart")}`,
      );
  }
});
