import { join, resolve } from "node:path";
// Writes the data that people "already have", with the unchanged program. usage: node seed.ts <workspace> <folder>
import { pathToFileURL } from "node:url";
const [ws, folder] = process.argv.slice(2);
const { open } = await import(pathToFileURL(join(resolve(ws!), "world.ts")).href);
const w = await open(resolve(folder!));
const idOf = (events: any[]) => {
  const d = events.find((e) => e.event === "saved").data;
  return d.id ?? d.note.id;
};
const a = idOf(await w.send("notes", "save", { text: "old one about a.ts" }));
const b = idOf(await w.send("notes", "save", { text: "old two" }));
await w.send("notes", "save", { text: "old three about a.ts" });
await w.send("notes", "archive", { id: b });
await w.send("notes", "save", { text: "old four" });
await w.send("notes", "find", { text: "" });
await w.settle();
await w.close();
process.exit(0);
