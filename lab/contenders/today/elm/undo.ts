/**
 * Undo in the Elm shape: a function from cells to cells. It needs no list of states, no hook on a write and no journal,
 * since a step is a plain function from one model to the next.
 */
export interface History<Model> {
  readonly now: Model;
  readonly past: ReadonlyArray<Model>;
  readonly future: ReadonlyArray<Model>;
}

export const undoable = <Model>({ keep, carry }: {
  readonly keep: number;
  /** What stays when `back` takes the place of `now`. */
  readonly carry: (now: Model, back: Model) => Model;
}) => <const Cells extends Record<string, (model: Model, msg: never) => readonly [Model, ReadonlyArray<any>]>>(cells: Cells) => {
  type Held = History<Model>;
  const kept = Object.fromEntries(
    Object.entries(cells).map(([tag, cell]) => [
      tag,
      (held: Held, msg: never) => {
        const [now, cmds] = cell(held.now, msg);
        return now === held.now ? [held, cmds] : [{ now, past: [...held.past, held.now].slice(-keep), future: [] }, cmds];
      },
    ]),
  ) as unknown as {
    readonly [K in keyof Cells]: (held: Held, msg: Parameters<Cells[K]>[1]) => [Held, Array<ReturnType<Cells[K]>[1][number]>];
  };
  return {
    ...kept,
    undo: (held: Held): [Held, []] => {
      const back = held.past.at(-1);
      if (back === undefined) return [held, []];
      return [{ now: carry(held.now, back), past: held.past.slice(0, -1), future: [held.now, ...held.future] }, []];
    },
    redo: (held: Held): [Held, []] => {
      const [next, ...future] = held.future;
      if (next === undefined) return [held, []];
      return [{ now: carry(held.now, next), past: [...held.past, held.now], future }, []];
    },
  };
};
