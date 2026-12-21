import { dirname } from "node:path";

import { Effect } from "effect";
import type { Plugin } from "esbuild";

import { externalInputs } from "./build-external.ts";
import { installed, inventory } from "./Installed.ts";

// The mini bundles its program dependencies. The split package shares them with
// its caller and must check their bytes at the new installation path.
export async function binding(mode: "mini" | "package") {
  const versions = await Effect.runPromise(installed);
  const value = "Effect.succeed(Object.freeze(" + JSON.stringify(versions) + "))";
  const contents =
    mode === "mini"
      ? 'import {Effect} from "effect"; export const installed = ' + value + ";"
      : `import {Effect} from "effect";
     import {join} from "node:path";
     import {matches} from "./build-external.ts";
     import {failure} from "./BuildError.ts";
     const checked=Effect.try({
       try:()=>matches(join(import.meta.dirname,"../.."),${JSON.stringify(externalInputs(dirname(import.meta.dirname), inventory))},import.meta.filename,"loaded"),
       catch:cause=>failure("input",cause)
     });
     export const installed=Effect.runSync(Effect.cached(Effect.flatMap(checked,ok=>ok?${value}:Effect.fail(failure("input",new Error("Changed installed dependencies"))))));`;
  const plugin: Plugin = {
    name: "installed-versions",
    setup(plugin) {
      plugin.onLoad({ filter: /\/Installed\.ts$/ }, () => ({
        contents,
        resolveDir: import.meta.dirname,
      }));
    },
  };
  return { plugin, versions };
}
