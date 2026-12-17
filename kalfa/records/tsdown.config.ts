// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per file the entries reach, tests
// left out. The build fails when a built file imports anything but the package's own dependencies and peers (no Node
// built-in is exempt, so a `node:` import fails it), or when publint or attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face, the same seven names as `exports`; `devExports` writes both export maps from it.
  entry: [
    "src/Finding.ts",
    "src/History.ts",
    "src/RecordKind.ts",
    "src/Records.ts",
    "src/Search.ts",
    "src/Settings.ts",
    "src/cli.ts",
  ],
  platform: "neutral",
  // The type build reads the shipped source only, so a test file's type that cannot be named never fails it.
  tsconfig: "tsconfig.build.json",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  // `neverBundle` keeps every package import as written, so `onlyImport` sees a dev dependency instead of a copy of
  // it in `dist/node_modules/`.
  deps: {
    neverBundle: true,
    onlyImport: Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }),
  },
  // Rewrites `publishConfig.exports` from the entries on every build, so the tarball's `exports` name `dist/` only.
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
