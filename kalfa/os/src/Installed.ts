import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Effect } from "effect";

import { reader } from "./build-cache.ts";
import { unchanged } from "./build-external.ts";
import { snapshot } from "./build-snapshot.ts";
import { failure } from "./BuildError.ts";

const directory = join(import.meta.dirname, "../.turbo");
const file = join(directory, "installed.json");

export const inventory: string[] = [];
export const installed = reader({
  observed: (files) => {
    if (!files.every(unchanged)) throw new Error("Source changed during the host process");
    inventory.push(...files);
  },
  load: () => readFileSync(file, "utf8"),
  save: (text) => {
    mkdirSync(directory, { recursive: true });
    const temporary = file + "." + randomUUID();
    try {
      writeFileSync(temporary, text, { flag: "wx" });
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
  },
  snapshot,
  derive: Effect.tryPromise({
    try: () => import("./build-installed.ts"),
    catch: (cause) => failure("build", cause),
  }).pipe(Effect.flatMap(({ derive }) => derive)),
});
