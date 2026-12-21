// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers, or when publint or
// attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face. Each key is an export name, so `.`, `live` and `test` keep their names though their
  // files are GitHub.ts, GitHubLive.ts and TestGitHub.ts; `devExports` writes both export maps from these keys.
  entry: {
    index: "src/GitHub.ts",
    AccessToken: "src/AccessToken.ts",
    Settings: "src/Settings.ts",
    Webhook: "src/Webhook.ts",
    live: "src/GitHubLive.ts",
    test: "src/TestGitHub.ts",
  },
  // No Node built-in is exempt, so a `node:` import fails the build. `test` too: the fake GitHub is Effect code over
  // `effect/http` and `effect/crypto`, and imports neither Node nor a test runner.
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
