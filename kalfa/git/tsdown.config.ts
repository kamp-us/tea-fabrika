// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers, or when publint or
// attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face. Each key is an export name, so `memory` and `process` keep their names though their
  // files are MemoryRepository.ts and ProcessRepository.ts; `devExports` writes both export maps from these keys.
  entry: {
    CommitId: "src/CommitId.ts",
    Ref: "src/Ref.ts",
    Commit: "src/Commit.ts",
    Tree: "src/Tree.ts",
    Diff: "src/Diff.ts",
    Settings: "src/Settings.ts",
    Repository: "src/Repository.ts",
    MergeCommit: "src/MergeCommit.ts",
    CommitEdit: "src/CommitEdit.ts",
    Remote: "src/Remote.ts",
    Bundle: "src/Bundle.ts",
    Credentials: "src/Credentials.ts",
    Worktree: "src/Worktree.ts",
    memory: "src/MemoryRepository.ts",
    process: "src/ProcessRepository.ts",
  },
  // No Node built-in is exempt, so the build fails on a `node:` import. `process` too: it reaches git through
  // Effect's `ChildProcessSpawner` and `FileSystem` services, never a Node module.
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
