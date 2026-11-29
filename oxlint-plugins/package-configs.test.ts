// T2544: each package keeps its own lint config, built on the shared base (@kalfa/quality/oxlint/config/base), and `pnpm lint`
// lints each file under the config nearest to it, as oxlint does on its own. These laws hold that no folder
// loses a rule on the way:
//
//   P1  in each package, a planted finding of each rule family fires: a base rule, a block the packages share,
//       and the package's own block;
//   P2  the run refuses each config that could take a folder out: a stray config file, an empty or hand-made
//       one, one that ignores its whole folder or extends another, and an option only the root may set;
//   P3  the flat config the readers take (config.ts) gives each file the rules its nearest config gives it, as
//       oxlint itself matches the blocks.
//
// Each law was planted once (a config or a check broken, the law seen red), then undone. The plants are in the
// commit that adds this file.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, matchesGlob } from "node:path";
import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { afterAll, expect, it } from "vitest";
import { CONFIG, configTextAt, configTextsAt, flatConfig, packageFolders, rootConfig } from "./config.ts";
import { checkConfigs, OXLINT } from "./configs.ts";

const ROOT = join(import.meta.dirname, "..");

const BIN = join(ROOT, "node_modules", ".bin", "oxlint");

const home = mkdtempSync(join(tmpdir(), "package-configs-law-"));

afterAll(() => rmSync(home, { recursive: true, force: true }));

/** The folders that keep a config of their own, and the config files: the root's first. */
const PACKAGES = packageFolders(ROOT);

const CONFIGS = [basename(rootConfig(ROOT)), ...PACKAGES.map((folder) => `${folder}/${CONFIG}`)];

interface Block {
  readonly files: ReadonlyArray<string>;
  readonly excludeFiles?: ReadonlyArray<string>;
  readonly rules: Readonly<Record<string, unknown>>;
}

interface Written {
  readonly rules?: Readonly<Record<string, unknown>>;
  readonly overrides?: ReadonlyArray<Block>;
}

/** Each config's value as its file exports it, in `CONFIGS`' order. */
const written = (): ReadonlyArray<Written> => [
  JSON.parse(configTextAt(rootConfig(ROOT))),
  ...configTextsAt(CONFIGS.slice(1).map((file) => join(ROOT, file))).map((text) => JSON.parse(text)),
];

let made = 0;

/**
 * A scratch repo that holds the real configs at their paths, each package's manifest beside its config, and the
 * shared modules' package (@kalfa/quality) linked into `node_modules`, so each package config imports the real base.
 * Nothing is written inside the repo.
 */
const scratch = (): string => {
  made += 1;
  const at = join(home, String(made));

  for (const file of CONFIGS) {
    mkdirSync(dirname(join(at, file)), { recursive: true });
    copyFileSync(join(ROOT, file), join(at, file));
  }

  // A folder is a package by its manifest.
  for (const folder of PACKAGES) {
    symlinkSync(join(ROOT, folder, "package.json"), join(at, folder, "package.json"));
  }

  // The root's config loads the plugins from its own folder.
  symlinkSync(join(ROOT, "oxlint-plugins"), join(at, "oxlint-plugins"));
  symlinkSync(join(ROOT, "vendor"), join(at, "vendor"));
  mkdirSync(join(at, "node_modules", "@kalfa"), { recursive: true });
  symlinkSync(join(ROOT, "kalfa", "quality"), join(at, "node_modules", "@kalfa", "quality"));

  return at;
};

/** Writes `text` at `file` under `at`, its folders made. */
const put = (at: string, file: string, text: string) => {
  mkdirSync(dirname(join(at, file)), { recursive: true });
  writeFileSync(join(at, file), text);
};

/** Each fire of a run of oxlint from the top of `at`, as `pnpm lint` runs it, as `<file> <code>`. */
const fires = (at: string, files: ReadonlyArray<string>): ReadonlySet<string> => {
  const ran = spawnSync(BIN, [...OXLINT, ...files], { cwd: at, encoding: "utf8", maxBuffer: 2 ** 28 });

  const report: { readonly diagnostics: ReadonlyArray<{ readonly filename?: string; readonly code?: string }> } =
    JSON.parse(ran.stdout);

  return new Set(report.diagnostics.map((d) => `${d.filename ?? ""} ${d.code ?? ""}`));
};

/** The rule sets the root's blocks hold: a package block with one of them takes a shared set, and any other is its own. */
const SHARED_SETS = (written()[0]?.overrides ?? []).map((block) => block.rules);

/** A file path a glob matches, written in the package: `src/**` is `src/planted.ts`. */
const concrete = (glob: string): string => {
  const parts = glob
    .replace(/^\.\//, "")
    .split("/")
    .filter((part) => part !== "**")
    .map((part) => part.replace(/\{([^,}]*)[^}]*\}/g, "$1").replaceAll("*", "planted"));

  return /\.[cm]?[jt]sx?$/.test(parts.at(-1) ?? "") ? parts.join("/") : [...parts, "planted.ts"].join("/");
};

const matches = (path: string, glob: string) => matchesGlob(path, glob.replace(/^\.\//, ""));

const RESTRICTED = "eslint/no-restricted-imports";

/**
 * A planted import its own block bans, at a path the block covers: the package's first own block whose ban is the
 * one in force there (no later block replaces the list). `null` when the package writes no ban of its own.
 */
const ownBan = (config: Written): { readonly file: string; readonly text: string } | null => {
  const blocks = config.overrides ?? [];
  const own = blocks.filter((block) => !SHARED_SETS.some((set) => isDeepStrictEqual(set, block.rules)));

  for (const block of own) {
    const setting = block.rules[RESTRICTED];

    const options: { readonly paths?: ReadonlyArray<unknown> } | undefined = Array.isArray(setting)
      ? setting[1]
      : undefined;

    const ban = (options?.paths ?? []).find(
      (path): path is { readonly name: string; readonly importNames?: ReadonlyArray<string> } =>
        typeof path === "object" && path !== null && "name" in path,
    );

    const file = block.files.map(concrete).find((path) => block.files.some((glob) => matches(path, glob)));

    if (ban === undefined || file === undefined || (block.excludeFiles ?? []).some((glob) => matches(file, glob))) {
      continue;
    }

    const last = blocks.findLast(
      (other) =>
        other.rules[RESTRICTED] !== undefined &&
        other.files.some((glob) => matches(file, glob)) &&
        !(other.excludeFiles ?? []).some((glob) => matches(file, glob)),
    );

    if (last === block) {
      const named = ban.importNames?.[0];

      const text =
        named === undefined
          ? `import "${ban.name}";\nexport const plantedOwn = 1;\n`
          : `import { ${named} } from "${ban.name}";\nexport const plantedOwn = ${named};\n`;

      return { file, text };
    }
  }

  return null;
};

// Plant: each package's config written as the M1 shape, `extends` of the root's with its own blocks: red, the
// shared and own plants fire in no package. Plant: packageConfig left the base's jsPlugins out: red, no fabrika
// rule fires.
it("scenario: P1, in each package a base rule, a shared block and its own block each fire on a planted file", () => {
  const at = scratch();
  const configs = written().slice(1);
  const expected: Array<string> = [];
  const own: Array<string> = [];

  for (const [i, folder] of PACKAGES.entries()) {
    const config = configs[i];

    put(at, `${folder}/planted-base.ts`, `// one ${String.fromCodePoint(0x2014)} two\nexport const plantedBase = 1;\n`);
    expected.push(`${folder}/planted-base.ts fabrika(no-em-dash)`);
    put(at, `${folder}/planted.test.ts`, "declare const planted: number;\nexport const plantedShared = planted;\n");
    expected.push(`${folder}/planted.test.ts fabrika(no-declare-in-tests)`);

    const ban = config === undefined ? null : ownBan(config);

    if (ban !== null) {
      put(at, `${folder}/${ban.file}`, ban.text);
      expected.push(`${folder}/${ban.file} eslint(no-restricted-imports)`);
      own.push(folder);
    }
  }

  const fired = fires(
    at,
    expected.map((line) => line.slice(0, line.indexOf(" "))),
  );

  expect(expected.filter((line) => !fired.has(line))).toEqual([]);
  // Every package was planted for the base and the shared family, and some write bans of their own.
  expect(expected.length - own.length).toBe(2 * PACKAGES.length);
  expect(own.length).toBeGreaterThan(0);
});

/** One way to break a scratch repo's configs: the path the refusal must name, and what the refusal says of it. */
interface Break {
  readonly named: string;
  readonly says: string;
}

const own = (folder: string, says: string): Break => ({ named: `${folder}/${CONFIG}`, says });

/** Writes `config` as the package's own config, changed by `change`. */
const changed = (at: string, folder: string, config: Written, change: Readonly<Record<string, unknown>>) =>
  put(at, `${folder}/${CONFIG}`, `export default ${JSON.stringify({ ...config, ...change })};\n`);

const BREAKS: Readonly<Record<string, (at: string, folder: string, config: Written) => Break>> = {
  stray: (at, folder) => {
    put(at, `${folder}/stray/.oxlintrc.json`, "{}\n");

    return { named: `${folder}/stray/.oxlintrc.json`, says: "oxlint reads this file as its folder's config" };
  },
  empty: (at, folder) => {
    put(at, `${folder}/${CONFIG}`, "export default {};\n");

    return own(folder, "its rules differ");
  },
  plugins: (at, folder, config) => {
    changed(at, folder, config, { jsPlugins: [] });

    return own(folder, "its jsPlugins differ");
  },
  rule: (at, folder, config) => {
    const [, ...kept] = Object.entries(config.rules ?? {});
    changed(at, folder, config, { rules: Object.fromEntries(kept) });

    return own(folder, "its rules differ");
  },
  ignores: (at, folder, config) => {
    changed(at, folder, config, { ignorePatterns: ["**"] });

    return own(folder, "its ignorePatterns are not");
  },
  extends: (at, folder, config) => {
    changed(at, folder, config, { extends: [] });

    return own(folder, "extends is no field");
  },
  options: (at, folder, config) => {
    changed(at, folder, config, { options: { reportUnusedDisableDirectives: "error" } });

    return own(folder, "only the root's config may set options");
  },
};

const RUNS = 24;

// Plant: checkConfigs returned only the stray lines: red, the empty, plugins, rule and options breaks passed.
it("P2: the run refuses each config that could take a folder out, and passes the repo's own", () => {
  const configs = written().slice(1);

  const clean = scratch();
  expect(spawnSync("git", ["init", "-q", clean], { encoding: "utf8" }).status).toBe(0);
  expect(checkConfigs(clean, true)).toEqual([]);

  const kinds = new Set<string>();
  let drawn = 0;

  fc.assert(
    fc.property(
      fc.constantFrom(...Object.keys(BREAKS)),
      fc.integer({ min: 0, max: PACKAGES.length - 1 }),
      (kind, i) => {
        drawn += 1;
        kinds.add(kind);
        const at = scratch();
        const folder = PACKAGES[i] ?? "";
        const git = spawnSync("git", ["init", "-q", at], { encoding: "utf8" });
        expect(git.status).toBe(0);
        const made = BREAKS[kind]?.(at, folder, configs[i] ?? { rules: {}, overrides: [] });

        expect(made).toBeDefined();
        // Each break is refused by its own check, naming the file, whatever else the run also says of it.
        expect(
          checkConfigs(at, true).some((line) => made !== undefined && line.startsWith(`${made.named}: ${made.says}`)),
          kind,
        ).toBe(true);
      },
    ),
    { seed: 119120, numRuns: RUNS },
  );

  expect(drawn).toBe(RUNS);
  expect([...kinds].toSorted()).toEqual(Object.keys(BREAKS).toSorted());
});

/** A config as the probe reads it: its rules, blocks and ignore patterns. */
interface Probed {
  readonly rules?: Readonly<Record<string, unknown>>;
  readonly ignorePatterns?: ReadonlyArray<string>;
  readonly overrides?: ReadonlyArray<{
    readonly files: ReadonlyArray<string>;
    readonly excludeFiles?: ReadonlyArray<string>;
    readonly rules?: Readonly<Record<string, unknown>>;
  }>;
}

/** The rules each file gets from `configs` (each `[folder, config]`), as oxlint matches their blocks on `files`. */
const probed = (
  files: ReadonlyArray<string>,
  configs: ReadonlyArray<readonly [string, Probed]>,
): ReadonlyMap<string, string> => {
  made += 1;
  const at = join(home, String(made));
  const most = Math.max(...configs.map(([, config]) => config.overrides?.length ?? 0));
  const plugin = join(home, `probe-${made}.js`);

  writeFileSync(
    plugin,
    `const rule = (name) => ({ create: (context) => ({ Program: (node) => context.report({ node, message: name }) }) });
const rules = { all: rule("all") };
for (let i = 0; i < ${most}; i += 1) rules["b" + i] = rule("b" + i);
export default { meta: { name: "probe" }, rules };
`,
  );

  // A config's own path holds its probe twin, never an empty file: oxlint would take that as the folder's config.
  for (const file of files.filter((each) => !CONFIGS.includes(each))) {
    put(at, file, "");
  }

  for (const [folder, config] of configs) {
    const probe = {
      plugins: [],
      categories: { correctness: "off" },
      jsPlugins: [plugin],
      ignorePatterns: config.ignorePatterns ?? [],
      rules: { "probe/all": "error" },
      overrides: (config.overrides ?? []).map((block, i) => ({ ...block, rules: { [`probe/b${i}`]: "error" } })),
    };

    put(at, folder === "" ? CONFIG : `${folder}/${CONFIG}`, `export default ${JSON.stringify(probe)};\n`);
  }

  const ran = spawnSync(BIN, OXLINT, { cwd: at, encoding: "utf8", maxBuffer: 2 ** 30 });

  const report: { readonly diagnostics: ReadonlyArray<{ readonly filename: string; readonly message: string }> } =
    JSON.parse(ran.stdout);

  const matched = new Map<string, Array<number>>();

  for (const { filename, message } of report.diagnostics) {
    const list = matched.get(filename) ?? [];
    matched.set(filename, message === "all" ? list : [...list, Number(message.slice(1))]);
  }

  const folders = configs.map(([folder]) => folder).toSorted((a, b) => b.length - a.length);

  return new Map(
    [...matched].map(([file, blocks]) => {
      const folder = folders.find((each) => each === "" || file.startsWith(`${each}/`)) ?? "";
      const config = configs.find(([each]) => each === folder)?.[1];

      const rules: Record<string, unknown> = { ...config?.rules };

      for (const at of blocks.toSorted((a, b) => a - b)) {
        Object.assign(rules, config?.overrides?.[at]?.rules);
      }

      return [file, JSON.stringify(Object.entries(rules).toSorted(([a], [b]) => a.localeCompare(b)))] as const;
    }),
  );
};

// Plant: flatConfig left the root's blocks without the package folders they reach: red, the files of those
// packages took root blocks too. Plant: flatConfig put no folder in front of a package's globs: red, a package
// block met the whole repo.
it("scenario: P3, the flat config gives each file the rules the config nearest to it gives it", () => {
  const listed = spawnSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8", maxBuffer: 2 ** 28 });
  const files = listed.stdout.split("\n").filter((file) => /\.[cm]?[jt]sx?$/.test(file));
  const configs = written();
  const folders = ["", ...PACKAGES];

  const nested = probed(
    files,
    folders.map((folder, i) => [folder, configs[i] ?? { rules: {}, overrides: [] }] as const),
  );

  const flat = probed(files, [["", flatConfig(ROOT)]]);

  // The configs are files only the nested run holds; every other file is in both.
  const linted = (map: ReadonlyMap<string, string>) =>
    [...map.keys()].filter((file) => !CONFIGS.includes(file)).toSorted();

  expect(nested.size).toBeGreaterThan(PACKAGES.length);
  expect(linted(flat)).toEqual(linted(nested));
  expect(linted(nested).filter((file) => flat.get(file) !== nested.get(file))).toEqual([]);
});
