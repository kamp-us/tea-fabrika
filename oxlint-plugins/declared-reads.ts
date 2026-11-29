// Monorepo M4 (ticket 2500): turbo replays a package's cached test result while every input it hashes is unchanged, so
// a test that reads a file outside its own package must declare that file, or a change to it replays a stale pass.
// This rule flags a literal path that leaves the linted file's package, names a file or folder that exists, and is not
// declared. It judges the whole path where it is built (a `const`'s value, a call's argument, an `fs` read's path), so a
// path handed to a helper such as `read(file)` is seen as well as one handed to `readFileSync`:
//
//   another package's file   the reading package's `package.json` lists that package, in any of its four
//                            dependency fields (turbo's `^transit` edge then reruns the reader when it changes)
//   a root file               the reading package's own `turbo.json` lists `$TURBO_ROOT$/<glob>` that matches it among
//                            its `test` task's inputs, or the root `turbo.json` holds it in `globalDependencies`
//
// It names no package: a file's package is the nearest folder above it that holds a `package.json`, read from disk,
// and the root is the folder oxlint runs in (`pnpm lint` runs at the top of the repo). A file of the root package
// itself, or a read below a `node_modules` (the lockfile's hash covers those), is never flagged.
//
// A path is literal when it is built only from strings, `import.meta.dirname`, `import.meta.filename`,
// `new URL(<string>, import.meta.url)`, `join`, `resolve` and `dirname` over those, `fileURLToPath` of one, and
// `const` names bound to one. A path built from anything else, or relative to the working folder, is not seen.
//
// no fixer: whether to add a dependency or an input, or to move the test, is a judgment.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, matchesGlob, relative, resolve, sep } from "node:path";
import type { Context, CreateRule, Scope, Variable } from "@oxlint/plugins";
import type { Node } from "./match.ts";

const FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

const TURBO_ROOT = "$TURBO_ROOT$/";

/** The calls that build a path from their parts. */
const PARTS = new Set(["join", "resolve", "dirname", "fileURLToPath"]);

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const json = (file: string): Record<string, unknown> => {
  try {
    return record(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return {};
  }
};

const strings = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** The folder that owns a path: the nearest one at or above it, up to the root, that holds a `package.json`. */
const owners = new Map<string, string>();

const ownerOf = (root: string, at: string): string => {
  const known = owners.get(at);

  if (known !== undefined) {
    return known;
  }

  const found =
    at === root || !at.startsWith(root + sep)
      ? root
      : existsSync(join(at, "package.json"))
        ? at
        : ownerOf(root, dirname(at));

  owners.set(at, found);

  return found;
};

/** What one package declares: the names its manifest lists, and the root globs of its own `test` inputs. */
interface Declared {
  readonly listed: ReadonlySet<string>;
  readonly roots: ReadonlyArray<string>;
}

const declared = new Map<string, Declared>();

const declaredBy = (root: string, pkg: string): Declared => {
  const known = declared.get(pkg);

  if (known !== undefined) {
    return known;
  }

  const manifest = json(join(pkg, "package.json"));
  const inputs = strings(record(record(record(json(join(pkg, "turbo.json"))["tasks"])["test"]))["inputs"]);
  const globals = strings(json(join(root, "turbo.json"))["globalDependencies"]);

  const made: Declared = {
    listed: new Set(FIELDS.flatMap((field) => Object.keys(record(manifest[field])))),
    roots: [
      ...inputs.flatMap((input) => (input.startsWith(TURBO_ROOT) ? [input.slice(TURBO_ROOT.length)] : [])),
      ...globals,
    ],
  };

  declared.set(pkg, made);

  return made;
};

const nameOf = (pkg: string): string => {
  const name = json(join(pkg, "package.json"))["name"];

  return typeof name === "string" ? name : "";
};

const isFolder = (at: string): boolean => {
  try {
    return statSync(at).isDirectory();
  } catch {
    return false;
  }
};

/** Why a read of `target` from `pkg` is undeclared, or `null` when it is declared or stays inside. */
export const undeclared = (root: string, pkg: string, target: string): string | null => {
  // A folder that holds the package (the root, `kalfa/`) is a base that other paths are joined to, not a read.
  if (
    pkg === root ||
    target === pkg ||
    target.startsWith(pkg + sep) ||
    (pkg + sep).startsWith(target + sep) ||
    !target.startsWith(root + sep)
  ) {
    return null;
  }

  const rel = relative(root, target).split(sep).join("/");

  if (rel.split("/").includes("node_modules")) {
    return null;
  }

  const owner = ownerOf(root, isFolder(target) ? target : dirname(target));
  const mine = declaredBy(root, pkg);
  const here = relative(root, pkg).split(sep).join("/");

  if (owner !== root) {
    const name = nameOf(owner);

    return mine.listed.has(name)
      ? null
      : `This test reads ${rel}, in package ${name || relative(root, owner)}, which ${here}/package.json does not list: add it as a devDependency ("workspace:*").`;
  }

  const covered = mine.roots.some((glob) => matchesGlob(rel, glob) || matchesGlob(`${rel}/x`, glob));

  return covered
    ? null
    : `This test reads ${rel}, a root file that ${here}/turbo.json does not declare: add "${TURBO_ROOT}${rel}" to its test task's inputs.`;
};

/** The last name of a callee: `join` for `join(...)`, `path.join(...)` and `Path.join(...)`. */
const calleeName = (node: Node): string | null => {
  if (node.type === "Identifier") {
    return node.name;
  }

  if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") {
    return node.property.name;
  }

  return null;
};

const isImportMeta = (node: Node, property: string): boolean =>
  node.type === "MemberExpression" &&
  !node.computed &&
  node.object.type === "MetaProperty" &&
  node.property.type === "Identifier" &&
  node.property.name === property;

export const declaredReads: CreateRule = {
  meta: { type: "problem" },
  create(context: Context) {
    const root = context.cwd.endsWith(sep) ? context.cwd.slice(0, -1) : context.cwd;
    const file = context.filename;
    const pkg = ownerOf(root, dirname(file));

    const variable = (node: Node & { readonly name: string }): Variable | undefined => {
      let scope: Scope | null = context.sourceCode.getScope(node);

      while (scope !== null) {
        const found = scope.set.get(node.name);

        if (found !== undefined) {
          return found;
        }

        scope = scope.upper;
      }

      return undefined;
    };

    /** The literal value a node always has, or `null`. `depth` stops a name bound in a loop of names. */
    const value = (node: Node, depth = 0): string | null => {
      if (depth > 20) {
        return null;
      }

      switch (node.type) {
        case "Literal":
          return typeof node.value === "string" ? node.value : null;
        case "TemplateLiteral": {
          let out = node.quasis[0]?.value.cooked ?? "";

          for (const [i, expression] of node.expressions.entries()) {
            const part = value(expression, depth + 1);

            if (part === null) {
              return null;
            }

            out += part + (node.quasis[i + 1]?.value.cooked ?? "");
          }

          return out;
        }

        case "MemberExpression":
          return isImportMeta(node, "dirname") ? dirname(file) : isImportMeta(node, "filename") ? file : null;
        case "Identifier": {
          const def = variable(node)?.defs[0];

          if (
            def?.type !== "Variable" ||
            def.node.type !== "VariableDeclarator" ||
            def.parent?.type !== "VariableDeclaration" ||
            def.parent.kind !== "const" ||
            def.node.id.type !== "Identifier" ||
            def.node.init == null
          ) {
            return null;
          }

          return value(def.node.init, depth + 1);
        }

        case "NewExpression": {
          const [first, base] = node.arguments;

          if (node.callee.type !== "Identifier" || node.callee.name !== "URL" || first === undefined) {
            return null;
          }

          const part = value(first, depth + 1);

          return part !== null && base !== undefined && isImportMeta(base, "url") ? resolve(dirname(file), part) : null;
        }

        case "CallExpression": {
          const name = calleeName(node.callee);
          const parts = node.arguments.map((arg) => (arg.type === "SpreadElement" ? null : value(arg, depth + 1)));

          if (parts.some((part) => part === null) || parts.length === 0) {
            return null;
          }

          const given = parts.filter((part): part is string => part !== null);

          switch (name) {
            case "join":
              return join(...given);
            case "resolve":
              return isAbsolute(given[0] ?? "") ? resolve(...given) : null;
            case "dirname":
              return given.length === 1 ? dirname(given[0] ?? "") : null;
            case "fileURLToPath":
              return given.length === 1 ? (given[0] ?? null) : null;
            default:
              return null;
          }
        }

        default:
          return null;
      }
    };

    /** Whether a node builds a path from its parts, so its parent, not it, is where the whole path is judged. */
    const builds = (node: Node): boolean =>
      (node.type === "CallExpression" && PARTS.has(calleeName(node.callee) ?? "")) ||
      (node.type === "NewExpression" && node.callee.type === "Identifier" && node.callee.name === "URL") ||
      node.type === "TemplateLiteral";

    const judge = (node: Node) => {
      // SAFETY: oxlint hands every visited node its `parent`.
      const { parent } = node as Node & { readonly parent: Node | null };

      if (pkg === root || (parent !== null && builds(parent))) {
        return;
      }

      const target = value(node);

      if (target === null || !isAbsolute(target) || !existsSync(target)) {
        return;
      }

      const why = undeclared(root, pkg, resolve(target));

      if (why !== null) {
        context.report({ node, message: why });
      }
    };

    return {
      CallExpression(node) {
        if (builds(node)) {
          judge(node);
        }
      },
      NewExpression: judge,
      TemplateLiteral: judge,
      MemberExpression(node) {
        if (isImportMeta(node, "dirname") || isImportMeta(node, "filename")) {
          judge(node);
        }
      },
    };
  },
};
