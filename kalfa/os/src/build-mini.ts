import { parseArgs } from "node:util";

import { Effect, Equal, FileSystem, Path } from "effect";
import type { Plugin } from "esbuild";

import { binding } from "./build-binding.ts";
import { compile, failure } from "./build-compiler.ts";
import type { Resolutions } from "./build-inputs.ts";
import { copyPackage, writeOutput } from "./build-output.ts";
import { readFiles } from "./build-pack.ts";
import { input, services } from "./build-proof.ts";
import { capture } from "./build-snapshot.ts";
import { versioned } from "./build.ts";

// `build-mini.ts [output] [--entry file] [--config file] [--pack folder]...`: an app names its own entry, the program that answers for
// its settings, and the packs it holds.
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    entry: { type: "string", default: "src/mini-bin.ts" },
    config: { type: "string" },
    pack: { type: "string", multiple: true, default: [] },
  },
});

/** How the built module loads one program. */
const loading = (entry: string) =>
  `Effect.promise(()=>import(${JSON.stringify(entry)}).then(({declaration,implementation})=>({declaration,implementation,version})))`;
/** One file of a pack, byte for byte. Text would lose a mark at its start, and would mend a broken file. */
const carried = ({ path, bytes }: { readonly path: string; readonly bytes: Uint8Array }) =>
  `{path:${JSON.stringify(path)},bytes:Uint8Array.fromBase64(${JSON.stringify(Buffer.from(bytes).toString("base64"))})}`;
/** The packs' programs, scripts and documents as one module, with each program's version and no path of this checkout. */
const packed = Effect.fnUntraced(function* (folder: string) {
  const path = yield* Path.Path;
  const url = yield* path.toFileUrl(path.resolve(folder) + path.sep).pipe(Effect.mapError(input));
  const sources: string[] = [];
  // As in `buildPack`: the programs share most of their imports. The second look at the pack starts a map of its own.
  const resolutions: Resolutions = new Map();
  const { name, files, documents } = yield* readFiles(url, (entry) =>
    versioned({ entry, target: "node26" }, resolutions).pipe(
      Effect.map(({ program: { version }, inputs }) => {
        sources.push(entry);
        return { version, inputs };
      }),
    ),
  );
  const rows = files.map((file) => {
    if ("bytes" in file) return carried(file);
    return `((version)=>({path:${JSON.stringify(file.path)},version,load:${loading(sources.shift()!)}}))(${JSON.stringify(file.version)})`;
  });
  return `{name:${JSON.stringify(name)},files:[${rows.join(",")}],documents:[${documents.map(carried).join(",")}]}`;
});

/** The project's own config program, in the same words, or none. */
const configured = Effect.fnUntraced(function* (file: string | undefined) {
  if (file === undefined) return "undefined";
  const entry = (yield* Path.Path).resolve(file);
  const { program } = yield* versioned({ entry, target: "node26" });
  return `((version)=>({version,load:${loading(entry)}}))(${JSON.stringify(program.version)})`;
});

const build = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.dirname(import.meta.dirname);
  const before = yield* capture();
  const { plugin } = yield* binding("mini");
  const destination = path.resolve(positionals[0] ?? "dist/mini");
  const outfile = path.join(destination, "kalfa");
  const sources = Effect.all({
    packs: Effect.forEach(values.pack, packed),
    config: configured(values.config),
  });
  const held = yield* sources;
  const holding: Plugin = {
    name: "installed-packs",
    setup(plugin) {
      plugin.onLoad({ filter: /\/InstalledPacks\.ts$/ }, () => ({
        contents: `import {Effect} from "effect";export const packs=[${held.packs.join(",")}];export const config=${held.config};`,
        resolveDir: import.meta.dirname,
      }));
    },
  };
  const result = compile({
    absWorkingDir: root,
    plugins: [plugin, holding],
    entryPoints: [path.resolve(values.entry)],
    outfile,
    platform: "node",
    target: "node26",
    format: "esm",
    bundle: true,
    external: ["ws"],
    metafile: true,
    write: false,
    banner: {
      js: 'import {createRequire as makeNodeRequire} from "node:module";const require=makeNodeRequire(import.meta.url);',
    },
  });
  const { outputFiles } = yield* result;
  if (outputFiles.length !== 1 || outputFiles[0]?.path !== outfile)
    return yield* failure("build", new Error("Unexpected mini output"));
  yield* writeOutput(outfile, outputFiles[0].contents);
  yield* fs.chmod(outfile, 0o755);
  yield* fs.writeFileString(
    path.join(destination, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  const url = yield* Effect.try({ try: () => new URL(import.meta.resolve("ws")), catch: input });
  const entry = yield* path.fromFileUrl(url).pipe(Effect.mapError(input));
  yield* copyPackage(path.dirname(entry), path.join(destination, "node_modules", "ws"));
  const again = (yield* result).outputFiles[0]?.contents;
  if (
    (yield* capture()) !== before ||
    !Equal.equals(yield* sources, held) ||
    !again ||
    Buffer.compare(again, outputFiles[0].contents) !== 0
  )
    return yield* input(new Error("The mini inputs changed during packaging"));
});
await Effect.runPromise(
  build.pipe(
    Effect.catchTag("PlatformError", (cause) => Effect.fail(input(cause))),
    Effect.provide(services),
  ),
);
