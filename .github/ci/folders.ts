// Today's CI, serving both versions. The top folders a root rule file names. A glob that matches nothing is no error in
// oxlint, TypeScript, turbo, Stryker, a workflow's `paths`, CODEOWNERS or .gitignore: the rule just stops applying. So
// after a folder moves, each such glob is checked here for its first folder, the one part no wildcard hides.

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
