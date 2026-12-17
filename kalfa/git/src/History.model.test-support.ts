// The model: what a walk, a merge base, an ancestor question and a ref read must answer, by index, so a law compares
// an adapter with the model and never with another adapter. Part of the history value; History.test-support.ts
// re-exports what the laws use.

import {
  type History,
  type Node,
  type Texture,
  Draw,
  type Shape,
  CRISS,
} from "./History.draw.test-support.ts";
import { byBytes, type FlatSignature, TREE_ID, utf8 } from "./History.values.test-support.ts";

// ---------------------------------------------------------------------------------------------------------
// The model: what each call must answer, by index
// ---------------------------------------------------------------------------------------------------------

/** Every commit the tips reach, themselves included. */
const reach = (history: History, tips: ReadonlyArray<number>): ReadonlySet<number> => {
  const seen = new Set<number>();
  const todo = [...tips];

  for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
    if (seen.has(next)) {
      continue;
    }

    seen.add(next);
    todo.push(...(history.nodes[next]?.parents ?? []));
  }

  return seen;
};

export const walkModel = (
  history: History,
  include: ReadonlyArray<number>,
  exclude: ReadonlyArray<number>,
): ReadonlyArray<number> => {
  const hidden = reach(history, exclude);

  return [...reach(history, include)].filter((i) => !hidden.has(i)).sort((a, b) => a - b);
};

/** The maximal common ancestors: common ones that no other common one reaches through its parents. */
export const basesModel = (history: History, a: number, b: number): ReadonlyArray<number> => {
  const fromA = reach(history, [a]);
  const common = [...reach(history, [b])].filter((i) => fromA.has(i));

  return common
    .filter((c) => !common.some((d) => d !== c && reach(history, [d]).has(c)))
    .sort((x, y) => x - y);
};

export const isAncestorModel = (history: History, ancestor: number, descendant: number): boolean =>
  reach(history, [descendant]).has(ancestor);

/** Whether every commit of `order` comes after each of its parents that is in `order`. */
export const parentsFirst = (history: History, order: ReadonlyArray<number>): boolean =>
  order.every((commit, position) =>
    (history.nodes[commit]?.parents ?? []).every((parent) => {
      const place = order.indexOf(parent);

      return place === -1 || place < position;
    }),
  );

/** The one order a set has when it is a single line of commits, or undefined when it is not one. */
export const lineOrder = (
  history: History,
  set: ReadonlyArray<number>,
): ReadonlyArray<number> | undefined => {
  const inside = new Set(set);
  const parentIn = (i: number): ReadonlyArray<number> =>
    (history.nodes[i]?.parents ?? []).filter((p) => inside.has(p));
  const childCount = (i: number): number => set.filter((c) => parentIn(c).includes(i)).length;
  const roots = set.filter((i) => parentIn(i).length === 0);

  if (roots.length !== 1 || set.some((i) => parentIn(i).length > 1 || childCount(i) > 1)) {
    return undefined;
  }

  const order: Array<number> = [];
  let current: number | undefined = roots[0];

  while (current !== undefined) {
    order.push(current);
    const from: number = current;
    current = set.find((c) => parentIn(c).includes(from));
  }

  return order.length === set.length ? order : undefined;
};

/** The refs a `readRefs(under)` answers: `under` itself and every ref below `under/`, sorted by UTF-8 bytes. */
export const refsModel = (
  history: History,
  under: string,
): ReadonlyArray<{ readonly name: string; readonly commit: number }> =>
  history.refs
    .filter((ref) => ref.name === under || ref.name.startsWith(`${under}/`))
    .sort((a, b) => byBytes(a.name, b.name));

/** The names `readRefs` is asked for: each ref, each folder above a ref (two parts or more), a text-prefix trap, and none. */
export const refQueries = (history: History): ReadonlyArray<string> => {
  const folders = history.refs.flatMap((ref) => {
    const parts = ref.name.split("/");

    return Array.from({ length: Math.max(0, parts.length - 2) }, (_, i) =>
      parts.slice(0, i + 2).join("/"),
    );
  });

  return [
    ...new Set([
      ...history.refs.map((ref) => ref.name),
      ...folders,
      "refs/heads",
      "refs/heads/z-",
      "refs/nothing/here",
    ]),
  ];
};

/** A commit object's size in bytes, as git writes it: the empty tree, the parents, both idents, a blank line, the message. */
export const objectSize = (node: Node, parentIds: ReadonlyArray<string>): number => {
  const ident = (flat: FlatSignature): string =>
    `${flat.name} <${flat.email}> ${flat.seconds} ${flat.offset}`;

  const head = [
    `tree ${TREE_ID}`,
    ...parentIds.map((id) => `parent ${id}`),
    `author ${ident(node.author)}`,
    `committer ${ident(node.committer)}`,
  ].join("\n");

  return utf8(`${head}\n\n${node.message}`).length;
};

interface Range {
  readonly label: string;
  readonly include: ReadonlyArray<number>;
  readonly exclude: ReadonlyArray<number>;
}

export const RANGE_CLASSES = [
  "one tip, nothing excluded",
  "exclude reaches the include",
  "include equal to exclude",
  "an include an exclude reaches",
  "several includes sharing history",
  "own commits of a branch",
] as const;

/** Ranges drawn from a history (at least one commit), one for each class above. */
export const drawRanges = (history: History, texture: Texture, k: number): ReadonlyArray<Range> => {
  const n = history.nodes.length;
  const draw = new Draw({ ...texture, nums: [...texture.nums.slice(k % 32), ...texture.nums] });
  const a = draw.int(n);
  const b = draw.int(n);
  const c = draw.int(n);
  const descendant = history.nodes.findIndex((_, i) => reach(history, [i]).has(a) && i !== a);

  return [
    { label: "one tip, nothing excluded", include: [a], exclude: [] },
    {
      label: "exclude reaches the include",
      include: [a],
      exclude: [descendant === -1 ? a : descendant],
    },
    { label: "include equal to exclude", include: [a, b], exclude: [a, b] },
    {
      label: "an include an exclude reaches",
      include: [...new Set([a, b])],
      exclude: [descendant === -1 ? a : descendant],
    },
    { label: "several includes sharing history", include: [...new Set([a, b, c])], exclude: [] },
    { label: "own commits of a branch", include: [a], exclude: [b] },
  ];
};

interface Pair {
  readonly kind: "plain" | "self" | "ancestor" | "unrelated" | "criss-cross";
  readonly a: number;
  readonly b: number;
}

export const PAIR_KINDS = ["plain", "self", "ancestor", "unrelated", "criss-cross"] as const;

/** Pairs of commits for merge-base and ancestor questions, each tagged with the class it reaches. */
export const drawPairs = (shape: Shape, texture: Texture, k: number): ReadonlyArray<Pair> => {
  const { label, history } = shape;
  const n = history.nodes.length;

  if (n === 0) {
    return [];
  }

  const draw = new Draw({
    ...texture,
    nums: [...texture.nums.slice((k * 3) % 32), ...texture.nums],
  });

  const pairs: Array<Pair> = [
    { kind: "plain", a: draw.int(n), b: draw.int(n) },
    { kind: "plain", a: draw.int(n), b: draw.int(n) },
    { kind: "self", a: n - 1, b: n - 1 },
  ];

  const child = history.nodes.findIndex((node) => node.parents.length > 0);
  const parent = history.nodes[child]?.parents[0];

  if (child !== -1 && parent !== undefined) {
    pairs.push({ kind: "ancestor", a: parent, b: child });
  }

  if (label === "a criss-cross") {
    pairs.push({ kind: "criss-cross", a: CRISS.first, b: CRISS.second });
  }

  if (label === "two unrelated roots" || label === "three unrelated roots") {
    const first = history.nodes.findIndex((node) => node.parents.length === 0);
    pairs.push({ kind: "unrelated", a: first, b: n - 1 });
  }

  return pairs;
};
