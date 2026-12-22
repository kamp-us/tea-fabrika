// The design package's CSS rules (kalfa/design), design foundations PR 3. Every CSS rule blocks from day one.
// `lint:stylelint` leaves out frozen/, which has its own CSS (3519), and the old copy of the tokens in fabrika/ (4126).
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
    (name) => join(import.meta.dirname, "kalfa/design/src/stylelint", `${name}.ts`),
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
