/** The rows of the project's own file that its build host, its queue process and the project all read, and what stops them when they differ. */
import { Build, Settings } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import { Check, RefRule, RefRuleSettings, type RepositoryPath } from "@kalfa/codehost";
import type { RefRules } from "@kalfa/codehost/local";
import { SettingGroup } from "@kalfa/config";
import * as Ref from "@kalfa/git/Ref";
import { BranchSettings, ciPaths } from "@kalfa/os";
import { Array as Arr, Effect, Equal, Option, Schema } from "effect";

const file = ".kalfa/kalfa.toml";
/** These files say what a merge needs and who has which power, so a change to one needs what a change to CI does. */
const powers = [file, "fabrikalfa/app/.fabrikalfa/**"] as const;

/** The local hosts do not say the same as the project's file, or the file does not agree with itself. */
class HostsRefused extends Schema.TaggedError<HostsRefused>()("HostsRefused", {
  message: Schema.String,
}) {}
const refuse = (message: string) => new HostsRefused({ message });

type Commands = ReadonlyMap<Build.JobName, Arr.NonEmptyReadonlyArray<string>>;
/** What the three processes must agree on. */
export interface ProjectRows {
  /** The jobs that count, which a merge needs. */
  readonly required: Arr.NonEmptyReadonlyArray<Build.JobName>;
  readonly commands: Commands;
  /** The rule of each target branch. */
  readonly rules: ReadonlyMap<Ref.BranchName, RefRule.RefRule>;
}

const group = SettingGroup.make(
  "kalfa",
  Settings.jobs,
  Builds.commands,
  RefRuleSettings.rules,
  BranchSettings.ci,
);

/** Reads the project's file in this folder. A job without a command, or a command without a job, is refused. */
export const readRows = Effect.fn("fabrikalfa.hosts.rows")(function* (folder: string) {
  const values = yield* group.pipe(
    Effect.provide(SettingGroup.layer(group, { version: "0.0.0", repo: folder })),
  );
  const jobs = values.jobs.map(({ name }) => name);
  const commands: Commands = new Map(
    Object.entries(values.commands).map(([name, words]) => [Build.JobName.make(name), words]),
  );
  const idle = jobs.filter((name) => !commands.has(name));
  if (idle.length > 0)
    return yield* refuse(
      `These jobs have no command under [ci.local.commands] in ${file}: ${idle.join(", ")}.`,
    );
  const unknown = [...commands.keys()].filter((name) => !jobs.includes(name));
  if (unknown.length > 0)
    return yield* refuse(
      `These commands have no job under [ci.jobs] in ${file}: ${unknown.join(", ")}.`,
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
  return { required, commands, rules } satisfies ProjectRows;
});

const listed = (commands: Commands) =>
  [...commands].map(([name, words]) => `${name} = ${JSON.stringify(words)}`).join(", ");

/** Stops on a build host that runs something else than the file says. */
export const checkCommands = (rows: Pick<ProjectRows, "commands">, runs: Commands) =>
  Equal.equals(rows.commands, runs)
    ? Effect.void
    : refuse(
        `The build host runs other commands than ${file} says. It runs ${listed(runs)}. The file says ${listed(rows.commands)}. Restart the build host.`,
      );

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
  for (const [branch, rule] of rows.rules) {
    const found = yield* hosts.rules.read(hosts.repository, branch);
    if (Option.isNone(found))
      return yield* refuse(`There is no merge rule for ${branch} yet. Start the queue process.`);
    const parts = [
      ...(Equal.equals(found.value.checks, rule.checks) ? [] : ["checks"]),
      ...(Equal.equals(found.value.needs, rule.needs) ? [] : ["reviews"]),
    ];
    if (parts.length > 0)
      return yield* refuse(
        `The merge rule for ${branch} is not the one in ${file}: its ${parts.join(" and ")} differ. Restart the queue process.`,
      );
  }
});
