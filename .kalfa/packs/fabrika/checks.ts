import { CommitId as Id } from "@kalfa/git/CommitId";
import { Program } from "@kalfa/program";

/**
 * A full commit id, as git defines it. A script hands a checked commit only to an input with this very check, or to one that takes any text.
 * An equal check written again is refused.
 */
export const CommitId = Id.schema.annotate({ identifier: "commit" });

/**
 * One or more full commit ids. A script hands such a list only to an input with this very check: an equal check written again is refused, and so is
 * a plain list. Its type is any list, so a caller may hand over one it made first.
 */
export const CommitIds = Program.Schema.Array(CommitId).check(Program.Schema.isMinLength(1));
