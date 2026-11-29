/**
 * Rule sets for React files: hooks, children and React's own rules. Each is a rule set and no files: the config that takes it says where in its own folder it applies.
 */
import type { OxlintOverride } from "oxlint";

/**
 * In `packages/`, a `.ts` file's `use` or `useKey` is Effect's or vitest's, not a hook: 19 of 19 fires there were
 * false alarms. So hooks are checked in every window file, and in `.ts` only where windows live.
 *
 * @category lint config
 */
export const rulesOfHooks: OxlintOverride["rules"] = { "react/rules-of-hooks": "error" };

/**
 * There is no JSX in a .ts file: its one `children` prop is what `createElement`'s types ask.
 *
 * @category lint config
 */
export const noChildrenProp: OxlintOverride["rules"] = { "react/no-children-prop": "error" };

/**
 * React's own rules, blocking as the owner set them. The skip check, `pnpm lint:compiler`, holds the rest of the
 * Compiler's rules.
 *
 * @category lint config
 */
export const reactRules: OxlintOverride["rules"] = {
  "react/refs": "error",
  "react/immutability": "error",
  "react/display-name": "error",
  // React's purity rule refuses a clock read in render; ours refuses it in a handler too
  // (owner, 2026-11-05).
  "react/purity": "error",
  "fabrika/no-clock-in-view": "error",
};
