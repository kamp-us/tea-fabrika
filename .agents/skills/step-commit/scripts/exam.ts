// exam.ts: which of some paths are exam paths, by the globs of an exam-paths.json. Today's lead tooling, run on our own laptop; it is not product.
//
//   node exam.ts <exam-paths.json> <path>...
//                               prints `path<TAB>glob` for each path that is an exam path (the first glob that fits);
//                               exit 1 when it printed any, 0 when none, 2 when the list cannot be read
//
// stepcommit.ts imports `examHits` and `parseGlobs`; plancheck.sh, box.sh and loosening.sh, drive.ts and ci/typecheck.ts run this
// command line. This file imports no library on purpose: it starts in about 30 ms, where a program that loads Effect takes ten times
// that, and loosening.sh starts it once for each path it reads.
import { readFileSync } from "node:fs"; // edge: reads the one list it is given, in a program that loads no library

/** One glob of the list: a path is an exam path when a glob fits it. */
export type Glob = string;

const SPECIAL = /[.*+?^${}()|[\]\\/-]/g;

/**
 * The regular expression one glob means: `**` followed by `/` is any folders (or none), `**` alone is anything,
 * `*` is anything but a slash, and every other character is itself. A newline is the one character `.` does not
 * match, and one at the very end is no part of the path: both as a path's matcher has always read it.
 */
const globRegex = (glob: Glob): RegExp => {
  const source = (rest: string): string => {
    if (rest === "") {
      return "";
    }

    if (rest.startsWith("**/")) {
      return `(?:[^\\n]*/)?${source(rest.slice(3))}`;
    }

    if (rest.startsWith("**")) {
      return `[^\\n]*${source(rest.slice(2))}`;
    }

    const head = rest.slice(0, 1);

    return `${head === "*" ? "[^/]*" : head.replace(SPECIAL, "\\$&")}${source(rest.slice(1))}`;
  };

  return new RegExp(`^${source(glob)}\\n?$`);
};

/** Each path that an exam glob fits, with the first glob that fits it, in the paths' order. */
export const examHits = (
  globs: ReadonlyArray<Glob>,
  paths: ReadonlyArray<string>,
): ReadonlyArray<readonly [path: string, glob: Glob]> =>
  paths.flatMap((path) => {
    const glob = globs.find((g) => globRegex(g).test(path));

    return glob === undefined ? [] : [[path, glob] as const];
  });

/** The globs of an exam-paths.json text, or `null` when it is not a list of rows that each have a `glob` text. */
export const parseGlobs = (text: string): ReadonlyArray<Glob> | null => {
  try {
    const rows: unknown = JSON.parse(text);

    if (!Array.isArray(rows)) {
      return null;
    }

    const globs = rows.map((row: unknown) =>
      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- this file loads no schema library (see its head), so a row is read by hand, and a row with no glob text is no list
      typeof row === "object" && row !== null && "glob" in row && typeof row.glob === "string" ? row.glob : null,
    );

    return globs.every((glob) => glob !== null) ? globs : null;
  } catch {
    return null;
  }
};

if (import.meta.main) {
  const [file, ...paths] = process.argv.slice(2);

  const globs = (() => {
    try {
      return file === undefined ? null : parseGlobs(readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  })();

  if (globs === null) {
    console.error(`exam: cannot read the exam list ${file ?? "(none named)"}`);
    process.exitCode = 2;
  } else {
    const hits = examHits(globs, paths);

    for (const [path, glob] of hits) {
      console.log(`${path}\t${glob}`);
    }

    process.exitCode = hits.length === 0 ? 0 : 1;
  }
}
