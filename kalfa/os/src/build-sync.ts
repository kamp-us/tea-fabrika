// Node's require must observe the checkout before any host code loads. The
// ordinary FileSystem operations below suspend even for a local checkout.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";

import { Effect, type FileSystem } from "effect";

import { input } from "./build-proof.ts";

const sync = <A>(read: () => A) => Effect.try({ try: read, catch: input });
export const immediate = {
  readFile: (file: string) => sync(() => readFileSync(file)),
  readFileString: (file: string) => sync(() => readFileSync(file, "utf8")),
  exists: (file: string) => sync(() => existsSync(file)),
  realPath: (file: string) => sync(() => realpathSync.native(file)),
  stat: (file: string) =>
    sync(() => ({ type: statSync(file).isDirectory() ? "Directory" : "Unknown" })),
  readDirectoryEntries: (dir: string) =>
    sync(() =>
      readdirSync(dir, { withFileTypes: true }).map((item): FileSystem.DirectoryEntry => ({
        name: item.name,
        type: item.isDirectory()
          ? "Directory"
          : item.isFile()
            ? "File"
            : item.isSymbolicLink()
              ? "SymbolicLink"
              : "Unknown",
      })),
    ),
};
