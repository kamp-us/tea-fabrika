// Today's CI, serving both versions. The top folders a root rule file names. A glob that matches nothing is no error in
// oxlint, TypeScript, turbo, Stryker, a workflow's `paths`, CODEOWNERS or .gitignore: the rule just stops applying. So
// after a folder moves, each such glob is checked here for its first folder, the one part no wildcard hides. A move
// inside a top folder (`fabrikalfa/src` to `fabrikalfa/app/src`) keeps that first folder, so `unmatched` also asks a
// whole glob for one tracked path it matches.
import picomatch from "picomatch/posix.js";

/** One glob a rule file holds, with the file that holds it, so a miss can name both. */
export type Rule = { readonly file: string; readonly glob: string };

/** A first folder a rule's glob names that git tracks no path under. */
export type Miss = Rule & { readonly head: string };

/** A segment that names one folder or file: it holds no wildcard, no brace and no variable. */
const isLiteral = (segment: string): boolean => segment !== "" && !/[*?[\]{}()!$]/.test(segment);

/** The text between a brace list's `{` at index 0 and its matching `}`, and what follows the `}`. */
const braceList = (path: string): { readonly inside: string; readonly after: string } | undefined => {
  let depth = 0;

  for (let index = 0; index < path.length; index++) {
    depth += path[index] === "{" ? 1 : path[index] === "}" ? -1 : 0;

    if (depth === 0) {
      return { inside: path.slice(1, index), after: path.slice(index + 1) };
    }
  }

  return undefined;
};

/** A list's members, split at the commas that are not inside a nested brace list. */
const members = (inside: string): ReadonlyArray<string> => {
  const found: string[] = [];
  let depth = 0;
  let start = 0;

  for (let index = 0; index < inside.length; index++) {
    depth += inside[index] === "{" ? 1 : inside[index] === "}" ? -1 : 0;

    if (inside[index] === "," && depth === 0) {
      found.push(inside.slice(start, index));
      start = index + 1;
    }
  }

  return [...found, inside.slice(start)];
};

/** The folders or files a glob can start in: its first segment, or each member of a first-segment brace list. */
const named = (glob: string): ReadonlyArray<string> => {
  const path = glob.replace(/^!/, "").replace(/^\//, "");
  const list = path.startsWith("{") ? braceList(path) : undefined;

  if (list !== undefined && (list.after === "" || list.after.startsWith("/"))) {
    return members(list.inside).flatMap((member) => named(member));
  }

  const first = path.split("/")[0] ?? "";

  return isLiteral(first) ? [first] : [];
};

/** The folders or files a glob can start in, once each, in the order the glob names them. */
export const heads = (glob: string): ReadonlyArray<string> => [...new Set(named(glob))];

/** Each head of each rule that no tracked path starts with, whole segment against whole segment. */
export const missing = (rules: ReadonlyArray<Rule>, tracked: ReadonlyArray<string>): ReadonlyArray<Miss> => {
  const tops = new Set(tracked.map((path) => path.split("/")[0]));

  return rules.flatMap((rule) => heads(rule.glob).flatMap((head) => (tops.has(head) ? [] : [{ ...rule, head }])));
};

/** Every tracked file and each folder above one, since a rule may name a folder. */
const places = (tracked: ReadonlyArray<string>): ReadonlyArray<string> => {
  const found = new Set<string>();

  for (const path of tracked) {
    const parts = path.split("/");

    for (let length = 1; length <= parts.length; length++) {
      found.add(parts.slice(0, length).join("/"));
    }
  }

  return [...found];
};

/** The glob as written from the root: no negation, no anchor, no folder slash, no turbo root marker. Undefined when only a variable can say what it names. */
const pattern = (glob: string): string | undefined => {
  const bare = glob
    .replace(/^!/, "")
    .replace(/^\$TURBO_ROOT\$\//, "")
    .replace(/^\//, "")
    .replace(/\/$/, "");

  return bare === "" || bare.includes("$") ? undefined : bare;
};

/** Case-sensitive on every machine, which `node:path`'s `matchesGlob` is not on a Mac: a glob `*Test.ts` must not reach `x.test.ts`. */
const matches = (place: string, glob: string): boolean => picomatch(glob, { dot: true })(place);

/** A glob with no slash names a file or folder at any depth, as CODEOWNERS, .gitignore and oxlint read it. */
const reaches = (bare: string, place: string): boolean =>
  matches(place, bare) || (!bare.includes("/") && matches(place, `**/${bare}`));

/** A leading brace list's members, each with what follows the list, as a glob of its own. */
const alone = (glob: string): ReadonlyArray<string> => {
  const path = glob.replace(/^!/, "");
  const list = path.startsWith("{") ? braceList(path) : undefined;

  return list !== undefined && (list.after === "" || list.after.startsWith("/"))
    ? members(list.inside).map((member) => `${glob.startsWith("!") ? "!" : ""}${member}${list.after}`)
    : [];
};

/**
 * Each rule whose whole glob matches no tracked file or folder, a negation's included. A glob that matches through one
 * member of its leading brace list is still named, with that list's first member that matches nothing alone, so a dead
 * member cannot hide behind a live one.
 */
export const unmatched = (rules: ReadonlyArray<Rule>, tracked: ReadonlyArray<string>): ReadonlyArray<Rule> => {
  const all = places(tracked);
  const misses = (glob: string) => {
    const bare = pattern(glob);

    return bare !== undefined && !all.some((place) => reaches(bare, place));
  };

  return rules.flatMap((rule) => {
    const miss = misses(rule.glob) ? rule.glob : alone(rule.glob).find(misses);

    return miss === undefined ? [] : [{ ...rule, glob: miss }];
  });
};

/** A declaration file: `skipLibCheck` skips it, so a rule that reaches only these changes no check. */
const isDeclaration = (path: string): boolean => /\.d\.[cm]?ts$/.test(path);

/**
 * Each rule whose glob reaches no file a package's typecheck compiles (ticket 3535), the glob read from the root, case by
 * case, as `unmatched` reads it. A rule may match a tracked file and still change nothing: `stylelint.config.ts` is in
 * no package's `include`, and `.agents` holds one `.d.ts`.
 */
export const unreached = (rules: ReadonlyArray<Rule>, compiled: ReadonlyArray<string>): ReadonlyArray<Rule> => {
  const sources = compiled.filter((path) => !isDeclaration(path));

  return rules.filter((rule) => !sources.some((path) => matches(path, rule.glob)));
};
