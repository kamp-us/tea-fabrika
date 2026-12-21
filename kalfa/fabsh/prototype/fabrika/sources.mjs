import { readdirSync, readFileSync } from "node:fs";

const root = new URL("../../../../.kalfa/", import.meta.url);
const roots = ["etc", "packs/fabrika"];
const files = roots.flatMap((room) =>
  readdirSync(new URL(room, root), { recursive: true })
    .filter((file) => file.endsWith(".fab"))
    .map((file) => room + "/" + file),
);

export const sources = Object.fromEntries(
  files.sort().map((file) => ["/" + file.slice(0, -4), readFileSync(new URL(file, root), "utf8")]),
);
