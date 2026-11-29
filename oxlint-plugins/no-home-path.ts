// Decision 0097: an absolute home folder path is refused in every file oxlint lints, and through
// tracked-text.ts in every other tracked text file. A path names `~`, a repo-relative path or a
// stand-in such as `/home/<name>/`.
//
// A hit starts at the line's start or after a character outside `[A-Za-z0-9._~-]`, then holds
// `/home/` or `/Users/` in exactly that case, or a drive letter, `:`, a separator, `users` in any
// case and a separator (a separator is `\`, `\\` or `/`), then a name `[A-Za-z0-9_][A-Za-z0-9._-]*`.
// So `/home/<name>/`, `/home/${user}`, a bare `/home/`, GitHub's lowercase `/users/<name>` route, a
// host before the path (`example.com/home/a`) and `~/home/a` all pass. It reads the source text as
// written, comments and strings included, and reports each hit at its line and column.
//
// The config may leave files out by glob, `["error", { "allow": [...] }]`, as `fabrika/no-em-dash`
// reads its own list; each list leaves out its own rule only.
//
// no fixer: which stand-in folder fits is a judgment.
import type { CreateRule } from "@oxlint/plugins";
import { type Place, placesOf, textRule } from "./match.ts";

export const HOME_PATH_MESSAGE =
  "Write ~, a repo-relative path or a stand-in such as /home/<name>/, never a real home folder path.";

const HOME_PATH =
  /(?<![A-Za-z0-9._~-])(?:\/home\/|\/Users\/|[A-Za-z]:(?:\\\\|\\|\/)[Uu][Ss][Ee][Rr][Ss](?:\\\\|\\|\/))[A-Za-z0-9_][A-Za-z0-9._-]*/g;

/** Each home folder path in the text, at its line and column. */
export const homePaths = (text: string): ReadonlyArray<Place> => placesOf(text, HOME_PATH);

export const noHomePath: CreateRule = textRule(homePaths, HOME_PATH_MESSAGE);
