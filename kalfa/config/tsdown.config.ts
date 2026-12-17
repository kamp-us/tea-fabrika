// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers, or when publint or
// attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face, the same fourteen names as `exports`; `devExports` writes both export maps from it.
  entry: [
    "src/index.ts",
    "src/App.ts",
    "src/Cli.ts",
    "src/Codec.ts",
    "src/Files.ts",
    "src/JsonSchema.ts",
    "src/Load.ts",
    "src/Print.ts",
    "src/Reference.ts",
    "src/Setting.ts",
    "src/Snapshot.ts",
    "src/Sources.ts",
    "src/Toml.ts",
    "src/TomlParser.ts",
  ],
  // No Node built-in is exempt, so the build fails on a `node:` import: every entry, Files, Load and Cli included, takes
  // the file system and the path as Effect services and runs on any platform.
  platform: "neutral",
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
