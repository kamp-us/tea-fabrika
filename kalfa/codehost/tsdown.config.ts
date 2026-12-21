// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers, or when publint or
// attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face. Each key is an export name (`index` is `.`), so `memory`, `github` and `local` keep their
  // names though their files are MemoryHost.ts, github/CodeHostGitHub.ts and local/index.ts; `devExports` writes both
  // export maps from these keys.
  entry: {
    index: "src/index.ts",
    memory: "src/MemoryHost.ts",
    github: "src/github/CodeHostGitHub.ts",
    // Not `github/deliveries`: `unbundle` writes github/Deliveries.ts beside it, and a disk that ignores letter case holds one of the two.
    "github/webhook": "src/github/Webhook.ts",
    local: "src/local/index.ts",
  },
  // No Node built-in is exempt, so the build fails on a `node:` import. `github` too: it reaches GitHub through
  // `@kalfa/github`'s service, never a Node module, and `local` reaches Git and SQLite through what the app hands it.
  platform: "neutral",
  // The type build reads the shipped source only, so a test file's type that cannot be named never fails it.
  tsconfig: "tsconfig.build.json",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  // `neverBundle` keeps every package import as written, so `onlyImport` sees a dev dependency instead of a copy of
  // it in `dist/node_modules/`. `@kalfa/github` is in the list as an optional peer.
  deps: {
    neverBundle: true,
    onlyImport: Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }),
  },
  // Rewrites `publishConfig.exports` from the entries on every build, so the tarball's `exports` name `dist/` only.
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
