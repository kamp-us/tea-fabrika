/** Q6, the first program that is not Notes: a board of cards that are moved. The list is reordered, not only added to. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import { Program, State } from "../../author/kalfa.ts";
import * as Undo from "../../edits/lib/Scoped.ts";

const Card = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  column: Schema.Literals(["todo", "doing", "done"]),
});
const Cards = Schema.Array(Card);
export class NoCard extends Schema.TaggedError<NoCard>()("NoCard", { id: Schema.Int }) {}

export const Board = Program.make("board", {
  inputs: RpcGroup.make(
    Rpc.make("add", { payload: { title: Schema.String }, success: Card }),
    Rpc.make("move", {
      payload: { id: Schema.Int, column: Card.fields.column, to: Schema.Int },
      success: Cards,
      error: NoCard,
    }),
    Rpc.make("rename", {
      payload: { id: Schema.Int, title: Schema.String },
      success: Card,
      error: NoCard,
    }),
    Rpc.make("undo", { payload: Undo.Edit, success: Undo.Undone }),
    Rpc.make("redo", { payload: Undo.Edit, success: Undo.Redone }),
  ),
  events: { moved: Schema.Struct({ id: Schema.Int, column: Card.fields.column }) },
  outputs: { cards: Cards, nextUndo: Undo.Choice, nextRedo: Undo.Choice },
  recover: "refuse",
});

export const BoardLive = Board.toLayer(
  Effect.gen(function* () {
    const cards = yield* State.make("cards", { schema: Cards, defaultValue: () => [] });
    const ids = yield* Sequence.make("card-ids");
    const edits = (yield* Undo.make("edits")).over([cards], { restores: [] });
    const the = Effect.fnUntraced(function* (id: number) {
      const card = (yield* State.get(cards)).find((card) => card.id === id);
      return card ?? (yield* new NoCard({ id }));
    });
    return {
      outputs: { cards: State.get(cards), nextUndo: edits.choice, nextRedo: edits.redoChoice },
      inputs: {
        add: Effect.fnUntraced(function* ({ title }) {
          const card = { id: yield* ids.next, title, column: "todo" as const };
          yield* State.update(cards, (all) => [...all, card]);
          return card;
        }),
        move: Effect.fnUntraced(function* ({ column, id, to }) {
          const card = yield* the(id);
          yield* State.update(cards, (all) =>
            all.filter((each) => each.id !== id).toSpliced(to, 0, { ...card, column }),
          );
          yield* Board.emit("moved", { id, column });
          return yield* State.get(cards);
        }),
        rename: Effect.fnUntraced(function* ({ id, title }) {
          const card = { ...(yield* the(id)), title };
          yield* State.update(cards, (all) => all.map((each) => (each.id === id ? card : each)));
          return card;
        }),
        undo: ({ edit }) => edits.undoThe(edit),
        redo: ({ edit }) => edits.redoThe(edit),
      },
    };
  }),
);
