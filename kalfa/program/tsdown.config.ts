// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build copies no package in, and fails when a built file imports anything but the package's own dependencies and peers
// and the platform's module, or when publint or attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

/** The platform's own module, which workerd gives and no package does: the one import past the manifest. */
const PLATFORM = "cloudflare:workers";

export default defineConfig({
  // The package's public face. Each key is an export name (`index` is `.`), so `memory` keeps its name though its file
  // is SupervisorMemory.ts; `devExports` writes both export maps from these keys.
  entry: {
    index: "src/index.ts",
    memory: "src/SupervisorMemory.ts",
    mcp: "src/mcp/index.ts",
    pipe: "src/stdio/pipe.ts",
    stdio: "src/stdio/index.ts",
    ledger: "src/ledger.ts",
    view: "src/view.ts",
    cloudflare: "src/cloudflare/index.ts",
  },
  // No Node built-in is exempt, so the build fails on a `node:` import.
  platform: "neutral",
  // The type build reads the shipped source only, so a test file's type that cannot be named never fails it.
  tsconfig: "tsconfig.build.json",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  // `cloudflare:workers` stays an import as written, as a Node built-in does under `platform: 'node'`.
  inputOptions: { external: [PLATFORM] },
  // `neverBundle` keeps every package import as written, tea's and effect's too, so nothing is copied into `dist/` and
  // `onlyImport` sees a dev dependency instead of a copy of it. The platform's module is allowed too; P2's cloudflare
  // line keeps it to one file.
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
