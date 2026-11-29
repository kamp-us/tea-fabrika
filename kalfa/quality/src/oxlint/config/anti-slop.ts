/**
 * The anti-slop plugin's ten rules the owner took, each its own set (we use the anti-slop plugin as it ships, never our own copy of its rules). Each is a rule set and no files: the config that takes it says where in its own folder it applies.
 */
import type { OxlintOverride } from "oxlint";

/**
 * A ternary deeper than two is hard to read, so it becomes a lookup, a named function or a machine: no ternary
 * nests more than 2 deep.
 *
 * @category lint config
 */
export const maxTernaryDepth: OxlintOverride["rules"] = { "anti-slop/max-ternary-depth": ["error", { maxDepth: 2 }] };

/**
 * Every type cast carries a `SAFETY:` comment that says the fact the compiler cannot see.
 *
 * @category lint config
 */
export const safetyComment: OxlintOverride["rules"] = {
  "anti-slop/require-safety-comment-for-type-assertion": ["error", { markers: ["SAFETY"] }],
};

/**
 * We use the anti-slop plugin as it ships, never our own copy of its rules: no `unknown` parameter but a `cause`
 * or a type guard's subject.
 *
 * @category lint config
 */
export const noUnknownParameters: OxlintOverride["rules"] = { "anti-slop/no-unknown-parameters": "error" };

/**
 * We use the anti-slop plugin as it ships, never our own copy of its rules: no function returns `unknown`.
 *
 * @category lint config
 */
export const noUnknownReturns: OxlintOverride["rules"] = { "anti-slop/no-unknown-returns": "error" };

/**
 * We use the anti-slop plugin as it ships, never our own copy of its rules: no runtime `typeof` check but a probe
 * for a binding that may not exist.
 *
 * @category lint config
 */
export const noRuntimeTypeof: OxlintOverride["rules"] = { "anti-slop/no-runtime-typeof": "error" };

/**
 * Nothing shows an agent a banned shape, so shape rules cover tests and tooling too: no tagged value written by
 * hand.
 *
 * @category lint config
 */
export const noManualTaggedConstruction: OxlintOverride["rules"] = {
  "anti-slop-effect/no-manual-tagged-construction": "error",
};

/**
 * Nothing shows an agent a banned shape, so shape rules cover tests and tooling too: no tagged type written by
 * hand.
 *
 * @category lint config
 */
export const noManualTaggedType: OxlintOverride["rules"] = { "anti-slop-effect/no-manual-tagged-type": "error" };

/**
 * A tagged value is matched by its union's matcher or Effect's Match, never by comparing `_tag`.
 *
 * @category lint config
 */
export const noManualTagComparison: OxlintOverride["rules"] = { "anti-slop-effect/no-manual-tag-comparison": "error" };

/**
 * A tagged value is matched, never compared by its _tag by hand: a ternary chain over one value's literals is a
 * Match.
 *
 * @category lint config
 */
export const preferEffectMatch: OxlintOverride["rules"] = { "anti-slop-effect/prefer-effect-match": "error" };

/**
 * We use the anti-slop plugin as it ships, never our own copy of its rules; a blank line sets statements apart,
 * and every body has braces: a blank line before a `return` and every control statement, around a multi-line
 * binding, and between top-level statements, as the rule ships.
 *
 * @category lint config
 */
export const readableSpacing: OxlintOverride["rules"] = { "anti-slop/require-readable-spacing": "error" };
