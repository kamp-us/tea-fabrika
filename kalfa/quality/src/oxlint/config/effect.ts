/**
 * Rule sets for Effect code: how a package's product files use Effect, its errors and its clock. Each is a rule set and no files: the config that takes it says where in its own folder it applies.
 */
import type { OxlintOverride } from "oxlint";
import {
  anyOxlintPluginsPlantTs,
  anySettingsTomlParserTs,
  decimalturnTomlPatch,
  decimalturnTomlPatchAny,
  playwrightElectron,
  playwrightTestElectron,
  radixUiColors,
  radixUiColorsAny,
  reactUseState,
  tomlEslintParser,
  tomlEslintParserAny,
} from "./bans.ts";

/**
 * No reduce callback or loop spreads its running result back into itself. An error, with no warn line and no
 * inline ignore: a hit is rewritten, or it goes to the owner. Today's app keeps its hits and is not in `files`.
 *
 * @category lint config
 */
export const noAccumulatingSpread: OxlintOverride["rules"] = { "oxc/no-accumulating-spread": "error" };

/**
 * The config engine moved to kalfa/config (our tooling is a few @kalfa packages grouped by domain) keeps the
 * next/** rule block below, as its own override, so the next/** block stays exactly next/** (edge-config.repo.test.ts
 * reads it by that). The glob names no package, so a new package cannot be left out of the kalfa rules:
 * oxlint-plugins/config-blocks.repo.test.ts (K1) holds that every kalfa package's product files are reached.
 *
 * @category lint config
 */
export const kalfaExamRules: OxlintOverride["rules"] = {
  "fabrika/no-promises": "error",
  "fabrika/no-ledger-sql": "error",
  "fabrika/no-node-imports": "error",
  "fabrika/no-effect-run-outside-edge": "error",
  "fabrika/edge-comment": "error",
  "fabrika/effect-functions": "error",
  "fabrika/written-service-type": "error",
  "fabrika/no-cause-squash": "error",
  "fabrika/no-of": "error",
  // A question word is never a name. oxlint's own rule holds every name written as an
  // identifier; ours holds a quoted, computed or template key, which it does not decode.
  "eslint/id-denylist": ["error", "where", "why", "what", "who", "how"],
  "fabrika/no-question-word-key": "error",
  "fabrika/no-hand-tag": "error",
  "fabrika/one-store-hook": "error",
  "fabrika/one-machine-per-file": "error",
  "fabrika/no-stage-word": "error",
  "eslint/no-restricted-imports": [
    "error",
    {
      paths: [
        radixUiColors,
        decimalturnTomlPatch,
        tomlEslintParser,
        reactUseState,
        playwrightElectron,
        playwrightTestElectron,
      ],
      patterns: [
        anyOxlintPluginsPlantTs,
        radixUiColorsAny,
        decimalturnTomlPatchAny,
        tomlEslintParserAny,
        anySettingsTomlParserTs,
      ],
    },
  ],
};

/**
 * Product code reads the time through Effect's `Clock` or `DateTime`, so a test sets it with `TestClock`. A `.tsx`
 * file has `no-clock-in-view`, which refuses more. Tests are left out below.
 *
 * @category lint config
 */
export const noWallClock: OxlintOverride["rules"] = { "fabrika/no-wall-clock": "error" };

/**
 * An error's hidden cause stays hidden when the error is written as JSON (ticket 1310). `Schema.Redacted` hides
 * its value from every rendering but writes it in full through `Schema.toCodecJson`, so a kalfa error that crosses
 * a socket would carry a cause that quotes a secret. The rule refuses it in a kalfa error class's fields, and any
 * `cause` that is not `Schema.Defect()` or `Hidden.Cause` from `@kalfa/diagnostics/Hidden`, in every kalfa file. A
 * test makes errors with any cause to probe them, so tests and test support are left out; a shared suite such as
 * `StoreTest.ts` is held.
 *
 * @category lint config
 */
export const hiddenCause: OxlintOverride["rules"] = { "fabrika/hidden-cause": "error" };

/**
 * An error that holds an inner failure sets it as its `cause` (ticket 2018). Effect's printer follows
 * `error.cause` and nothing else, so a wrapper that holds its inner failure in `reason` and has no `cause` prints
 * as its tag alone, and so does the exception a failed span records. The rule refuses a kalfa error class that
 * holds a failure in a field and has no `cause`, as hidden-cause's override above reads the same files. A test
 * makes errors of any shape to probe them, so tests and test support are left out; a shared suite such as
 * `StoreTest.ts` is held. `allow` names one class in one file (reflect-disables's `allow` is keyed by path too):
 * `GitHubError` holds an inner failure and sets no cause, on purpose. Its reason holds GitHub's text and the
 * caller's input, and a failed span renders only message and cause, so a cause would put them in a trace (law C9
 * of kalfa/github/src/GitHub.test.ts; kalfa/github/README.md). An allowance is one class by name in one file, so
 * another class there still fires.
 *
 * @category lint config
 */
export const innerCause: OxlintOverride["rules"] = {
  "fabrika/inner-cause": ["error", { allow: { "kalfa/github/src/GitHub.ts": ["GitHubError"] } }],
};
