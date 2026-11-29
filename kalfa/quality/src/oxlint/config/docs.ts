/**
 * Rule sets for doc comments: no stability tag, a doc block on each public export, and none asked inside. Each is a rule set and no files: the config that takes it says where in its own folder it applies.
 */
import type { OxlintOverride } from "oxlint";

/**
 * E1 of the Effect-check sweep (no @stability tag until the first release, and each unstable Effect part is named
 * once): no doc block carries `@stability` until libfabrika's first release, and `pnpm format` deletes the line
 * (`oxlint-plugins/no-stability-tag.ts`).
 *
 * @category lint config
 */
export const noStabilityTag: OxlintOverride["rules"] = { "fabrika/no-stability-tag": "error" };

/**
 * E6 (next/ follows Effect's code style and doc comments; Effect code in next/ follows the eight Effect
 * guidelines): every public export of a next/ library has an Effect-shaped doc block, and its file a module block
 * (`oxlint-plugins/jsdocs.ts`). It blocks in every folder at zero, so a new folder blocks from its first file (a
 * lint rule blocks wherever its code is clean, ticket 948). `since` stays `absent` until libfabrika's first
 * release (doc comments carry no @since tag until libfabrika has a released version).
 *
 * @category lint config
 */
export const jsdocs: OxlintOverride["rules"] = { "fabrika/jsdocs": ["error", { since: "absent" }] };

/**
 * Not public, so no doc block is asked: `internal/` (the modules rule asks `@internal` there), tests, test
 * support, shared suites (`*Test.ts`), fixtures and declaration files.
 *
 * @category lint config
 */
export const jsdocsNotPublic: OxlintOverride["rules"] = { "fabrika/jsdocs": "off" };
