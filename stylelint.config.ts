// The design package's CSS rules (fabrika/packages/fabrika-design), design foundations PR 3. Every CSS rule blocks from day one.
// Today's version (frozen/) has its own CSS and is not read here (3519).
import { join } from "node:path";

import { Array as Arr } from "effect";
import type { Config } from "stylelint";

export default {
  plugins: Arr.map(
    [
      "token-exists",
      "no-raw-color",
      "no-primitive-var",
      "part-token-owner",
      "motion-under-guard",
      "font-size-from-scale",
    ],
    (name) =>
      join(import.meta.dirname, "fabrika/packages/fabrika-design/src/stylelint", `${name}.ts`),
  ),
  defaultSeverity: "error",
  reportDescriptionlessDisables: true,
  reportNeedlessDisables: true,
  reportInvalidScopeDisables: true,
  reportUnscopedDisables: true,
  rules: {
    "fabrika/token-exists": [
      true,
      {
        severity: "error",
        known: [],
      },
    ],
    "fabrika/no-raw-color": [
      true,
      {
        severity: "error",
        known: [],
      },
    ],
    "fabrika/no-primitive-var": [true, { severity: "error", known: [] }],
    "fabrika/part-token-owner": [true, { severity: "error", known: [] }],
    "fabrika/motion-under-guard": [true, { severity: "error", known: [] }],
    "fabrika/font-size-from-scale": [
      true,
      {
        severity: "error",
        known: [],
      },
    ],
  },
} satisfies Config;
