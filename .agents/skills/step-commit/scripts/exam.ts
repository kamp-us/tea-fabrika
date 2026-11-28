// exam.ts: which of some paths are exam paths, by the globs of an exam-paths.json. Today's lead tooling, run on our own laptop; it is not product.
//
//   node exam.ts <exam-paths.json> <path>...
//                               prints `path<TAB>glob` for each path that is an exam path (the first glob that fits);
//                               exit 1 when it printed any, 0 when none, 2 when the list cannot be read
//   node exam.ts --nul <exam-paths.json>...
//                               reads NUL-separated paths from stdin, so no path is split by a space, a tab or a newline, and
//                               asks each list about every path. For each path a list fits it prints `<list>NUL<position>NUL<glob>NUL`
//                               (both count from 0); the exit codes are the same. One process answers for all lists and paths.
//
// The matcher is this file's own translation of a glob, not `examMatcher` of next/apps/fabrika/src/exam/commits.ts: importing that file
// into the `.agents` project fails its typecheck (effect(duplicatePackage): two versions of @demlik/tea), and it loads the whole of Effect
// where this file loads nothing (about 60 ms against 350). It reads each glob as the shell tools always did, which the commits check's
// reading differs from in two cases (it also counts a control character, and `/**` at the end); both make more paths exam paths there.
// stepcommit.ts imports `examHits` and `parseGlobs`; plancheck.sh, box.sh, loosening.sh, drive.ts and ci/typecheck.ts run this command line.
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

/** For each path, the first glob that fits it, or `null`. */
const firstGlobs = (globs: ReadonlyArray<Glob>, paths: ReadonlyArray<string>): ReadonlyArray<Glob | null> => {
  const matchers = globs.map((glob) => [glob, globRegex(glob)] as const);

  return paths.map((path) => matchers.find(([, re]) => re.test(path))?.[0] ?? null);
};

/** Each path that an exam glob fits, with the first glob that fits it, in the paths' order. */
export const examHits = (
  globs: ReadonlyArray<Glob>,
  paths: ReadonlyArray<string>,
): ReadonlyArray<readonly [path: string, glob: Glob]> =>
  firstGlobs(globs, paths).flatMap((glob, i) => (glob === null ? [] : [[paths[i] ?? "", glob] as const]));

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

/** The globs of an exam-paths.json file, or `null` when it cannot be read or is no list. */
const readGlobs = (file: string): ReadonlyArray<Glob> | null => {
  try {
    return parseGlobs(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

if (import.meta.main) {
  const [first, ...rest] = process.argv.slice(2);
  const nul = first === "--nul";
  // With --nul every argument after the flag is a list and the paths come on stdin; else the first is the list and the rest are paths.
  const named = nul ? rest : first === undefined ? [] : [first];
  const paths = nul ? [] : rest;
  const lists = named.map((list) => readGlobs(list));
  const read = lists.flatMap((list) => (list === null ? [] : [list]));

  if (lists.length === 0 || read.length < lists.length) {
    console.error(`exam: cannot read the exam list ${named.join(" ") || "(none named)"}`);
    process.exitCode = 2;
  } else if (nul) {
    const given = readFileSync(0, "utf8")
      .split("\0")
      .filter((path) => path !== "");

    const found = read.flatMap((list, which) =>
      firstGlobs(list, given).flatMap((glob, i) => (glob === null ? [] : [`${which}\0${i}\0${glob}\0`])),
    );

    process.stdout.write(found.join(""));
    process.exitCode = found.length === 0 ? 0 : 1;
  } else {
    const hits = examHits(read[0] ?? [], paths);

    for (const [path, glob] of hits) {
      console.log(`${path}\t${glob}`);
    }

    process.exitCode = hits.length === 0 ? 0 : 1;
  }
}
