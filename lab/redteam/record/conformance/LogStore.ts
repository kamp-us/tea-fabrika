/**
 * A `Store` of my own, written from the README and `state/Store.ts` alone: one text file for each journal, one line for
 * each record. It lets a kill fall in a place SQLite never shows: in the middle of a line. One operating system process
 * at a time, since a plain file has no fence.
 */
import { appendFileSync, existsSync, readFileSync, truncateSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { Store } from "../../../candidates/record/state/index.ts";

export type Side = "before" | "torn" | "after";
export interface Fuse {
  dead: boolean;
  /** The nth call from now dies. */
  armed: number;
  side: Side;
  blown: () => void;
}
export const make = (dir: string, fuse: Fuse): Store.Store["Service"] => {
  const file = (journal: string, kind: string) => join(dir, `${encodeURIComponent(journal)}.${kind}`);
  const lines = (journal: string) => {
    const path = file(journal, "log");
    if (!existsSync(path)) return [];
    const all = readFileSync(path, "utf8");
    const whole = all.lastIndexOf("\n") + 1;
    if (whole < all.length) truncateSync(path, Buffer.byteLength(all.slice(0, whole))); // a torn tail was never confirmed
    return all.slice(0, whole).split("\n").slice(0, -1).map((line) => JSON.parse(line) as { readonly id?: string; readonly text: string });
  };
  /** `half` is what a call leaves when it dies in the middle. */
  const call = <A>(work: () => A, half: () => void = () => undefined): Effect.Effect<A> =>
    Effect.suspend(() => {
      if (fuse.dead) return Effect.never;
      if (--fuse.armed !== 0) return Effect.sync(work);
      if (fuse.side === "torn") half();
      if (fuse.side === "after") work();
      fuse.dead = true;
      fuse.blown();
      return Effect.never;
    });
  return Store.Store.of({
    append: (journal, { id, seq, text }) => {
      const fits = () => {
        const all = lines(journal);
        return all.length === seq - 1 && (id === undefined || all.every((line) => line.id !== id));
      };
      const line = `${JSON.stringify({ id, text })}\n`;
      return call(() => (fits() ? (appendFileSync(file(journal, "log"), line), true) : false), () => fits() && appendFileSync(file(journal, "log"), line.slice(0, line.length / 2)));
    },
    read: (journal, after, limit) => call(() => lines(journal).slice(after, after + limit).map((line) => line.text)),
    find: (journal, id) => call(() => lines(journal).find((line) => line.id === id)?.text),
    loadSnapshot: (journal) => call(() => (existsSync(file(journal, "snap")) ? readFileSync(file(journal, "snap"), "utf8") : undefined)),
    saveSnapshot: (journal, text) =>
      call(() => (writeFileSync(file(journal, "tmp"), text), renameSync(file(journal, "tmp"), file(journal, "snap"))), () => writeFileSync(file(journal, "snap"), text.slice(0, text.length / 2))),
  });
};
