// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers and the platform's
// module, or when publint or attw find a problem in the tarball pnpm packs.
//
// tea is copied into the build, our patched copy (ticket 3207): every published tea asks an older effect
// (https://github.com/kamp-us/demlik/issues/1059) and lacks `answerOf` (https://github.com/kamp-us/demlik/issues/1060).
// The copy imports the app's `effect`, never a copy of its own. Once tea ships both, tea goes back to `dependencies`
// and this config loses the lines that copy it.
import { join } from "node:path";
import { defineConfig } from "tsdown";
import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

/** The platform's own module, which workerd gives and no package does: the one import past the manifest. */
const PLATFORM = "cloudflare:workers";

/** tea and each of its subpaths, as an import names them. */
const TEA = /^@demlik\/tea(\/|$)/;

/** Where the copy of tea goes in the output: one plain folder, not its pnpm store path under `node_modules/`. */
const TEA_OUT = "vendor/@demlik/tea/";

/**
 * The characters our file names turn into `_`: control characters and the ones some file systems, URLs or shells refuse.
 * A custom `sanitizeFileName` replaces Rolldown's default, which also replaces `+` and `=`; this keeps them, since no
 * file of ours or of the renamed tea holds either.
 */
// oxlint-disable-next-line no-control-regex -- control characters are what this must match: a file name cannot hold them.
const UNSAFE = /[\0-\x1F"#$%&*:<>?[\]^`{|}\x7F]/g;

export default defineConfig({
  // The package's public face. Each key is an export name (`index` is `.`), so `memory` keeps its name though its file
  // is SupervisorMemory.ts; `devExports` writes both export maps from these keys.
  entry: {
    index: "src/index.ts",
    memory: "src/SupervisorMemory.ts",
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
  // A type file's import of tea that names nothing is dropped: the type build keeps tea out (below), and the app has
  // no tea to import.
  treeshake: { moduleSideEffects: [{ test: TEA, external: true, sideEffects: false }] },
  // Each module keeps its own file, so the copied tea's files go to `vendor/@demlik/tea/`.
  outputOptions: {
    sanitizeFileName: (name) => name.replace(/^.*node_modules\/@demlik\/tea\/dist\//, TEA_OUT).replace(UNSAFE, "_"),
  },
  // `neverBundle` keeps every package import as written, so `onlyImport` sees a dev dependency instead of a copy of it
  // in `dist/node_modules/`. tea alone is copied in, and `onlyBundle` fails the build on any other copy, effect's
  // most of all. The type build copies nothing: no public type names tea, and tea's own types import a package the app
  // does not have. The platform's module is allowed too; P2's cloudflare line keeps it to one file.
  deps: {
    neverBundle: true,
    alwaysBundle: [TEA],
    onlyBundle: [TEA],
    onlyImport: [...Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }), PLATFORM],
    dts: { alwaysBundle: () => false },
  },
  // tea's MIT license asks for its notice with every copy, so the build copies it from the installed tea beside the
  // copy. It is copied only when the build writes, and never into the repository.
  copy: ({ write }) =>
    write ? [{ from: join("node_modules", "@demlik", "tea", "LICENSE"), to: join("dist", TEA_OUT) }] : [],
  // Rewrites `publishConfig.exports` from the entries on every build, so the tarball's `exports` name `dist/` only.
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
