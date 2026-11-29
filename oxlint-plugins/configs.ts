// What `pnpm lint` holds of the lint configs before it runs oxlint (lint.ts), and the flat config's printed
// form for the checks that read oxlint's own reading of the config.
//
// Oxlint lints each file under the config nearest to it, and a config in any folder counts: an empty one turns
// every rule off in its folder with no error, and one that drops a plugin drops that plugin's rules with no error.
// So the only configs allowed are the root's and a package's, a package's keeping the root's base fields as they
// are (@kalfa/quality/oxlint/config/base): a package adds blocks and nothing else. A package with no config of its
// own is linted by the root's, as before decision 0098; issue 2559 is the rule that asks each to keep its own.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, matchesGlob, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CONFIG, configFiles, configTextAt, configTextsAt, flatConfig, packageFolders, rootConfig } from "./config.ts";

/**
 * The flags of oxlint's run in `pnpm lint` before the paths, past the config it is given: no `.gitignore` hides a file
 * (lint.ts holds that apart), and the report is JSON.
 */
export const OXLINT: ReadonlyArray<string> = ["--no-ignore", "--format=json"];

/** The base's fields a config keeps as they are: a package's own work is its blocks. */
const KEPT = ["plugins", "jsPlugins", "categories", "rules", "settings", "env", "globals"] as const;

/** Every field a config here may have. */
const FIELDS = new Set<string>([...KEPT, "ignorePatterns", "options", "overrides"]);

const HOW = "a folder's lint config is an oxlint.config.ts built by packageConfig (@kalfa/quality/oxlint/config/base)";

/** A config's plugin list with each path made whole (and real) from the config's folder, so two folders' lists compare. */
const plugins = (value: unknown, dir: string): unknown =>
  Array.isArray(value)
    ? value.map((plugin: unknown) => {
        const whole = (path: string) => {
          const full = path.startsWith(".") ? resolve(dir, path) : path;

          return existsSync(full) ? realpathSync(full) : full;
        };

        if (typeof plugin === "string") {
          return whole(plugin);
        }

        return typeof plugin === "object" && plugin !== null && "specifier" in plugin
          ? { ...plugin, specifier: whole(String(plugin.specifier)) }
          : plugin;
      })
    : value;

/**
 * One line for each config the run must refuse, none when all hold: a config file oxlint would read that is not
 * an `oxlint.config.ts`, a package's config whose base fields are not the root config's, a package config with an
 * option only the root may set.
 */
export const checkConfigs = (root: string, whole: boolean): ReadonlyArray<string> => {
  const configs = configFiles(root);

  const topFile = rootConfig(root);
  const own = basename(topFile);
  const top: Readonly<Record<string, unknown>> = configs.includes(own) ? JSON.parse(configTextAt(topFile)) : {};

  const ignored = Array.isArray(top["ignorePatterns"]) ? top["ignorePatterns"].map(String) : [];
  const live = configs.filter((file) => !ignored.some((glob) => matchesGlob(file, glob)));
  const packages = packageFolders(root);
  const nested = packages.map((folder) => `${folder}/${CONFIG}`);
  const texts = configTextsAt(nested.map((file) => join(root, file)));
  // The ignore patterns of the root's that reach every folder, which each package's config keeps.
  const everywhere = ignored.filter((glob) => glob.startsWith("**/"));

  // Any other config file: oxlint alone and an editor obey it, though the lint run does not.
  const strays = live
    .filter((file) => file !== own && !nested.includes(file))
    .map((file) => `${file}: oxlint reads this file as its folder's config, and ${HOW}`);

  const built = nested.flatMap((file, at) => {
    const config: Readonly<Record<string, unknown>> = JSON.parse(texts[at] ?? "{}");

    return [
      ...KEPT.filter((field) =>
        field === "jsPlugins"
          ? !isDeepStrictEqual(plugins(config[field], join(root, dirname(file))), plugins(top[field], root))
          : !isDeepStrictEqual(config[field], top[field]),
      ).map((field) => `${file}: its ${field} differ from the root config's, and ${HOW}`),
      ...(isDeepStrictEqual(config["ignorePatterns"], everywhere)
        ? []
        : [`${file}: its ignorePatterns are not the root config's that reach every folder, and ${HOW}`]),
      ...(config["options"] === undefined ? [] : [`${file}: only the root's config may set options`]),
      ...Object.keys(config)
        .filter((field) => !FIELDS.has(field))
        .map((field) => `${file}: ${field} is no field of a lint config here, and ${HOW}`),
    ];
  });

  // A stray anywhere is found only by a whole run, which reads every folder.
  if (!whole) {
    return built;
  }

  return [...strays, ...built];
};

/**
 * `oxlint --print-config` for the flat config (config.ts), which gives each file the rules its nearest config
 * gives it: oxlint's own reading of every block, comments and overrides resolved. The plugin paths go in whole,
 * so oxlint loads them from the scratch folder the config is written to. With `exact` false it prints the blocks
 * as each config writes them (config.ts, `writtenText`), as the anti-slop lock reads them.
 */
export const printFlat = (root: string, exact = true) => {
  const flat = flatConfig(root, exact);
  const home = mkdtempSync(join(tmpdir(), "lint-flat-"));
  const file = join(home, "oxlintrc.json");

  const whole = (path: string) => (path.startsWith("./") ? join(root, path) : path);

  writeFileSync(
    file,
    JSON.stringify({
      ...flat,
      jsPlugins: (flat.jsPlugins ?? []).map((plugin) =>
        typeof plugin === "string" ? whole(plugin) : { name: plugin.name, specifier: whole(plugin.specifier) },
      ),
    }),
  );

  try {
    return spawnSync(join(root, "node_modules", ".bin", "oxlint"), [`--config=${file}`, "--print-config"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 2 ** 28,
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
};
