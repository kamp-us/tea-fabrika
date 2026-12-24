// A small script that runs the programs. `./check` runs it after the types. Change it as you like.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { open } from "./world.ts";

const folder = mkdtempSync(join(tmpdir(), "try-"));
const show = (label: string, events: unknown) => console.log(label, JSON.stringify(events));

const world = await open(folder);
show("save   ->", await world.send("notes", "save", { text: "read a.ts again" }));
show("find   ->", await world.send("notes", "find", { text: "" }));
await world.settle();
show("changed->", await world.send("brief", "changed", { path: "a.ts", change: "modified" }));
show("brief has said", world.said("brief"));
await world.close();

// The same folder again is a restart: what was saved is still there.
const again = await open(folder);
show("find   ->", await again.send("notes", "find", { text: "a.ts" }));
await again.close();
process.exit(0);
