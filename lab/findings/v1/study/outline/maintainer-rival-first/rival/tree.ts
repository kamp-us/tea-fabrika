/**
 * The tree of the outline, as plain data and pure functions. No API of the rival is used here.
 *
 * The whole tree is one flat list. Each item names its parent in `under` (`null` is the top level).
 * The order of siblings is the order they have in the list. So a position (`at`) is never saved: it is counted.
 */
export interface Item {
  readonly id: number;
  readonly text: string;
  readonly under: number | null;
}
export type Tree = ReadonlyArray<Item>;

export const find = (tree: Tree, id: number) => tree.find((item) => item.id === id);
/** The children of one parent, in order. */
export const childrenOf = (tree: Tree, under: number | null) =>
  tree.filter((item) => item.under === under);
/** The position of an item among its siblings. */
export const placeOf = (tree: Tree, item: Item) =>
  childrenOf(tree, item.under).findIndex((each) => each.id === item.id);
/** The ids from the top level down to the item, the item last. */
export const pathTo = (tree: Tree, item: Item): ReadonlyArray<number> => {
  const parent = item.under === null ? undefined : find(tree, item.under);
  return parent === undefined ? [item.id] : [...pathTo(tree, parent), item.id];
};
/** The item and everything below it, in reading order. `depth` is that of the item itself. */
export const below = (
  tree: Tree,
  item: Item,
  depth = 0,
): ReadonlyArray<{ readonly item: Item; readonly depth: number }> => [
  { item, depth },
  ...childrenOf(tree, item.id).flatMap((child) => below(tree, child, depth + 1)),
];
/** Every item in reading order, with its depth. */
export const reading = (tree: Tree) => childrenOf(tree, null).flatMap((item) => below(tree, item));

/**
 * Puts an item among the children of `under` so that it ends at position `at`. Its children are not touched:
 * they name it by id, so they come with it. The caller has checked `under` and `at`.
 */
export const place = (tree: Tree, item: Item, under: number | null, at: number): Tree => {
  const rest = tree.filter((each) => each.id !== item.id);
  const moved = { ...item, under };
  const after = childrenOf(rest, under)[at];
  if (after === undefined) return [...rest, moved];
  const index = rest.findIndex((each) => each.id === after.id);
  return [...rest.slice(0, index), moved, ...rest.slice(index)];
};

/**
 * A removed branch, as it was: the item the `remove` named comes first, then all below it in reading order.
 * `at` is the position the first one had. Its `under` still names its old parent.
 */
export interface Branch {
  readonly at: number;
  readonly items: Tree;
}
/** Puts a removed branch back: under its old parent, or last at the top level when that parent is gone. */
export const putBack = (tree: Tree, branch: Branch) => {
  const [top, ...rest] = branch.items as readonly [Item, ...Array<Item>];
  const home = top.under === null || find(tree, top.under) !== undefined;
  const under = home ? top.under : null;
  const most = childrenOf(tree, under).length;
  const at = home ? Math.min(branch.at, most) : most;
  return { under, at, tree: [...place(tree, top, under, at), ...rest] };
};
