import { Effect, Path } from "effect";
import type { Plugin } from "esbuild";

import { externalInputs } from "./build-external.ts";
import { installed, inventory } from "./Installed.ts";

// The mini owns its dependencies. A split package shares them with its caller.
export const binding = Effect.fnUntraced(function* (mode: "mini" | "package") {
  const path = yield* Path.Path;
  const versions = yield* installed;
  const define: Record<string, string> =
    mode === "package"
      ? {
          __KALFA_OS_INSTALLED__: JSON.stringify({
            versions,
            proof: yield* externalInputs(path.dirname(import.meta.dirname), yield* inventory),
          }),
        }
      : {};
  const contents =
    mode === "mini"
      ? `import {Effect} from "effect"; export const installed=Effect.succeed(Object.freeze(${JSON.stringify(versions)}));`
      : 'export { installed } from "./build-injection.ts";';
  const plugin: Plugin = {
    name: "installed-versions",
    setup(plugin) {
      plugin.onLoad({ filter: /\/Installed\.ts$/ }, () => ({
        contents,
        resolveDir: import.meta.dirname,
      }));
    },
  };
  return { plugin, versions, define };
});
