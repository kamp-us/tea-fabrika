/**
 * What a package's own lint config starts from (decision 0098): the plugins, the rules every file takes and the
 * ignore patterns, as the root's `.oxlintrc.json` holds them, and `packageConfig`, which adds a package's own
 * blocks. The lint run refuses a package config whose base fields differ from the root's (oxlint-plugins/configs.ts),
 * so this copy and the root's stay the same until the root's config is split across its packages.
 *
 * Paths inside a rule's options (`allow`, `files` of `package-imports`, `src` of `modules`) are read by the rule
 * against the folder oxlint runs in, the top of the repo, so they stay written from the top. A block's globs are
 * read from the folder of the config that holds it, so a package writes them from its own folder, and a glob with
 * no `/` matches at any depth there, so a file at the package's top is written `./name`.
 *
 * Why no `extends`: oxlint carries only `rules`, `plugins` and `overrides` through it, reads a block's globs from
 * the extending config's folder, and drops the ignore patterns, so a package that extends the root loses every
 * folder block (5 planted findings in kalfa/ledger/src gave 0, issue 2544).
 */
import { join } from "node:path";
import type { OxlintConfig, OxlintOverride } from "oxlint";
import { playwrightElectron, playwrightTestElectron, radixUiColors, radixUiColorsAny } from "./bans.ts";

/** The top of the repo, where the root's config and the plugins live. */
const REPO = join(import.meta.dirname, "..", "..", "..", "..", "..");

/**
 * What every package config starts from: the plugins, the rules every file takes, and the ignore patterns.
 *
 * @category lint config
 */
export const base = {
  plugins: ["eslint", "typescript", "unicorn", "oxc", "react", "jsx-a11y", "vitest", "import", "promise"],
  // Custom rules, copied from the pipeline this repo rebuilds, and this repo's own. See
  // oxlint-plugins/README.md. After them, the anti-slop plugin's two plugins, as they ship (we use the anti-slop plugin as it ships, never our own copy of its rules):
  // their code sits unchanged in vendor/anti-slop/, and only the rules the owner took are on, each in
  // its own block at the end.
  // Absolute, so the same entry loads from a config in any folder.
  jsPlugins: [
    join(REPO, "oxlint-plugins", "index.ts"),
    { name: "anti-slop", specifier: join(REPO, "vendor", "anti-slop", "src", "index.ts") },
    { name: "anti-slop-effect", specifier: join(REPO, "vendor", "anti-slop", "src", "effect", "index.ts") },
  ],
  // Each rule is named here, so a new oxlint release adds none on its own.
  categories: { correctness: "off" },
  // `.claude/skills/*` are symlinks into `.agents/skills/`: walked there too, a file of `.agents/` is
  // read a second time outside its override, where an edge comment looks unused and fails.
  // `vendor/**` is code we take as it ships and never edit (we use the anti-slop plugin as it ships, never our own copy of its rules), so none of our rules read it.
  // The patterns that reach every folder; the root's config adds the paths that exist only at the top.
  ignorePatterns: ["**/fixtures/**", "**/experiments/results/**"],
  rules: {
    // These two block in every folder at zero (a lint rule blocks wherever its code is clean), a new folder included. An override near the
    // end sets them "warn" for today's frozen version only, and the dirty-folder lines come last.
    "fabrika/no-effect-promise": "error",
    "fabrika/no-raw-try-catch": "error",

    "fabrika/no-bare-tell": "error",
    // Decision 0097: no em dash and no real home folder path, in every file oxlint lints and, through
    // oxlint-plugins/tracked-text.ts, in every other tracked text file. Each `allow` list leaves out its own
    // rule only, and a whole run fails on an entry that matches no file with a hit, so a list only shrinks.
    // The em dash list: the patches hold upstream text, and the two compare diffs are recorded review vectors
    // with no escape syntax. The home path list: the rule's own test spells the shapes.
    "fabrika/no-em-dash": [
      "error",
      { allow: ["patches/**", "fixtures/review/compare-first.diff", "fixtures/review/compare-final.diff"] },
    ],
    "fabrika/no-home-path": ["error", { allow: ["oxlint-plugins/no-home-path.test.ts"] }],
    "fabrika/no-context-tag": "error",
    "fabrika/no-data-taggederror": "error",
    "fabrika/no-implicit-effect-concurrency": "error",
    "fabrika/no-numeric-duration": "error",
    // In next/'s test files, a law over real IO reads the test depth (the merge line runs only fast checks, and main's full run the slow ones); a law in memory keeps its
    // own count. The rule scopes itself to next/; oxlint-plugins/README.md has its false-alarm count.
    "fabrika/runs-from-depth": "error",
    "fabrika/no-throw-in-effect-gen": "error",
    "fabrika/no-type-assertions": "error",
    // P16: the package keeps its pure entry; a real window is always './window'.
    "fabrika/program-package-layout": "error",
    // P17a counted before enabling: 53 retired-door statements, 1 throwing saved decoder.
    // All inspected: app door code moves; runner's saved Cmd decode needs a typed result.
    "fabrika/door-is-library": "error",
    // A trusted lint rule replaces ours where it catches as much: this entry stands beside `fabrika/no-data-taggederror` and the Effect checker's
    // preferSchemaTaggedError, as extra cover for the value forms in every file oxlint lints. Ours
    // stays, since only it refuses `Data.TaggedError` in a type position. An override replaces a
    // rule's options, so every block that sets this rule writes the entry out again
    // (oxlint-plugins/plants.repo.test.ts, L2).
    "eslint/no-restricted-properties": [
      "error",
      {
        object: "Data",
        property: "TaggedError",
        message:
          "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
      },
    ],
    "fabrika/outside-input-constructor": "error",

    // Where a Claude run's settings come from is said by `ownRules` alone, so its file is left
    // out below (experiment 155). So are tests: they write the options' shape to check it, and
    // none starts a live run.
    "fabrika/no-project-settings": "error",
    // A secret is read as a `Redacted`, never as a plain string from `process.env`.
    // Experiments are left out below: they are outside
    // this rule's first change, and README counts what it would find there.
    "fabrika/no-secret-env": "error",
    // `Redacted.value` only where a secret goes out. Each file left out below says why.
    "fabrika/no-redacted-value": "error",

    // Node runs the .ts files as they are, so a relative import names its file whole.
    "fabrika/use-import-extensions": "error",

    // An ignore comment names its rules and says why. It blocks, and an ignore comment cannot
    // silence it.
    "fabrika/no-bare-disable": "error",

    // A blank line between top-level statements and between class members (owner, 2026-11-09). `pnpm format` adds them.
    "fabrika/padding-line-between-statements": "error",

    // Braces on every if, else, for, while and do, even on one line (owner, 2026-11-09).
    "eslint/curly": ["error", "all"],
    "eslint/eqeqeq": ["error", "always", { null: "ignore" }],
    "eslint/no-fallthrough": ["error", { allowEmptyCase: true }],
    "eslint/no-labels": ["error", { allowLoop: true, allowSwitch: true }],
    "eslint/no-unused-vars": [
      "error",
      {
        args: "all",
        varsIgnorePattern: "^_",
        argsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^_",
        destructuredArrayIgnorePattern: "^_",
        ignoreRestSiblings: true,
      },
    ],
    "eslint/no-use-before-define": [
      "error",
      {
        functions: false,
        classes: false,
        variables: false,
        enums: false,
        typedefs: false,
        ignoreTypeReferences: true,
      },
    ],
    "eslint/prefer-const": ["error", { ignoreReadBeforeAssign: true }],
    "typescript/ban-ts-comment": [
      "error",
      { "ts-ignore": true, "ts-expect-error": false, "ts-nocheck": false, "ts-check": false },
    ],
    "typescript/consistent-type-imports": ["error", { disallowTypeAnnotations: false }],
    "typescript/no-empty-object-type": "error",

    // `x!` throws away the compiler's proof.
    "typescript/no-non-null-assertion": "error",

    // Code never reaches a primitive (design language, call 3): it reads a token. Only the token
    // build imports Radix, so it is turned off for that folder alone below.
    // A test window is launched only through apps/fabrika/test-window.ts, which keeps it out of a
    // person's way (AGENTS.md, "Go easy on the machine"). On main before ticket 733, 3 of 3
    // `_electron` imports were real bypasses. An override replaces a rule's options, so every
    // override of this rule repeats the two `_electron` entries.
    "eslint/no-restricted-imports": [
      "error",
      {
        paths: [radixUiColors, playwrightElectron, playwrightTestElectron],
        patterns: [radixUiColorsAny],
      },
    ],

    "eslint/array-callback-return": ["error", { checkForEach: true }],
    "eslint/constructor-super": "error",
    "eslint/default-case-last": "error",
    "eslint/for-direction": "error",
    "eslint/getter-return": "error",
    "eslint/no-array-constructor": "error",
    "eslint/no-async-promise-executor": "error",
    "eslint/no-case-declarations": "error",
    "eslint/no-class-assign": "error",
    "eslint/no-compare-neg-zero": "error",
    "eslint/no-cond-assign": "error",
    "eslint/no-const-assign": "error",
    "eslint/no-constant-condition": "error",
    "eslint/no-constructor-return": "error",
    "eslint/no-control-regex": "error",
    "eslint/no-debugger": "error",
    "eslint/no-dupe-class-members": "error",
    "eslint/no-dupe-else-if": "error",
    "eslint/no-dupe-keys": "error",
    "eslint/no-duplicate-case": "error",
    "eslint/no-empty-character-class": "error",
    "eslint/no-empty-pattern": "error",
    "eslint/no-eval": "error",
    "eslint/no-ex-assign": "error",
    "eslint/no-extra-boolean-cast": "error",
    "eslint/no-extra-label": "error",
    "eslint/no-func-assign": "error",
    "eslint/no-global-assign": "error",
    "eslint/no-import-assign": "error",
    "eslint/no-inner-declarations": "error",
    "eslint/no-irregular-whitespace": "error",
    "eslint/no-label-var": "error",
    "eslint/no-lone-blocks": "error",
    "eslint/no-loss-of-precision": "error",
    "eslint/no-misleading-character-class": "error",
    "eslint/no-new-native-nonconstructor": "error",
    "eslint/no-nonoctal-decimal-escape": "error",
    "eslint/no-obj-calls": "error",
    "eslint/no-proto": "error",
    "eslint/no-prototype-builtins": "error",
    "eslint/no-regex-spaces": "error",
    "eslint/no-self-assign": "error",
    "eslint/no-self-compare": "error",
    "eslint/no-sequences": ["error", { allowInParentheses: false }],
    "eslint/no-setter-return": "error",
    "eslint/no-shadow-restricted-names": "error",
    "eslint/no-sparse-arrays": "error",
    "eslint/no-template-curly-in-string": "error",
    "eslint/no-this-before-super": "error",
    "eslint/no-unneeded-ternary": "error",
    "eslint/no-unreachable": "error",
    "eslint/no-unsafe-finally": "error",
    "eslint/no-unsafe-negation": "error",
    "eslint/no-unsafe-optional-chaining": "error",
    "eslint/no-unused-labels": "error",
    "eslint/no-unused-private-class-members": "error",
    "eslint/no-useless-backreference": "error",
    "eslint/no-useless-catch": "error",
    "eslint/no-useless-constructor": "error",
    "eslint/no-useless-escape": "error",
    "eslint/no-useless-rename": "error",
    "eslint/no-with": "error",
    "eslint/prefer-arrow-callback": "error",
    "eslint/prefer-exponentiation-operator": "error",
    "eslint/prefer-numeric-literals": "error",
    "eslint/prefer-object-has-own": "error",
    "eslint/prefer-regex-literals": "error",
    "eslint/prefer-rest-params": "error",
    "eslint/prefer-template": "error",
    "eslint/radix": "error",
    "eslint/require-yield": "error",
    "eslint/use-isnan": "error",
    "eslint/valid-typeof": "error",
    "jsx-a11y/alt-text": "error",
    "jsx-a11y/anchor-ambiguous-text": "error",
    "jsx-a11y/anchor-has-content": "error",
    "jsx-a11y/anchor-is-valid": "error",
    "jsx-a11y/aria-activedescendant-has-tabindex": "error",
    "jsx-a11y/aria-props": "error",
    "jsx-a11y/aria-proptypes": "error",
    "jsx-a11y/aria-role": "error",
    "jsx-a11y/aria-unsupported-elements": "error",
    "jsx-a11y/autocomplete-valid": "error",
    "jsx-a11y/click-events-have-key-events": "error",
    "jsx-a11y/heading-has-content": "error",
    "jsx-a11y/html-has-lang": "error",
    "jsx-a11y/iframe-has-title": "error",
    "jsx-a11y/img-redundant-alt": "error",
    "jsx-a11y/interactive-supports-focus": "error",
    "jsx-a11y/label-has-associated-control": "error",
    "jsx-a11y/lang": "error",
    "jsx-a11y/media-has-caption": "error",
    "jsx-a11y/mouse-events-have-key-events": "error",
    "jsx-a11y/no-access-key": "error",
    "jsx-a11y/no-aria-hidden-on-focusable": "error",
    "jsx-a11y/no-autofocus": "error",
    "jsx-a11y/no-distracting-elements": "error",
    "jsx-a11y/no-interactive-element-to-noninteractive-role": "error",
    "jsx-a11y/no-noninteractive-element-to-interactive-role": "error",
    "jsx-a11y/no-noninteractive-tabindex": "error",
    "jsx-a11y/no-redundant-roles": "error",
    "jsx-a11y/no-static-element-interactions": "error",
    "jsx-a11y/role-has-required-aria-props": "error",
    "jsx-a11y/role-supports-aria-props": "error",
    "jsx-a11y/scope": "error",
    "jsx-a11y/tabindex-no-positive": "error",
    "oxc/approx-constant": "error",
    "oxc/bad-min-max-func": "error",
    "oxc/misrefactored-assign-op": "error",
    "oxc/no-const-enum": "error",
    "react/button-has-type": "error",
    // An effect that reads a value but should not run when it changes reads it in a `useEffectEvent`.
    "react/exhaustive-deps": "error",
    "react/jsx-key": "error",
    "react/jsx-no-comment-textnodes": "error",
    "react/jsx-no-duplicate-props": "error",
    "react/jsx-no-script-url": "error",
    "react/jsx-no-target-blank": "error",
    "react/jsx-no-useless-fragment": "error",
    "react/no-danger": "error",
    "react/no-danger-with-children": "error",
    "react/no-namespace": "error",
    "react/no-render-return-value": "error",
    "react/no-string-refs": "error",
    "react/void-dom-elements-no-children": "error",
    "typescript/adjacent-overload-signatures": "error",
    "typescript/no-duplicate-enum-values": "error",
    "typescript/no-empty-interface": "error",
    "typescript/no-extra-non-null-assertion": "error",
    "typescript/no-misused-new": "error",
    "typescript/no-non-null-asserted-optional-chain": "error",
    "typescript/no-this-alias": "error",
    "typescript/no-unnecessary-type-constraint": "error",
    "typescript/no-unsafe-declaration-merging": "error",
    "typescript/no-useless-empty-export": "error",
    "typescript/prefer-function-type": "error",
    "typescript/prefer-literal-enum-member": "error",
    "typescript/prefer-namespace-keyword": "error",
    "unicorn/no-document-cookie": "error",
    "unicorn/no-instanceof-array": "error",
    "unicorn/no-static-only-class": "error",
    "unicorn/no-thenable": "error",
    "unicorn/no-useless-switch-case": "error",
    "unicorn/prefer-array-flat-map": "error",
    "unicorn/prefer-array-index-of": "error",
    "unicorn/prefer-date-now": "error",
    "unicorn/prefer-node-protocol": "error",
    "unicorn/prefer-number-properties": "error",
    "vitest/no-duplicate-hooks": "error",
    "vitest/no-focused-tests": "error",
    "vitest/no-identical-title": "error",
    "typescript/no-wrapper-object-types": "error",
    "typescript/no-unsafe-function-type": "error",

    // Each fired 0 times on the tree when it went on (lint audit, 2026-11-09). oxlint-plugins/plants.repo.test.ts
    // plants a line for each, so a rule that stops working is seen.
    "eslint/no-constant-binary-expression": "error",
    "eslint/no-unassigned-vars": "error",
    "eslint/no-invalid-regexp": "error",
    "eslint/no-unreachable-loop": "error",
    "eslint/no-throw-literal": "error",
    "eslint/preserve-caught-error": "error",
    "eslint/no-implied-eval": "error",
    "eslint/no-new": "error",
    "eslint/no-extend-native": "error",
    "eslint/no-extra-bind": "error",
    "eslint/no-useless-call": "error",
    "eslint/no-caller": "error",
    "eslint/no-iterator": "error",
    "eslint/no-delete-var": "error",
    "eslint/no-empty-static-block": "error",
    "eslint/block-scoped-var": "error",
    "eslint/no-unexpected-multiline": "error",
    "eslint/no-new-wrappers": "error",
    "eslint/no-object-constructor": "error",
    "eslint/prefer-promise-reject-errors": "error",
    "eslint/symbol-description": "error",
    "eslint/no-var": "error",
    "eslint/no-return-assign": "error",
    "eslint/no-useless-computed-key": "error",
    "eslint/guard-for-in": "error",
    "eslint/default-param-last": "error",
    "eslint/yoda": "error",
    "oxc/missing-throw": "error",
    "oxc/const-comparisons": "error",
    "oxc/double-comparisons": "error",
    "oxc/erasing-op": "error",
    "oxc/bad-comparison-sequence": "error",
    "oxc/bad-char-at-comparison": "error",
    "oxc/bad-replace-all-arg": "error",
    "oxc/bad-match-all-arg": "error",
    "oxc/bad-object-literal-comparison": "error",
    "oxc/bad-array-method-on-arguments": "error",
    "oxc/number-arg-out-of-range": "error",
    "oxc/uninvoked-array-callback": "error",
    "oxc/only-used-in-recursion": "error",
    "oxc/bad-bitwise-operator": "error",
    "unicorn/no-unnecessary-await": "error",
    "unicorn/no-await-in-promise-methods": "error",
    "unicorn/no-single-promise-in-promise-methods": "error",
    "unicorn/no-invalid-fetch-options": "error",
    "unicorn/no-invalid-remove-event-listener": "error",
    "unicorn/no-useless-length-check": "error",
    "unicorn/prefer-set-size": "error",
    "unicorn/no-accessor-recursion": "error",
    "unicorn/no-empty-file": "error",
    "unicorn/no-instanceof-builtins": "error",
    "unicorn/no-negation-in-equality-check": "error",
    "unicorn/no-typeof-undefined": "error",
    "unicorn/prefer-optional-catch-binding": "error",
    "unicorn/prefer-string-slice": "error",
    "unicorn/prefer-includes": "error",
    "unicorn/prefer-regexp-test": "error",
    "unicorn/prefer-array-some": "error",
    "unicorn/prefer-array-flat": "error",
    "unicorn/prefer-math-min-max": "error",
    "unicorn/error-message": "error",
    "typescript/prefer-as-const": "error",
    "typescript/no-confusing-non-null-assertion": "error",
    "typescript/no-non-null-asserted-nullish-coalescing": "error",
    "typescript/no-require-imports": "error",
    "typescript/no-var-requires": "error",
    "typescript/no-namespace": "error",
    "typescript/triple-slash-reference": "error",
    "typescript/no-unnecessary-parameter-property-assignment": "error",
    "typescript/consistent-generic-constructors": "error",
    "typescript/consistent-type-assertions": "error",
    "typescript/unified-signatures": "error",
    "typescript/prefer-ts-expect-error": "error",
    "vitest/valid-describe-callback": "error",
    "vitest/valid-expect-in-promise": "error",
    "vitest/require-awaited-expect-poll": "error",
    "vitest/hoisted-apis-on-top": "error",
    "vitest/no-conditional-tests": "error",
    "vitest/no-disabled-tests": "error",
    "vitest/no-test-return-statement": "error",
    "vitest/no-mocks-import": "error",
    "import/no-self-import": "error",
    "import/no-absolute-path": "error",
    "import/first": "error",
    "import/no-mutable-exports": "error",
    "import/no-empty-named-blocks": "error",
    "import/no-named-default": "error",
    "import/no-amd": "error",
    "import/no-commonjs": "error",
    "import/no-webpack-loader-syntax": "error",
    "promise/no-multiple-resolved": "error",
    "promise/no-new-statics": "error",
    "promise/valid-params": "error",
    "promise/no-return-in-finally": "error",
    "promise/no-callback-in-promise": "error",
    "promise/no-promise-in-callback": "error",
    "react/error-boundaries": "error",
    "react/forward-ref-uses-ref": "error",
    "react/globals": "error",
    "react/hooks": "error",
    "react/iframe-missing-sandbox": "error",
    "react/incompatible-library": "error",
    "react/jsx-no-constructed-context-values": "error",
    "react/jsx-no-undef": "error",
    "react/jsx-props-no-spread-multi": "error",
    "react/no-deriving-state-in-effects": "error",
    "react/no-did-mount-set-state": "error",
    "react/no-did-update-set-state": "error",
    "react/no-direct-mutation-state": "error",
    "react/no-find-dom-node": "error",
    "react/no-is-mounted": "error",
    "react/no-this-in-sfc": "error",
    "react/no-unknown-property": "error",
    "react/no-unsafe": "error",
    "react/no-unstable-nested-components": "error",
    "react/no-will-update-set-state": "error",
    "react/set-state-in-render": "error",
    "react/static-components": "error",
    "react/use-memo": "error",
    "react/void-use-memo": "error",
    "react/memo-dependencies": "error",
    "react/capitalized-calls": "error",
    "react/style-prop-object": "error",
    "react/require-render-return": "error",
  },
} satisfies OxlintConfig;

/**
 * A package's config: the base and the package's own blocks, in order, with globs written from the package's folder.
 *
 * @category lint config
 */
export const packageConfig = (overrides: ReadonlyArray<OxlintOverride>): OxlintConfig => ({
  ...base,
  overrides: [...overrides],
});
