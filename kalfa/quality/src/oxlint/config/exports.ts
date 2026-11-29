/**
 * Rule sets for how a file exports: by name, and the tool configs a tool loads by default. Each is a rule set and no files: the config that takes it says where in its own folder it applies.
 */
import type { OxlintOverride } from "oxlint";

/**
 * Our own source exports by name, never by default. A default the platform loads, a Cloudflare Worker's, is an
 * inline edge on its one line, never an override here.
 *
 * @category lint config
 */
export const namedExports: OxlintOverride["rules"] = { "import/no-default-export": "error" };

/**
 * Tooling and config a tool loads by its default stay out of the named-exports rule. Only these: a platform edge
 * in our source is never listed here. `fixtures/` is in `ignorePatterns`, and `oxlint-plugins/` and the top
 * level's configs sit outside the globs above.
 *
 * @category lint config
 */
export const defaultExportTools: OxlintOverride["rules"] = { "import/no-default-export": "off" };
