// The builders' own Notes, as handed in, with undo where the builder has it: saves into one growing list on SQLite.
// Usage: node notes-child.ts <model>. Prints milliseconds per save and bytes on disk at 100, 200, 400 and 800 saves.
// Stops at the first mark after 6 seconds. No program is changed: this is what a person who keeps notes would get.
import { Effect, Layer } from "effect";
import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Home } from "./uniform/model.ts";
import { keyValue, serviceStore, sqlite } from "./uniform/stores.ts";

type Save = (id: string, text: string) => Effect.Effect<unknown, any, any>;
const at = "../../contenders";
const runs: Record<string, (home: Home & { kind: "sqlite" }, use: (save: Save) => Effect.Effect<void, any, any>) => Promise<Effect.Effect<void, any, any>>> = {
  tx: async (home, use) => {
    const { Process } = await import(`${at}/tx/kernel/index.ts`);
    const { Notes } = await import(`${at}/tx/programs/Notes.ts`);
    return Effect.flatMap(Process.open(Notes, "n"), (p: any) => use((id, text) => p.send("save", { text }, { id }))).pipe(Effect.scoped, Effect.provide(keyValue(home)));
  },
  cluster: async (home, use) => {
    const { layer } = await import(`${at}/cluster/kernel.ts`);
    const { Notes, NotesLive } = await import(`${at}/cluster/programs/notes.ts`);
    return Effect.flatMap(Notes.client, (c: any) => use((key, text) => c("n").save({ key, text }))).pipe(Effect.provide(NotesLive.pipe(Layer.provideMerge(layer({ filename: home.file })))));
  },
  workflow: async (home, use) => {
    const { engine } = await import(`${at}/workflow/kernel.ts`);
    const { NotesU, NotesULive } = await import(`${at}/workflow/programs/notes-undo.ts`);
    return use((id, text) => NotesU.send("n", id, "save", { text })).pipe(Effect.provide(NotesULive.pipe(Layer.provideMerge(engine(home.file)))));
  },
  eventlog: async (home, use) => {
    const { spawn } = await import(`${at}/eventlog/kernel.ts`);
    const { layerSql } = await import(`${at}/eventlog/journals.ts`);
    const { Notes } = await import(`${at}/eventlog/programs/notes.ts`);
    return Effect.flatMap(spawn(Notes, "n"), (p: any) => use((id, text) => p.send("save", { text }, id))).pipe(Effect.provide(layerSql.pipe(Layer.provide(sqlite(home.file)))));
  },
  sql: async (home, use) => {
    const { Process } = await import(`${at}/sql/kernel.ts`);
    const { Notes } = await import(`${at}/sql/programs/notes.ts`);
    return Effect.flatMap(Process.open(Notes, { filename: home.file }), (p: any) => use((id, text) => p.send({ id, input: "save", payload: { text } }))).pipe(Effect.scoped);
  },
  service: async (home, use) => {
    const { Process } = await import(`${at}/service/kernel/index.ts`);
    const { NotesLive } = await import(`${at}/service/programs/notes.ts`);
    return Effect.flatMap(Process.make(NotesLive, "n"), (p: any) => use((id, text) => p.call("save", { text }, { id }))).pipe(Effect.scoped, Effect.provide(serviceStore(home)));
  },
  atom: async (home, use) => {
    const { open } = await import(`${at}/atom/kernel.ts`);
    const { Notes } = await import(`${at}/atom/programs/notes.ts`);
    return Effect.flatMap(open(Notes, "n"), (p: any) => use((id, text) => p.send("save", { text }, { id }))).pipe(Effect.scoped, Effect.provide(keyValue(home)));
  },
  ideal: async (home, use) => {
    const { Process } = await import(`${at}/ideal/kalfa/index.ts`);
    const JournalSql = await import(`${at}/ideal/kalfa/JournalSql.ts`);
    const { Notes } = await import(`${at}/ideal/programs/Notes.ts`);
    return Effect.flatMap(Process.make(Notes, { id: "n" }), (p: any) => use((id, text) => p.send.save({ text }, { id }))).pipe(Effect.provide(JournalSql.layer.pipe(Layer.provide(sqlite(home.file)))));
  },
  candidate: async (home, use) => {
    const { Process } = await import("./synthesis/kalfa/index.ts");
    const JournalSql = await import("./synthesis/kalfa/JournalSql.ts");
    const { Notes } = await import("./synthesis/programs/Notes.ts");
    return Effect.flatMap(Process.make(Notes, { id: "n" }), (p) => use((id, text) => p.send.save({ text }, { id }))).pipe(Effect.provide(JournalSql.layer.pipe(Layer.provide(sqlite(home.file))))) as any;
  },
};
const name = process.argv[2]!;
const folder = mkdtempSync(join(tmpdir(), "atlas-notes-"));
const cells: Array<string> = [];
const program = await runs[name]!({ kind: "sqlite", file: join(folder, "p.sqlite") }, (save) =>
  Effect.gen(function* () {
    yield* save("warm", "note about src/warm.ts");
    const begin = performance.now();
    let done = 1;
    let from = begin;
    for (const mark of [100, 200, 400, 800]) {
      const start = done;
      for (; done < mark; done++) yield* save(`m${done}`, `note about src/file-${done}.ts`);
      const now = performance.now();
      const kb = readdirSync(folder).reduce((sum, file) => sum + statSync(join(folder, file)).size, 0) / 1024;
      cells.push(`${((now - from) / (done - start)).toFixed(1)} ms, ${kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(0)} MB`}`);
      from = now;
      if (now - begin > 6000) return void cells.push("stopped");
    }
  }),
);
await Effect.runPromise(program as Effect.Effect<void>);
process.stdout.write(`| ${name} | ${cells.join(" | ")} |\n`);
process.exit(0);
