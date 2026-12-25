import { Effect } from "effect";
import { open } from "./Notes.mts";
import { readFileSync } from "node:fs";
const seeds: { a: string; b: string } = JSON.parse(readFileSync(0, "utf8"));
const snapshots = [seeds.a, seeds.b];
const states = [];
const add = (s: string) => {
  if (!snapshots.includes(s)) snapshots.push(s);
  return snapshots.indexOf(s);
};
for (const snapshot of snapshots) {
  if (snapshots.length > 30) throw Error("not finite");
  const s = JSON.parse(snapshot);
  const transitions = [];
  for (const command of ["undo", "undoDraft", "redo", "redoDraft"] as const) {
    const n = await Effect.runPromise(open(snapshot));
    const result = await Effect.runPromise(n[command]);
    const updated = await Effect.runPromise(n.snapshot);
    const next = add(updated);
    if (result !== "ok" && updated !== snapshot) throw Error("partial commit");
    if (result === "ok") {
      const inverse = {
        undo: "redo",
        undoDraft: "redoDraft",
        redo: "undo",
        redoDraft: "undoDraft",
      } as const;
      const fresh = await Effect.runPromise(open(updated));
      const back = await Effect.runPromise(fresh[inverse[command]]);
      if (back !== "ok" || (await Effect.runPromise(fresh.snapshot)) !== snapshot)
        throw Error("broken inverse after a restart");
    }
    transitions.push([
      next,
      typeof result === "string" ? result : "blockedBy" in result ? "blocked" : "use",
    ]);
  }
  states.push({
    note: s.book.notes.at(0)?.text ?? null,
    nextId: s.book.nextId,
    draft: s.scratchpad,
    past: s.history.past.length,
    future: s.history.future.length,
    transitions,
  });
}
console.log(JSON.stringify(states));
