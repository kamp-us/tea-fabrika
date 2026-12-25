/**
 * The outline program on candidate 2. The contract comes first (inputs, questions, announcements, failures), then
 * the code. The tree itself is plain data in `tree.ts`. To add an input: add an `Rpc` to `inputs`, then a handler
 * of the same name under `inputs` in the layer. A question goes the same way under `reads`.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Sequence from "../../../../../../candidates/joined/lib/Sequence.ts";
import { Program, State } from "../../../../candidate2/kalfa.ts";
import * as Tree from "./tree.ts";

// ---- The contract ----
// Ids and positions come in as any number, so that a wrong one gets a declared failure and not a crash.
const Under = Schema.NullOr(Schema.Number);
const Stored = Schema.Struct({ id: Schema.Number, text: Schema.String, under: Under });
const Placed = Schema.Struct({ id: Schema.Number, under: Under, at: Schema.Number });
const Whole = Schema.Struct({ ...Placed.fields, text: Schema.String });
/** One remove that can be taken back: the item it named with its old position, and all that was below it. */
const Branch = Schema.Struct({ top: Stored, at: Schema.Number, below: Schema.Array(Stored) });

export class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}
export class NoItem extends Schema.TaggedError<NoItem>()("NoItem", { id: Schema.Number }) {}
export class Cycle extends Schema.TaggedError<Cycle>()("Cycle", {
  id: Schema.Number,
  under: Schema.Number,
}) {}
export class NoPlace extends Schema.TaggedError<NoPlace>()("NoPlace", {
  at: Schema.Number,
  most: Schema.Number,
}) {}
export class NoSiblingAbove extends Schema.TaggedError<NoSiblingAbove>()("NoSiblingAbove", {
  id: Schema.Number,
}) {}
/** The item left as part of a larger branch. `top` is the id that remove named, and the one to restore. */
export class NotTop extends Schema.TaggedError<NotTop>()("NotTop", {
  id: Schema.Number,
  top: Schema.Number,
}) {}
/** Every declared failure. `open.ts` uses it to turn a failure into plain data. */
export const Failure = Schema.Union([Empty, NoItem, Cycle, NoPlace, NoSiblingAbove, NotTop]);

export const Outline = Program.make("outline", {
  inputs: RpcGroup.make(
    Rpc.make("add", {
      payload: { text: Schema.String, under: Under },
      success: Whole,
      error: Schema.Union([Empty, NoItem]),
    }),
    Rpc.make("move", {
      payload: { id: Schema.Number, under: Under, at: Schema.Number },
      success: Placed,
      error: Schema.Union([NoItem, Cycle, NoPlace]),
    }),
    Rpc.make("indent", {
      payload: { id: Schema.Number },
      success: Placed,
      error: Schema.Union([NoItem, NoSiblingAbove]),
    }),
    Rpc.make("remove", {
      payload: { id: Schema.Number },
      success: Schema.Struct({ removed: Schema.Array(Schema.Number) }),
      error: NoItem,
    }),
    Rpc.make("restore", {
      payload: { id: Schema.Number },
      success: Placed,
      error: Schema.Union([NoItem, NotTop]),
    }),
  ),
  reads: RpcGroup.make(
    Rpc.make("item", { payload: { id: Schema.Number }, success: Schema.NullOr(Whole) }),
    Rpc.make("children", {
      payload: { under: Under },
      success: Schema.Array(Schema.Struct({ id: Schema.Number, text: Schema.String })),
    }),
    Rpc.make("path", {
      payload: { id: Schema.Number },
      success: Schema.NullOr(Schema.Array(Schema.Number)),
    }),
    Rpc.make("outline", {
      success: Schema.Array(
        Schema.Struct({ id: Schema.Number, text: Schema.String, depth: Schema.Number }),
      ),
    }),
    Rpc.make("removed", {
      success: Schema.Array(Schema.Struct({ id: Schema.Number, text: Schema.String })),
    }),
  ),
  events: {
    added: Placed,
    moved: Placed,
    removed: Schema.Struct({ ids: Schema.Array(Schema.Number) }),
    restored: Schema.Struct({ ids: Schema.Array(Schema.Number) }),
  },
});

// ---- The code ----
export const OutlineLive = Outline.toLayer(
  Effect.gen(function* () {
    const items = yield* State.make("items", {
      schema: Schema.Array(Stored),
      defaultValue: () => [],
    });
    /** The branches that can be restored, oldest remove first. A record from before `restore` has none. */
    const branches = yield* State.make("removed", {
      schema: Schema.Array(Branch),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("item-ids");
    const tree = State.get(items);

    /** The item, or the `NoItem` failure. */
    const need = (all: Tree.Tree, id: number) => {
      const item = Tree.find(all, id);
      return item === undefined ? Effect.fail(new NoItem({ id })) : Effect.succeed(item);
    };
    /** Puts an item in a place and announces it. A place it already has changes nothing and says nothing. */
    const put = Effect.fnUntraced(function* (
      all: Tree.Tree,
      item: Tree.Item,
      under: number | null,
      at: number,
    ) {
      const to = { id: item.id, under, at };
      if (item.under === under && Tree.positionOf(all, item) === at) return to;
      yield* State.set(items, Tree.place(all, item, under, at));
      yield* Outline.emit("moved", to);
      return to;
    });

    return {
      outputs: {},
      reads: {
        item: ({ id }) =>
          Effect.map(tree, (all) => {
            const item = Tree.find(all, id);
            return item === undefined ? null : Tree.placed(all, item);
          }),
        children: ({ under }) =>
          Effect.map(tree, (all) =>
            Tree.childrenOf(all, under).map(({ id, text }) => ({ id, text })),
          ),
        path: ({ id }) =>
          Effect.map(tree, (all) => {
            const item = Tree.find(all, id);
            return item === undefined ? null : Tree.pathTo(all, item);
          }),
        outline: () =>
          Effect.map(tree, (all) =>
            Tree.reading(all).map(({ depth, id, text }) => ({ id, text, depth })),
          ),
        removed: () =>
          Effect.map(State.get(branches), (gone) =>
            gone.map(({ top }) => ({ id: top.id, text: top.text })),
          ),
      },
      inputs: {
        // Every check comes before the first change, so a failed input changes nothing.
        add: Effect.fnUntraced(function* ({ text, under }) {
          const all = yield* tree;
          if (text.trim() === "") return yield* new Empty();
          if (under !== null) yield* need(all, under);
          const item = { id: yield* ids.next, text, under };
          const now = Tree.append(all, item);
          yield* State.set(items, now);
          const made = Tree.placed(now, item);
          yield* Outline.emit("added", { id: made.id, under, at: made.at });
          return made;
        }),
        move: Effect.fnUntraced(function* ({ at, id, under }) {
          const all = yield* tree;
          const item = yield* need(all, id);
          if (under !== null) {
            yield* need(all, under);
            if (under === id || Tree.below(all, id).includes(under))
              return yield* new Cycle({ id, under });
          }
          const most = Tree.childrenOf(all, under).filter((each) => each.id !== id).length;
          if (!Number.isInteger(at) || at < 0 || at > most) return yield* new NoPlace({ at, most });
          return yield* put(all, item, under, at);
        }),
        indent: Effect.fnUntraced(function* ({ id }) {
          const all = yield* tree;
          const item = yield* need(all, id);
          const above = Tree.childrenOf(all, item.under)[Tree.positionOf(all, item) - 1];
          if (above === undefined) return yield* new NoSiblingAbove({ id });
          return yield* put(all, item, above.id, Tree.childrenOf(all, above.id).length);
        }),
        remove: Effect.fnUntraced(function* ({ id }) {
          const all = yield* tree;
          const top = yield* need(all, id);
          const under = Tree.below(all, id);
          const removed = [id, ...under].toSorted((a, b) => a - b);
          const branch = {
            top,
            at: Tree.positionOf(all, top),
            below: all.filter((item) => under.includes(item.id)),
          };
          yield* State.update(branches, (gone) => [...gone, branch]);
          yield* State.set(items, Tree.without(all, removed));
          yield* Outline.emit("removed", { ids: removed });
          return { removed };
        }),
        restore: Effect.fnUntraced(function* ({ id }) {
          const all = yield* tree;
          const gone = yield* State.get(branches);
          const branch = gone.find(
            ({ below, top }) => top.id === id || Tree.find(below, id) !== undefined,
          );
          if (branch === undefined) return yield* new NoItem({ id });
          const { below, top } = branch;
          if (top.id !== id) return yield* new NotTop({ id, top: top.id });
          const home = top.under === null || Tree.find(all, top.under) !== undefined;
          const under = home ? top.under : null;
          const last = Tree.childrenOf(all, under).length;
          const at = home ? Math.min(branch.at, last) : last;
          yield* State.set(items, Tree.place([...all, ...below], top, under, at));
          yield* State.set(
            branches,
            gone.filter((each) => each !== branch),
          );
          yield* Outline.emit("restored", {
            ids: [id, ...below.map((item) => item.id)].toSorted((a, b) => a - b),
          });
          return { id, under, at };
        }),
      },
    };
  }),
);
