// Runs once in main Vitest before the laws that run this app's built `kalfa`, and only when one of them was asked for.
// The build takes most of a minute, so it is one build for them all, outside every law's own limit (ticket 4387).
import { deepStrictEqual } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rename } from "node:fs/promises";
import { join } from "node:path";

import type { TestProject } from "vitest/node";

import manifest from "../package.json" with { type: "json" };

declare module "vitest" {
  export interface ProvidedContext {
    /** The folder of the built command. A law runs its own copy, and writes nothing here. */
    readonly kalfa: string;
  }
}

export const setup = async (project: Pick<TestProject, "provide" | "getProvidedContext">) => {
  // The run folder goes when the run ends, also after Ctrl-C.
  const { runFolder } = project.getProvidedContext();
  const built = join(runFolder, "built");
  const [node, script, output, ...rest] = manifest.scripts["build:command"].split(" ");
  deepStrictEqual([node, output], ["node", "dist/kalfa"]);
  const build = spawnSync(process.execPath, [script!, built, ...rest], {
    cwd: join(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  deepStrictEqual([build.status, build.stderr], [0, ""]);
  // Nothing is left where it was built, so a copy that still needs that place fails.
  const kalfa = join(runFolder, "kalfa");
  await rename(built, kalfa);
  project.provide("kalfa", kalfa);
};
