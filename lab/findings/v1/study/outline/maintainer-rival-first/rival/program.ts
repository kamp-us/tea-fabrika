/**
 * The outline as one rival program: the model, the five inputs, the five questions and the four announcements.
 * The rules of each input are in its `run`, in the order `../../SPEC.md` gives its failures.
 */
import { Schema } from "effect";

import * as Machine from "../../../../rival/Machine.ts";
import {
  below,
  childrenOf,
  find,
  pathTo,
  place,
  placeOf,
  putBack,
  reading,
  type Tree,
} from "./tree.ts";

const Id = Schema.Int;
const Parent = Schema.NullOr(Id);
const Placed = Schema.Struct({ id: Id, under: Parent, at: Schema.Int });
const Whole = Schema.Struct({ id: Id, text: Schema.String, under: Parent, at: Schema.Int });

export class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}
export class NoItem extends Schema.TaggedError<NoItem>()("NoItem", { id: Schema.Number }) {}
export class Cycle extends Schema.TaggedError<Cycle>()("Cycle", { id: Id, under: Id }) {}
export class NoPlace extends Schema.TaggedError<NoPlace>()("NoPlace", {
  at: Schema.Number,
  most: Schema.Int,
}) {}
export class NoSiblingAbove extends Schema.TaggedError<NoSiblingAbove>()("NoSiblingAbove", {
  id: Id,
}) {}

/** The id was removed as part of a larger branch. `top` is the id the `remove` named: restore that one. */
export class NotTop extends Schema.TaggedError<NotTop>()("NotTop", { id: Id, top: Id }) {}

const Items = Schema.Array(Schema.Struct({ id: Id, text: Schema.String, under: Parent }));
/**
 * `items` is the tree (see `tree.ts`). `next` is the id the next add gets. It only goes up.
 * `gone` holds the removed branches that can be restored, oldest remove first (see `Branch` in `tree.ts`).
 * A record from before `restore` has no such key, so it is optional: read it as `gone = []`.
 */
const M = Machine.model({
  items: Items,
  next: Id,
  gone: Schema.optionalKey(Schema.Array(Schema.Struct({ at: Schema.Int, items: Items }))),
});

/** The ids of some items, rising. */
const rising = (items: Tree) => items.map(({ id }) => id).toSorted((a, b) => a - b);

export const outline = Machine.make("outline", {
  model: M.fields,
  init: () => ({ items: [], next: 1 }),
  inputs: {
    add: M.input({
      payload: { text: Schema.String, under: Schema.NullOr(Schema.Number) },
      success: Whole,
      error: Schema.Union([Empty, NoItem]),
      run: ({ items, next }, { text, under }) => {
        if (text.trim() === "") return Machine.fail(new Empty());
        if (under !== null && find(items, under) === undefined)
          return Machine.fail(new NoItem({ id: under }));
        const at = childrenOf(items, under).length;
        return {
          model: { items: [...items, { id: next, text, under }], next: next + 1 },
          answer: { id: next, text, under, at },
          events: [["added", { id: next, under, at }]],
        };
      },
    }),
    move: M.input({
      payload: { id: Schema.Number, under: Schema.NullOr(Schema.Number), at: Schema.Number },
      success: Placed,
      error: Schema.Union([NoItem, Cycle, NoPlace]),
      run: ({ items }, { id, under, at }) => {
        const item = find(items, id);
        if (item === undefined) return Machine.fail(new NoItem({ id }));
        if (under !== null) {
          const parent = find(items, under);
          if (parent === undefined) return Machine.fail(new NoItem({ id: under }));
          if (pathTo(items, parent).includes(id)) return Machine.fail(new Cycle({ id, under }));
        }
        const most = childrenOf(items, under).filter((each) => each.id !== id).length;
        if (!Number.isInteger(at) || at < 0 || at > most)
          return Machine.fail(new NoPlace({ at, most }));
        const answer = { id, under, at };
        if (item.under === under && placeOf(items, item) === at) return { answer };
        return {
          model: { items: place(items, item, under, at) },
          answer,
          events: [["moved", answer]],
        };
      },
    }),
    indent: M.input({
      payload: { id: Schema.Number },
      success: Placed,
      error: Schema.Union([NoItem, NoSiblingAbove]),
      run: ({ items }, { id }) => {
        const item = find(items, id);
        if (item === undefined) return Machine.fail(new NoItem({ id }));
        const above = childrenOf(items, item.under)[placeOf(items, item) - 1];
        if (above === undefined) return Machine.fail(new NoSiblingAbove({ id }));
        const answer = { id, under: above.id, at: childrenOf(items, above.id).length };
        return {
          model: { items: place(items, item, answer.under, answer.at) },
          answer,
          events: [["moved", answer]],
        };
      },
    }),
    remove: M.input({
      payload: { id: Schema.Number },
      success: Schema.Struct({ removed: Schema.Array(Id) }),
      error: NoItem,
      run: ({ gone = [], items }, { id }) => {
        const item = find(items, id);
        if (item === undefined) return Machine.fail(new NoItem({ id }));
        const branch = below(items, item).map((each) => each.item);
        const removed = rising(branch);
        return {
          model: {
            items: items.filter((each) => !removed.includes(each.id)),
            gone: [...gone, { at: placeOf(items, item), items: branch }],
          },
          answer: { removed },
          events: [["removed", { ids: removed }]],
        };
      },
    }),
    restore: M.input({
      payload: { id: Schema.Number },
      success: Placed,
      error: Schema.Union([NoItem, NotTop]),
      run: ({ gone = [], items }, { id }) => {
        const branch = gone.find((each) => find(each.items, id) !== undefined);
        const top = branch?.items[0];
        if (branch === undefined || top === undefined) return Machine.fail(new NoItem({ id }));
        if (top.id !== id) return Machine.fail(new NotTop({ id, top: top.id }));
        const { at, tree, under } = putBack(items, branch);
        return {
          model: { items: tree, gone: gone.filter((each) => each !== branch) },
          answer: { id, under, at },
          events: [["restored", { ids: rising(branch.items) }]],
        };
      },
    }),
  },
  outputs: {
    item: M.output(Schema.NullOr(Whole), ({ items }, { id }: { readonly id: number }) => {
      const item = find(items, id);
      return item === undefined ? null : { ...item, at: placeOf(items, item) };
    }),
    children: M.output(
      Schema.Array(Schema.Struct({ id: Id, text: Schema.String })),
      ({ items }, { under }: { readonly under: number | null }) =>
        childrenOf(items, under).map(({ id, text }) => ({ id, text })),
    ),
    path: M.output(
      Schema.NullOr(Schema.Array(Id)),
      ({ items }, { id }: { readonly id: number }) => {
        const item = find(items, id);
        return item === undefined ? null : pathTo(items, item);
      },
    ),
    outline: M.output(
      Schema.Array(Schema.Struct({ id: Id, text: Schema.String, depth: Schema.Int })),
      ({ items }) =>
        reading(items).map(({ depth, item }) => ({ id: item.id, text: item.text, depth })),
    ),
    removed: M.output(
      Schema.Array(Schema.Struct({ id: Id, text: Schema.String })),
      ({ gone = [] }) =>
        gone.flatMap((branch) => branch.items.slice(0, 1).map(({ id, text }) => ({ id, text }))),
    ),
  },
  events: {
    added: Placed,
    moved: Placed,
    removed: Schema.Struct({ ids: Schema.Array(Id) }),
    restored: Schema.Struct({ ids: Schema.Array(Id) }),
  },
});
