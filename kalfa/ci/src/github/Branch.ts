/**
 * CI's branch: the branch the GitHub host makes at a build's commit, named from the build id, and the build a branch name reads back as.
 *
 * **Details**
 *
 * A build id holds letters, digits, `-`, `_`, `.` and `:`. Git refuses `:` and `..` in a ref and a part that starts with `.`, so each character is written
 * as itself except `_` as `__`, `:` as `_c` and `.` as `_d`. The text is cut into parts of at most 200 characters joined by `/`, since one part of a ref is
 * one file name, at most 255 bytes on the common file systems. The two directions are one bijection: `build` reads back exactly the names `branch` makes.
 */
import { Option, Schema } from "effect";

import { BuildId } from "../Build.ts";

/**
 * Schema for the prefix of CI's branches: one or more ref parts of letters, digits and `-`, joined by `/`.
 *
 * @category models
 */
export const BranchPrefix = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9-]+(?:\/[A-Za-z0-9-]+)*$/u),
)
  .annotate({
    title: "a branch prefix with one or more nonempty parts",
    description:
      "Separate parts with a single slash (/), as in kalfa-ci or build/check-2. Use only ASCII letters, digits and hyphens (-) in each part.",
  })
  .pipe(Schema.brand("@kalfa/ci/github/BranchPrefix"));

export type BranchPrefix = typeof BranchPrefix.Type;

/** The longest part of a ref CI writes: one file name is at most 255 bytes on the common file systems, and 200 leaves room. */
const PART = 200;

const ESCAPES: Readonly<Record<string, string>> = { _: "__", ":": "_c", ".": "_d" };

const UNESCAPES: Readonly<Record<string, string>> = { _: "_", c: ":", d: "." };

const isBuildId = Schema.is(BuildId);

/**
 * The name of a build's branch under a prefix, as `kalfa-ci/build_cland-41`.
 *
 * @category constructors
 */
export const branch = (prefix: BranchPrefix, build: BuildId): string => {
  const written = [...build].map((each) => ESCAPES[each] ?? each).join("");
  const parts: Array<string> = [];

  for (let at = 0; at < written.length; at += PART) {
    parts.push(written.slice(at, at + PART));
  }

  return [prefix, ...parts].join("/");
};

// The text an escaped name stands for, or none when it holds an escape CI never writes or a character CI always escapes.
const unescape = (written: string): Option.Option<string> => {
  let text = "";

  for (let at = 0; at < written.length; at += 1) {
    const each = written.charAt(at);

    if (each === "_") {
      const meant = UNESCAPES[written.charAt(at + 1)];

      if (meant === undefined) {
        return Option.none();
      }

      text += meant;
      at += 1;
    } else if (each === "." || each === ":") {
      return Option.none();
    } else {
      text += each;
    }
  }

  return Option.some(text);
};

/**
 * The build whose branch this is under a prefix, or none when CI never made a branch of this name.
 *
 * @category destructors
 */
export const build = (prefix: BranchPrefix, name: string): Option.Option<BuildId> => {
  if (!name.startsWith(`${prefix}/`)) {
    return Option.none();
  }

  const read = unescape(
    name
      .slice(prefix.length + 1)
      .split("/")
      .join(""),
  );

  // Only the one name `branch` writes for an id reads back as it: a cut in another place, or a part too long or too short, is none.
  return Option.filter(
    read,
    (text): text is BuildId => isBuildId(text) && branch(prefix, text) === name,
  );
};
