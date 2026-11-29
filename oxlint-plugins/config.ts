// The lint configs as their own files write them, for the readers that need their blocks as written and
// not as `oxlint --print-config` resolves them (levels such as "error", options not yet wrapped). The root's is
// JSON with comments (`.oxlintrc.json`), read with its comments cut; a package's is code (`oxlint.config.ts`),
// so Node runs it in a child process and prints its value.
//
// The repo has one config at the top and one in each package that keeps its own (@kalfa/quality/oxlint/config/base builds
// them). Oxlint lints each file under the config nearest to it, and reads each config's globs from that
// config's folder. The readers here take one flat config instead (`flatConfig`): the same rules for each
// file, with every glob written from the top, so a reader can write it into a scratch folder and lint a
// planted file at its repo path under one config.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, matchesGlob, relative } from "node:path";

/** A package's own config file's name (lint-config modules build it), and a config written as code at the top. */
export const CONFIG = "oxlint.config.ts";

/** The root's config file, as main holds it today: JSON with comments. A repo may hold `oxlint.config.ts` there instead. */
export const ROOT_CONFIG = ".oxlintrc.json";

/** The root config file of the repo at `root`: `.oxlintrc.json` when it has one, else `oxlint.config.ts`. */
export const rootConfig = (root: string): string =>
  existsSync(join(root, ROOT_CONFIG)) ? join(root, ROOT_CONFIG) : join(root, CONFIG);

/** Every name oxlint takes as a folder's config on its own (its nested-config docs). */
const CONFIG_NAMES: ReadonlyArray<string> = [".oxlintrc.json", ".oxlintrc.jsonc", CONFIG, "oxlint.config.mts"];

/** The text with its line and block comments cut, a comment mark inside a string kept: JSON with comments as JSON. */
const uncommented = (text: string): string => {
  let out = "";
  let at = 0;

  while (at < text.length) {
    const here = text[at] ?? "";
    const next = text[at + 1] ?? "";

    if (here === '"') {
      let end = at + 1;

      while (end < text.length && text[end] !== '"') {
        end += text[end] === "\\" ? 2 : 1;
      }

      out += text.slice(at, end + 1);
      at = end + 1;
    } else if (here === "/" && next === "/") {
      const end = text.indexOf("\n", at);
      at = end < 0 ? text.length : end;
    } else if (here === "/" && next === "*") {
      const end = text.indexOf("*/", at + 2);
      at = end < 0 ? text.length : end + 2;
    } else {
      out += here;
      at += 1;
    }
  }

  return out;
};

/**
 * The value `file` holds as JSON text: a JSON config's text with its comments cut, or the value a code config
 * exports by default. It throws when Node cannot run the file or the JSON does not parse.
 */
export const configTextAt = (file: string): string =>
  file.endsWith(".json") || file.endsWith(".jsonc")
    ? JSON.stringify(JSON.parse(uncommented(readFileSync(file, "utf8"))))
    : codeTextAt(file);

/** The value a code config exports by default, as JSON text; it throws when Node cannot run the file. */
const codeTextAt = (file: string): string => {
  const ran = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      "const config = await import(process.argv[1]); process.stdout.write(JSON.stringify(config.default));",
      file,
    ],
    { encoding: "utf8", maxBuffer: 2 ** 28 },
  );

  if (ran.status !== 0) {
    throw new Error(`could not run ${file}: ${ran.stderr}`);
  }

  return ran.stdout;
};

/** The values `files` export by default, each as JSON text, read by one Node; it throws when Node cannot run one. */
export const configTextsAt = (files: ReadonlyArray<string>): ReadonlyArray<string> => {
  const ran = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      "const out = []; for (const file of process.argv.slice(1)) out.push(JSON.stringify((await import(file)).default)); process.stdout.write(JSON.stringify(out));",
      ...files,
    ],
    { encoding: "utf8", maxBuffer: 2 ** 28 },
  );

  if (ran.status !== 0) {
    throw new Error(`could not run ${files.join(", ")}: ${ran.stderr}`);
  }

  return JSON.parse(ran.stdout);
};

/** One block of a config, as its file writes it. */
interface Block {
  readonly files: ReadonlyArray<string>;
  readonly excludeFiles?: ReadonlyArray<string>;
  readonly rules?: Readonly<Record<string, unknown>>;
}

/** A config as its file writes it: the fields the readers here touch, and the rest as they are. */
interface Written {
  readonly jsPlugins?: ReadonlyArray<string | { readonly name: string; readonly specifier: string }>;
  readonly ignorePatterns?: ReadonlyArray<string>;
  readonly overrides?: ReadonlyArray<Block>;
  readonly [key: string]: unknown;
}

const SKIP = new Set(["node_modules", ".git"]);

/** Every file under `root` with one of oxlint's config names, from the top, but those in `node_modules` and `.git`. */
export const configFiles = (root: string): ReadonlyArray<string> => {
  const found: Array<string> = [];

  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;

      if (entry.isDirectory() && !SKIP.has(entry.name)) {
        walk(path);
      } else if ((entry.isFile() || entry.isSymbolicLink()) && CONFIG_NAMES.includes(entry.name)) {
        found.push(path);
      }
    }
  };

  walk("");

  return found.toSorted();
};

/** The folder a config file stands for, from the top: `""` for the root's. */
const folderOf = (file: string): string => (file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "");

/** The written config of the repo at `root`, its top config alone. */
const top = (root: string): Written => JSON.parse(configTextAt(rootConfig(root)));

/**
 * The packages under `root` that keep an `oxlint.config.ts` of their own, from the top, sorted: each folder with a
 * `package.json` and a config. A config in a folder the root's `ignorePatterns` leave out (a fixture) is no
 * package's: oxlint lints no file under it. A config in a folder with no `package.json` is no package's either, and
 * the lint run refuses it (configs.ts).
 */
export const packageFolders = (root: string): ReadonlyArray<string> => {
  const ignored = top(root).ignorePatterns ?? [];

  return configFiles(root)
    .filter((file) => file.endsWith(`/${CONFIG}`) && !ignored.some((glob) => matchesGlob(file, glob)))
    .map(folderOf)
    .filter((folder) => existsSync(join(root, folder, "package.json")));
};

/**
 * Whether `glob`, written from the top, matches some path under `folder`: it is walked segment by segment against the
 * folder's own segments, a `**` taking none or more of them.
 */
const reaches = (glob: string, folder: string): boolean => {
  const parts = glob.split("/");
  const dirs = folder.split("/");
  const seen = new Set<string>();

  const walk = (at: number, depth: number): boolean => {
    const key = `${at},${depth}`;

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);

    if (depth === dirs.length) {
      return at < parts.length;
    }

    const part = parts[at];

    if (part === undefined) {
      return false;
    }

    if (part === "**") {
      return walk(at + 1, depth) || walk(at, depth + 1);
    }

    return matchesGlob(dirs[depth] ?? "", part) && walk(at + 1, depth + 1);
  };

  return walk(0, 0);
};

/** A glob of a package's config, written from the top: `./a.ts` and `a.ts` under `kalfa/x` are `kalfa/x/a.ts`. */
const under = (folder: string, glob: string): string => `${folder}/${glob.startsWith("./") ? glob.slice(2) : glob}`;

/** A plugin path as the root's config would write it: from the top, with `./`. */
const fromTop = (root: string, path: string): string =>
  isAbsolute(path) && !relative(root, path).startsWith("..") ? `./${relative(root, path)}` : path;

/**
 * The repo's configs as one config with every glob written from the top: the root's blocks, each excluding the
 * package folders its globs reach, then each package's blocks with its folder in front. A file gets the same rules
 * from it as from the config nearest to it, because a package's blocks apply only inside its folder and the
 * root's only outside every package. With `exact` false the root's blocks keep their own excludes only
 * (`writtenText`). Its plugin paths are written from the top, so the flat config runs in a
 * scratch folder that links `oxlint-plugins/` and `vendor/` in.
 */
export const flatConfig = (root: string, exact = true): Written => {
  const config = top(root);
  const folders = packageFolders(root);

  const texts = configTextsAt(folders.map((folder) => join(root, folder, CONFIG)));

  const own = folders.flatMap((folder, at): ReadonlyArray<Block> => {
    const read: Written = JSON.parse(texts[at] ?? "{}");

    return (read.overrides ?? []).map((block) => ({
      files: block.files.map((glob) => under(folder, glob)),
      ...(block.excludeFiles === undefined
        ? {}
        : { excludeFiles: block.excludeFiles.map((glob) => under(folder, glob)) }),
      ...(block.rules === undefined ? {} : { rules: block.rules }),
    }));
  });

  return {
    ...config,
    jsPlugins: (config.jsPlugins ?? []).map((plugin) =>
      typeof plugin === "string"
        ? fromTop(root, plugin)
        : { name: plugin.name, specifier: fromTop(root, plugin.specifier) },
    ),
    overrides: [
      ...(config.overrides ?? []).map((block) => {
        const inside = exact ? folders.filter((folder) => block.files.some((glob) => reaches(glob, folder))) : [];

        return inside.length === 0
          ? block
          : { ...block, excludeFiles: [...(block.excludeFiles ?? []), ...inside.map((folder) => `${folder}/**`)] };
      }),
      ...own,
    ],
  };
};

/** The configs of the repo at `root` as one flat config (`flatConfig`), as JSON text. */
export const configText = (root: string): string => JSON.stringify(flatConfig(root));

/**
 * Every block of the repo's configs as its config writes it, with each package's globs written from the top, as
 * JSON text: the flat config without the package folders it adds to the root's excludes. Oxlint would not read
 * it the same way, since the root's blocks reach into the packages here. It is what the anti-slop lock reads,
 * where an exclude list is the list each config writes.
 */
export const writtenText = (root: string): string => JSON.stringify(flatConfig(root, false));
