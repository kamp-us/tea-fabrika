// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers and the platform's
// module, or when publint or attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

/** The platform's own module, which workerd gives and no package does: the one import past the manifest. */
const PLATFORM = "cloudflare:workers";

export default defineConfig({
  // The package's public face. Each key is an export name (`index` is `.`), so `memory` and `sqlite` keep their names
  // though their files are MemoryLedger.ts and SqliteLedger.ts; `devExports` writes both export maps from these keys.
  entry: {
    index: "src/index.ts",
    memory: "src/MemoryLedger.ts",
    sqlite: "src/SqliteLedger.ts",
    cloudflare: "src/cloudflare/index.ts",
    transport: "src/transport/index.ts",
  },
  // No Node built-in is exempt, so the build fails on a `node:` import. `sqlite` too: its adapters are typed by the
  // calls they make, so it loads no driver and no Node module.
  platform: "neutral",
  // The type build reads the shipped source only, so a test file's type that cannot be named never fails it.
  tsconfig: "tsconfig.build.json",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  // `cloudflare:workers` stays an import as written, as a Node built-in does under `platform: 'node'`.
  inputOptions: { external: [PLATFORM] },
  // `neverBundle` keeps every package import as written, so `onlyImport` sees a dev dependency instead of a copy of
  // it in `dist/node_modules/`. The platform's module is allowed too; L2 in .oxlintrc.json keeps it to one file.
  deps: {
    neverBundle: true,
    onlyImport: [
      ...Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }),
      PLATFORM,
    ],
  },
  // Rewrites `publishConfig.exports` from the entries on every build, so the tarball's `exports` name `dist/` only.
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
