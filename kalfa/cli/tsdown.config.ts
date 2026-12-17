// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per file the entries reach, tests
// left out. The build fails when a built file imports anything but the package's own dependencies and peers (and the
// platform's own modules), or when publint or attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face: `Subcommand`, which a package imports, and the `kalfa` command's own entry.
  entry: { Subcommand: "src/Subcommand.ts", bin: "src/bin.ts" },
  // The command runs on Node: its entry reads the file system, spawns the nearest copy and exits the process.
  platform: "node",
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
  // Plain `.js` and `.d.ts`, as `publishConfig` names them. `devExports` is not used: with `bin` left out it would name the
  // one other entry `.`, and `Subcommand` is imported as `@kalfa/cli/Subcommand`, so `publishConfig` is written by hand.
  fixedExtension: false,
  publint: { level: "error" },
  attw: { level: "error" },
});
