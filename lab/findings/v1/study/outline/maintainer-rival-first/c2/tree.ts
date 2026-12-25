/**
 * The outline as plain data, and the questions and changes over it. Nothing here knows about the API.
 *
 * The whole outline is one list. An item names its parent (`under`), and the order of the list is the order of
 * the children of each parent. So a position (`at`) is never stored: it is counted, and it can have no gap.
 */
export interface Item {
  readonly id: number;
  readonly text: string;
  /** The parent's id, or `null` at the top level. */
  readonly under: number | null;
}
export type Tree = ReadonlyArray<Item>;

export const find = (tree: Tree, id: number) => tree.find((item) => item.id === id);

export const childrenOf = (tree: Tree, under: number | null) =>
  tree.filter((item) => item.under === under);

/** The position of an item among the children of its parent, from 0. */
export const positionOf = (tree: Tree, item: Item) =>
  childrenOf(tree, item.under).findIndex((each) => each.id === item.id);

/** An item as the outside sees it: with its place. */
export const placed = (tree: Tree, item: Item) => ({ ...item, at: positionOf(tree, item) });

/** The ids from the top level down to the item, the item last. */
export const pathTo = (tree: Tree, item: Item): ReadonlyArray<number> => {
  const parent = item.under === null ? undefined : find(tree, item.under);
  return parent === undefined ? [item.id] : [...pathTo(tree, parent), item.id];
};

/** The item and everything below it, in reading order, each with its depth. */
const walk = (
  tree: Tree,
  under: number | null,
  depth: number,
): ReadonlyArray<Item & { readonly depth: number }> =>
  childrenOf(tree, under).flatMap((item) => [
    { ...item, depth },
    ...walk(tree, item.id, depth + 1),
  ]);

/** Every item in reading order: a parent, then all below it, then its next sibling. */
export const reading = (tree: Tree) => walk(tree, null, 0);

/** The ids of everything below an item, not the item itself. */
export const below = (tree: Tree, id: number) => walk(tree, id, 0).map((item) => item.id);

/** A new item, last among the children of its parent. */
export const append = (tree: Tree, item: Item): Tree => [...tree, item];

/**
 * Takes the item out and puts it among the children of `under` so that it ends at position `at`.
 * The items below it keep naming it as their parent, so they come with it.
 */
export const place = (tree: Tree, item: Item, under: number | null, at: number): Tree => {
  const rest = tree.filter((each) => each.id !== item.id);
  const next = childrenOf(rest, under)[at];
  const moved = { ...item, under };
  if (next === undefined) return [...rest, moved];
  const index = rest.indexOf(next);
  return [...rest.slice(0, index), moved, ...rest.slice(index)];
};

/** The tree without these ids. */
export const without = (tree: Tree, ids: ReadonlyArray<number>): Tree =>
  tree.filter((item) => !ids.includes(item.id));

/** A removed branch, as it was. `top` is the item the `remove` named, with its old parent. `at` is its old position. */
export interface Branch {
  readonly top: Item;
  readonly at: number;
  /** Everything below the top, in the order of the list. */
  readonly below: Tree;
}
export const branchOf = (tree: Tree, top: Item): Branch => {
  const ids = below(tree, top.id);
  return {
    top,
    at: positionOf(tree, top),
    below: tree.filter((item) => ids.includes(item.id)),
  };
};
/** The ids of a whole branch, rising. */
export const idsOf = (branch: Branch) =>
  [branch.top, ...branch.below].map(({ id }) => id).toSorted((a, b) => a - b);
/** Puts a removed branch back: under its old parent, or last at the top level when that parent is gone. */
export const putBack = (tree: Tree, { at: old, below, top }: Branch) => {
  const home = top.under === null || find(tree, top.under) !== undefined;
  const under = home ? top.under : null;
  const most = childrenOf(tree, under).length;
  const at = home ? Math.min(old, most) : most;
  return { under, at, tree: [...place(tree, top, under, at), ...below] };
};
