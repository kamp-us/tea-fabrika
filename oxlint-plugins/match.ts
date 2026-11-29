// What the rules here share: asking a piece of syntax the same question the old GritQL patterns
// asked. They worked on text-like shapes, so `Effect.all(x)` matched and `Effect?.all(x)`,
// `Effect.all<T>(x)` and `x.Effect.all(y)` did not. The rules keep that exactly: README.md says how
// that was measured.
import { matchesGlob } from "node:path";
import type { Context, CreateRule, ESTree, Variable, Visitor } from "@oxlint/plugins";
import { Array as Arr, Predicate } from "effect";

type Source = Context["sourceCode"];

export type Node = ESTree.Node;

/** `Context.Tag` for that plain member, `process.env.X` for a longer one. `null` for any other shape. */
export const dotted = (node: Node): string | null => {
  if (node.type === "Identifier" || node.type === "JSXIdentifier") {
    return node.name;
  }

  if (node.type === "TSQualifiedName") {
    const left = dotted(node.left);

    return left === null ? null : `${left}.${node.right.name}`;
  }

  if (node.type === "JSXMemberExpression") {
    const object = dotted(node.object);

    return object === null ? null : `${object}.${node.property.name}`;
  }

  if (node.type !== "MemberExpression" || node.computed || node.optional) {
    return null;
  }

  if (node.property.type !== "Identifier") {
    return null;
  }

  const object = dotted(node.object);

  return object === null ? null : `${object}.${node.property.name}`;
};

/** The written name of a call that carries no type arguments and no `?.`: `Effect.all`, `tell`. */
export const plainCall = (node: Node): string | null =>
  node.type === "CallExpression" && !node.optional && node.typeArguments == null ? dotted(node.callee) : null;

/** A plain member on the left of a write: `a.b = 1`, `a.b++`, `[a.b] = c`, `for (a.b of c)`. */
export const isWritten = (node: Node): boolean => {
  // SAFETY: oxlint hands every visited node its `parent`, and a written member always sits inside another node.
  const { parent } = node as Node & { readonly parent: Node };

  switch (parent.type) {
    case "AssignmentExpression":
    case "AssignmentPattern":
    case "ForInStatement":
    case "ForOfStatement":
      return parent.left === node;
    case "UpdateExpression":
    case "ArrayPattern":
    case "RestElement":
      return true;
    case "Property":
      return parent.value === node && parent.parent.type === "ObjectPattern";
    default:
      return false;
  }
};

/** The pairs of parentheses written around a node, not counting a call's own. */
export const grouped = (source: Source, node: Node): number => {
  let pairs = 0;
  let before = source.getTokenBefore(node);
  let after = source.getTokenAfter(node);

  while (before?.value === "(" && after?.value === ")") {
    pairs++;
    before = source.getTokenBefore(before);
    after = source.getTokenAfter(after);
  }

  // SAFETY: a node a rule visits is never the Program itself here, so oxlint has set its `parent`.
  const { parent } = node as Node & { readonly parent: Node };

  if ((parent.type === "CallExpression" || parent.type === "NewExpression") && pairs > 0) {
    const sole = parent.arguments.length === 1 && parent.arguments[0] === node;
    const close = source.getLastToken(parent);
    const comma = close !== null && source.getTokenBefore(close)?.value === ",";

    if (sole && !comma) {
      pairs--;
    }
  }

  return pairs;
};

/**
 * The linted file's path from where oxlint runs, with `/` between folders: `next/apps/fabrika/brain.ts`.
 * `pnpm lint` runs at the top of the repo, so a rule's edge list names a file by its whole path
 * there. Run from anywhere else, no file is an edge, so the rule fires more, never less.
 */
export const pathIn = (context: Context): string => {
  const from = context.cwd.endsWith("/") ? context.cwd : `${context.cwd}/`;

  return context.filename.startsWith(from) ? context.filename.slice(from.length) : context.filename;
};

/**
 * Whether a file is held to `next/`'s rules: `next/` itself, and the lead tooling under `.agents/`,
 * which agents read and copy (lead tooling under .agents/ follows next/'s code rules).
 */
export const heldToNext = (file: string): boolean => file.startsWith("next/") || file.startsWith(".agents/");

/** The import an identifier is bound to: its source and the name it imports (`*` for a namespace). `null` for anything that is not an import. */
export const imported = (variable: Variable | undefined): { readonly from: string; readonly name: string } | null => {
  const def = variable?.defs[0];

  if (def === undefined || def.type !== "ImportBinding" || def.parent?.type !== "ImportDeclaration") {
    return null;
  }

  const from = def.parent.source.value;
  const spec = def.node;

  if (spec.type === "ImportNamespaceSpecifier") {
    return { from, name: "*" };
  }

  if (spec.type === "ImportSpecifier") {
    return { from, name: spec.imported.type === "Identifier" ? spec.imported.name : String(spec.imported.value) };
  }

  return null;
};

/** The local names a file imports from Effect: `Effect` in `import {Effect} from "effect"`. */
export const effectNames = (program: ESTree.Program): ReadonlySet<string> => {
  const names = new Set<string>();

  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration") {
      continue;
    }

    const from = statement.source.value;

    if (from !== "effect" && !from.startsWith("effect/") && !from.startsWith("@effect/")) {
      continue;
    }

    for (const spec of statement.specifiers) {
      names.add(spec.local.name);
    }
  }

  return names;
};

/** Each ancestor of a node, nearest first. */
export function* ancestors(node: Node): Generator<Node> {
  // SAFETY: oxlint sets `parent` on every node it visits, and it is null only on the Program.
  let at = (node as Node & { readonly parent?: Node | null }).parent;

  while (at != null) {
    yield at;
    // SAFETY: each ancestor oxlint hands back carries its own `parent`, null once the walk reaches the Program.
    at = (at as Node & { readonly parent?: Node | null }).parent;
  }
}

/** A string literal in the source, with its quotes: `"a"`. */
export const quoted = (node: Node): string | null =>
  node.type === "Literal" && Predicate.isString(node.value) ? node.raw : null;

/** The empty string, in either quote, with no parentheses around it. */
export const isEmptyString = (source: Source, node: Node | null): boolean =>
  node !== null && quoted(node)?.length === 2 && grouped(source, node) === 0;

/** Every node under one, the node included. */
export function* below(node: Node): Generator<Node> {
  yield node;

  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") {
      continue;
    }

    // Only a node has a string `type`: a primitive, null or a plain list of numbers has none.
    for (const part of Arr.isArray(value) ? value : [value]) {
      if (Predicate.isString(part?.type)) {
        yield* below(part);
      }
    }
  }
}

/** A rule that refuses any plain use of some dotted names, in values and in types. */
export const banNames =
  (messages: Readonly<Record<string, string>>) =>
  (context: Context): Visitor => {
    const check = (node: Node) => {
      const name = dotted(node);
      const message = name === null ? undefined : messages[name];

      if (message !== undefined && !isWritten(node)) {
        context.report({ node, message });
      }
    };

    return {
      MemberExpression: check,
      TSQualifiedName: check,
      // `<Redacted.value />`. The opening tag is enough: a closing tag says it a second time.
      JSXMemberExpression(node) {
        // SAFETY: a JSX member name always sits inside an opening or closing tag, which oxlint gives as its `parent`.
        if ((node as Node & { readonly parent: Node }).parent.type !== "JSXClosingElement") {
          check(node);
        }
      },
    };
  };

/**
 * Where a match starts in a file's text: its offset and length in UTF-16 units, its line from 1 and its column from 1.
 * The column counts UTF-8 bytes from the line's start, as oxlint's own report counts it, so both print the same `file:line:column`.
 */
export interface Place {
  readonly index: number;
  readonly length: number;
  readonly line: number;
  readonly column: number;
}

const UTF8 = new TextEncoder();

/** Each match of a global pattern in the text, placed by line and column. */
export const placesOf = (text: string, pattern: RegExp): ReadonlyArray<Place> => {
  const places: Array<Place> = [];
  let line = 1;
  let start = 0;
  let at = 0;

  for (const found of text.matchAll(pattern)) {
    // The matches come in order, so the line count only moves forward.
    for (; at < found.index; at++) {
      if (text[at] === "\n") {
        line++;
        start = at + 1;
      }
    }

    const column = UTF8.encode(text.slice(start, found.index)).length + 1;
    places.push({ index: found.index, length: found[0].length, line, column });
  }

  return places;
};

/**
 * The globs a text rule's config leaves out, `["error", { "allow": ["patches/**"] }]`, read from its options. A file
 * whose path from the top of the repo matches one is skipped by that rule alone (`node:path`'s `matchesGlob`, whole path).
 */
export const allowGlobs = (options: ReadonlyArray<unknown>): ReadonlyArray<string> => {
  const [given] = options;

  if (!Predicate.isObject(given) || !("allow" in given) || !Arr.isArray(given.allow)) {
    return [];
  }

  return Arr.filter(given.allow, Predicate.isString);
};

/** Whether a path from the top of the repo matches one of the globs. */
export const allowedBy = (globs: ReadonlyArray<string>, file: string): boolean =>
  Arr.some(globs, (glob) => matchesGlob(file, glob));

/** A rule that reports each place `find` gives in the source text, unless the file is on its `allow` list. */
export const textRule = (find: (text: string) => ReadonlyArray<Place>, message: string): CreateRule => ({
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: { allow: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    if (allowedBy(allowGlobs(context.options), pathIn(context))) {
      return {};
    }

    const source = context.sourceCode;

    return {
      Program() {
        for (const place of find(source.text)) {
          context.report({
            loc: {
              start: source.getLocFromIndex(place.index),
              end: source.getLocFromIndex(place.index + place.length),
            },
            message,
          });
        }
      },
    };
  },
});
