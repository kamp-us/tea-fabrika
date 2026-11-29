/**
 * The import bans more than one config takes, each written once: one entry of a `no-restricted-imports`
 * `paths` or `patterns` list. A block's list replaces an earlier block's list whole, so a block names every ban
 * its files keep.
 */
/**
 * The ban `radixUiColors` (its message says what to do).
 *
 * @category lint config
 */
export const radixUiColors = {
  name: "@radix-ui/colors",
  message: "Code never reaches a primitive: read a token. Only packages/fabrika-design/src/build/ imports Radix.",
};

/**
 * The ban `playwrightElectron` (its message says what to do).
 *
 * @category lint config
 */
export const playwrightElectron = {
  name: "playwright",
  importNames: ["_electron"],
  message: "Launch a test window through apps/fabrika/test-window.ts.",
};

/**
 * The ban `playwrightTestElectron` (its message says what to do).
 *
 * @category lint config
 */
export const playwrightTestElectron = {
  name: "@playwright/test",
  importNames: ["_electron"],
  message: "Launch a test window through apps/fabrika/test-window.ts.",
};

/**
 * The ban `radixUiColorsAny` (its message says what to do).
 *
 * @category lint config
 */
export const radixUiColorsAny = {
  group: ["@radix-ui/colors/*"],
  message: "Code never reaches a primitive: read a token. Only packages/fabrika-design/src/build/ imports Radix.",
};

/**
 * The ban `decimalturnTomlPatch` (its message says what to do).
 *
 * @category lint config
 */
export const decimalturnTomlPatch = {
  name: "@decimalturn/toml-patch",
  message: "L10 (T877): only settings/TomlParser.ts imports the TOML serializer. Edit through the Toml service.",
};

/**
 * The ban `tomlEslintParser` (its message says what to do).
 *
 * @category lint config
 */
export const tomlEslintParser = {
  name: "toml-eslint-parser",
  message:
    "L15 (T664): only settings/TomlParser.ts imports toml-eslint-parser. Read TOML through the settings module's Toml service.",
};

/**
 * The ban `reactUseState` (its message says what to do).
 *
 * @category lint config
 */
export const reactUseState = {
  name: "react",
  importNames: ["useState"],
  message: "P14 L19: state lives in a tea machine, never useState (Elm first). Read it through tea's useRuntime.",
};

/**
 * The ban `anyOxlintPluginsPlantTs` (its message says what to do).
 *
 * @category lint config
 */
export const anyOxlintPluginsPlantTs = {
  group: ["**/oxlint-plugins/plant.ts", "**/oxlint-plugins/plant"],
  message:
    "CI paths, law 20: only a test on the reader list in .github/ci/changes.mjs imports the exam's plant helper, so a comment-only change still runs it. Put the test on that list, and in the exemption override at the end of this file.",
};

/**
 * The ban `decimalturnTomlPatchAny` (its message says what to do).
 *
 * @category lint config
 */
export const decimalturnTomlPatchAny = {
  group: ["@decimalturn/toml-patch/**"],
  message: "L10 (T877): only settings/TomlParser.ts imports the TOML serializer. Edit through the Toml service.",
};

/**
 * The ban `tomlEslintParserAny` (its message says what to do).
 *
 * @category lint config
 */
export const tomlEslintParserAny = {
  group: ["toml-eslint-parser/**"],
  message:
    "L15 (T664): only settings/TomlParser.ts imports toml-eslint-parser. Read TOML through the settings module's Toml service.",
};

/**
 * The ban `anySettingsTomlParserTs` (its message says what to do).
 *
 * @category lint config
 */
export const anySettingsTomlParserTs = {
  group: [
    "**/settings/TomlParser.ts",
    "**/settings/TomlParser",
    "@kampus/libfabrika/settings/TomlParser",
    "**/config/src/TomlParser.ts",
    "**/config/src/TomlParser",
    "@kalfa/config/TomlParser",
  ],
  message:
    "L15 (T664): only the settings module, its Node loader and start code in next/apps choose the TOML adapter. A machine never reads a settings file: it is handed its values.",
};
