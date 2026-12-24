import { RefRule, type RepositoryPath } from "@kalfa/codehost";
import { Setting } from "@kalfa/config";
import * as Ref from "@kalfa/git/Ref";
import { Glob, Schema } from "effect";

type Path = RepositoryPath.RepositoryPath;
const prefix = (repository: Path) => "branches:" + repository + "/";

// Use Git's grammar for all literal parts. Never pass normalization, negation,
// character classes, alternatives or extended glob syntax through to Glob.
function valid(pattern: string) {
  return (
    !/[\s#\]{}!]/u.test(pattern) &&
    !/[@+*]\(/u.test(pattern) &&
    pattern.split("/").every((part) => part === "**" || !part.includes("**")) &&
    Schema.is(Ref.BranchName)(pattern.replaceAll("*", "x"))
  );
}

const subject = Schema.TemplateLiteral(["program:", Schema.String]).check(
  Schema.isPattern(/^program:[^\s#:/]+(?:\/[^\s#:/]+)+$/u),
);
const pusher = (repository: Path) =>
  Schema.Struct({
    subject,
    relation: Schema.Literal("pusher"),
    object: Schema.TemplateLiteral(["branches:", Schema.String]).check(
      Schema.makeFilter(
        (text) =>
          text.startsWith(prefix(repository)) && valid(text.slice(prefix(repository).length)),
        { title: "a branch pattern in this repository" },
      ),
    ),
  });
/** The program may ask this repository's host to queue a change. */
const queuer = (repository: Path) =>
  Schema.Struct({
    subject,
    relation: Schema.Literal("queuer"),
    object: Schema.TemplateLiteral(["queue:", Schema.String]).check(
      Schema.makeFilter((text) => text === queueOf(repository), {
        title: "the queue of this repository",
      }),
    ),
  });
export const queueOf = (repository: Path) => `queue:${repository}` as const;
/** The program may publish its own check on this repository's commits. */
const checker = (repository: Path) =>
  Schema.Struct({
    subject,
    relation: Schema.Literal("checker"),
    object: Schema.TemplateLiteral(["checks:", Schema.String]).check(
      Schema.makeFilter((text) => text === checksOf(repository), {
        title: "the checks of this repository",
      }),
    ),
  });
export const checksOf = (repository: Path) => `checks:${repository}` as const;
export const stepsOf = (program: string) => `steps:${program}` as const;
/** The script may start its own steps, and pass their events along its own lines, with nobody behind it. */
const stepRunner = Schema.Struct({
  subject,
  relation: Schema.Literal("step_runner"),
  object: Schema.TemplateLiteral(["steps:", Schema.String]),
}).check(
  Schema.makeFilter((row) => row.object === stepsOf(row.subject.slice("program:".length)), {
    title: "the steps of the program itself",
  }),
);
const relationship = (repository: Path) =>
  Schema.Union([pusher(repository), queuer(repository), checker(repository), stepRunner]);
export type Row = ReturnType<typeof relationship>["Type"];

/** The paths that always count as CI. No setting and no caller takes one away. */
const always = [".github/**"] as const;
export const ciPaths = (added: readonly string[]) => [...always, ...added] as const;
const ci = Setting.make("delivery.ci", Schema.Array(RefRule.Pattern)).pipe(
  Setting.withDefault([]),
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.withDescription(
    "Paths that count as CI beside .github/**. A change to one needs a listed person's review.",
  ),
);
export const BranchSettings = { relationship, ci };

export function matches(repository: Path, object: string, branch: Ref.BranchName) {
  if (!object.startsWith(prefix(repository))) return false;
  const pattern = object.slice(prefix(repository).length);
  // A final recursive wildcard needs at least one child, even below a wildcard prefix.
  const glob = Glob.make(pattern.endsWith("/**") ? pattern + "/*" : pattern);
  return Glob.match(glob, branch);
}
