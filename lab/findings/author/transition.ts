/**
 * One pure transition, and two places to run it: a `TxRef` in memory, inside `Effect.tx`, and durable `State`, inside a step.
 * The function knows of neither.
 *
 * One thing it has to know: the pair it returns is a plain tuple. `State.modify` takes a `readonly` pair too, as in
 * `[n, n + 1] as const`, and `TxRef.modify` does not. A transition written with `as const` compiles on State alone.
 */
export interface Note {
  readonly id: number;
  readonly text: string;
  readonly archived: boolean;
}
export interface Book {
  readonly notes: ReadonlyArray<Note>;
  readonly previous: ReadonlyArray<Note> | null;
  readonly next: number;
}
export const empty: Book = { notes: [], previous: null, next: 1 };

/** Saves a note. The answer and the book after it. */
export const save = (book: Book, text: string): [Note, Book] => {
  const note = { id: book.next, text, archived: false };
  return [note, { notes: [...book.notes, note], previous: book.notes, next: book.next + 1 }];
};
/** Takes the last change to the notes back. The id that was given stays given. */
export const undo = (book: Book): [boolean, Book] =>
  book.previous === null
    ? [false, book]
    : [true, { ...book, notes: book.previous, previous: null }];
