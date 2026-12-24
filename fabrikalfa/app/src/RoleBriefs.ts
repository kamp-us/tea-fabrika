/** What the project tells every agent of one role, before any work: a Markdown file for each role, in the pack that `kalfa` was built with. */
import { Result, Schema } from "effect";

const Role = Schema.Literals(["planner", "builder", "reviewer"]);
export type Role = typeof Role.Type;
/** The SHA-256 of the file, so `sha256sum` says which brief a saved turn used. */
export const Version = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("RoleBriefVersion"),
);
export type Version = typeof Version.Type;

/**
 * The first role whose brief this build cannot use, or a role whose saved text is `lost`: gone, or not the one of its version. No job starts
 * then. `fault` is for the project's log.
 */
export class NoRoleBrief extends Schema.TaggedError<NoRoleBrief>()("NoRoleBrief", {
  role: Role,
  fault: Schema.Literals(["missing", "blank", "encoding", "lost"]),
}) {}

/** The word that `plan_work` and `edit` have for it. Each says its own sentence for the room. */
export const noBrief = <R extends Role>(role: R) => `no_${role}_brief` as const;

/** The text of each role in the Markdown files of a pack, or the first one that is not there, has no words or is not plain text. */
export const roleBriefs = (
  documents: readonly { readonly path: string; readonly bytes: Uint8Array }[],
) =>
  Result.gen(function* () {
    const textOf = (role: Role) =>
      Result.gen(function* () {
        const refuse = (fault: NoRoleBrief["fault"]) => () => new NoRoleBrief({ role, fault });
        const file = documents.find(({ path }) => path === `role-briefs/${role}.md`);
        const { bytes } = yield* Result.fromNullishOr(file, refuse("missing"));
        const text = yield* Result.try({
          // The mark that a file may start with stays, so the text has the version of its file.
          try: () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
          catch: refuse("encoding"),
        });
        return text.trim() === "" ? yield* Result.fail(refuse("blank")()) : text;
      });
    return {
      planner: yield* textOf("planner"),
      builder: yield* textOf("builder"),
      reviewer: yield* textOf("reviewer"),
    };
  });
/** The three texts of this build, or why no job can start on it. */
export type RoleBriefs = ReturnType<typeof roleBriefs>;
