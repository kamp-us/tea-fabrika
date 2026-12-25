/**
 * The slow case "undo of the oldest edit", and a check that the copy gives the same answers as the original.
 * 1,000 notes, 200 edits, then every edit is taken back, newest first, and every one is brought back.
 * The answers and what the buttons show must be the same for both. Numbers go to `results/oldest.json`.
 */
import { writeFileSync } from "node:fs";

import { expect, it } from "vitest";

import { folder, open } from "../../test/kit.ts";
import { Book, bookLayer, type Way } from "../pages.ts";

const median = (all: ReadonlyArray<number>) =>
  Math.round(all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)]! * 10) / 10;

it("every edit goes back and comes back, with the same answers", async () => {
  const table: Record<string, unknown> = {};
  const told: Record<string, unknown> = {};
  for (const way of ["original", "keyed"] as ReadonlyArray<Way>) {
    const dir = folder();
    const seeder = await open(dir, Book, bookLayer("plain"));
    await seeder.ask("seed", { count: 1000 });
    await seeder.kill();
    let p = await open(dir, Book, bookLayer(way));
    for (let i = 0; i < 200; i++)
      await (i % 4 === 0 ? p.ask("save", { text: `more ${i}` }) : p.ask("flip", { id: i + 1 }));
    const answers: Array<string> = [];
    const go = async (what: "undo" | "redo", view: "nextUndo" | "nextRedo") => {
      const times: Array<number> = [];
      for (;;) {
        const next = await p.read(view);
        answers.push(`${next._tag} ${next.of ?? ""}`);
        if (next._tag !== "Ready") break;
        const from = performance.now();
        answers.push(await p.ask(what, { edit: next.edit }));
        times.push(performance.now() - from);
        // Half way, the process is closed and opened again: the history must come back from the record.
        if (times.length === 100) {
          await p.kill();
          p = await open(dir, Book, bookLayer(way));
        }
      }
      return {
        count: times.length,
        newest5: median(times.slice(0, 5)),
        oldest5: median(times.slice(-5)),
      };
    };
    const undo = await go("undo", "nextUndo");
    const afterUndo = await p.run(p.p.saved("notes"));
    const redo = await go("redo", "nextRedo");
    const afterRedo = await p.run(p.p.saved("notes"));
    await p.kill();
    table[way] = { undo, redo };
    told[way] = { answers, afterUndo, afterRedo };
  }
  writeFileSync(
    new URL("../results/oldest.json", import.meta.url),
    `${JSON.stringify(table, null, 2)}\n`,
  );
  expect((table.keyed as any).undo.count).toBe(200);
  expect(told.keyed).toEqual(told.original);
}, 600_000);
