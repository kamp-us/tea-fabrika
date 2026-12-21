import type { RepositoryPath } from "@kalfa/codehost";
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

const relationship = (repository: Path) =>
  Schema.Struct({
    subject: Schema.TemplateLiteral(["program:", Schema.String]).check(
      Schema.isPattern(/^program:[^\s#:/]+(?:\/[^\s#:/]+)+$/u),
    ),
    relation: Schema.Literal("pusher"),
    object: Schema.TemplateLiteral(["branches:", Schema.String]).check(
      Schema.makeFilter(
        (text) =>
          text.startsWith(prefix(repository)) && valid(text.slice(prefix(repository).length)),
        { title: "a branch pattern in this repository" },
      ),
    ),
  });
export type Row = ReturnType<typeof relationship>["Type"];

const relationships = (repository: Path) =>
  Setting.make("relationships", Schema.Array(relationship(repository))).pipe(
    Setting.withDefault([]),
    Setting.files(["repo"]),
    Setting.fileOnly,
    Setting.withDescription("Programs allowed to push branches in this repository."),
  );
export const BranchSettings = { relationship, relationships };

export function matches(repository: Path, object: string, branch: Ref.BranchName) {
  if (!object.startsWith(prefix(repository))) return false;
  const pattern = object.slice(prefix(repository).length);
  // A final recursive wildcard needs at least one child, even below a wildcard prefix.
  const glob = Glob.make(pattern.endsWith("/**") ? pattern + "/*" : pattern);
  return Glob.match(glob, branch);
}
