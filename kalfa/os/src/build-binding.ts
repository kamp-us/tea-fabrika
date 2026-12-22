import { Effect, Path } from "effect";
import type { Plugin } from "esbuild";

import { externalInputs } from "./build-external.ts";
import { installed, inventory } from "./Installed.ts";

// The mini owns its dependencies. A split package shares them with its caller.
export const binding = Effect.fnUntraced(function* (mode: "mini" | "package") {
  const path = yield* Path.Path;
  const versions = yield* installed;
  const value = JSON.stringify(versions);
  const contents =
    mode === "mini"
      ? `import {Effect} from "effect"; export const installed=Effect.succeed(Object.freeze(${value}));`
      : `import {installedPackage} from "./build-external.ts";
       export const installed=installedPackage(import.meta.filename,${JSON.stringify(yield* externalInputs(path.dirname(import.meta.dirname), yield* inventory))},${value});`;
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
});
