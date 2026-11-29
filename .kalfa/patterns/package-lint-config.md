---
where: "a package's own oxlint.config.ts, kalfa/quality/src/oxlint/config/, oxlint-plugins/config.ts"
when: "Moving a package's lint blocks out of the root .oxlintrc.json, or adding a lint block that only one package needs"
---

# A package keeps its own lint config

```mermaid
flowchart LR
  root[".oxlintrc.json: files no package owns"]
  shared["@kalfa/quality/oxlint/config/*: base, bans, one module per concern"]
  pkg["kalfa/ledger/oxlint.config.ts: its blocks, in order"]
  flat["config.ts flatConfig: one config, globs from the top"]
  lint["lint.ts: oxlint --config flat --disable-nested-config"]
  shared --> pkg
  root --> flat
  pkg --> flat
  flat --> lint
```

```ts
// kalfa/ledger/oxlint.config.ts:29 and :189
import { packageConfig } from "@kalfa/quality/oxlint/config/base";

export default packageConfig([
  { files: ["**"], rules: noAccumulatingSpread },
  { files: ["**/*.test.ts", "**/*.test-support.ts"], rules: noDeclareInTests },
  // ... the package's own blocks inline, at the place the root held them
]);
```

Oxlint lints each file under the config nearest to it, and reads a block's globs from that config's folder. A
package's `oxlint.config.ts` is therefore the whole truth for its files: the root's blocks never reach them.
`packageConfig` (`kalfa/quality/src/oxlint/config/base.ts:455`) spreads `base` (`base.ts:28`, the plugins, the
root's rules and the ignore patterns) and adds the package's blocks. The shared rule sets are named exports of
small modules by concern (`effect.ts`, `testing.ts`, `docs.ts`, `anti-slop.ts` and the rest beside `base.ts`); a
set is rules and no files, and the package writes where in its own folder each applies.

## How a package moves its rules out

1. List every root block whose globs reach a path in the package, in the root's order. Order matters: a later
   block's setting of a rule replaces an earlier one's whole, a `no-restricted-imports` list too.
2. Rewrite each glob from the package's folder: `kalfa/**` and `kalfa/*/src/**` become `**` and `src/**`. A glob
   with no `/` matches at any depth, so a file at the package's top is `./name`.
3. A block whose globs reach only this package is its own: write it inline and delete it from `.oxlintrc.json`.
   Any other block takes a named set; add the set to its concern's module when it is not there yet.
4. Give the package `@kalfa/quality` as a devDependency, and add `./oxlint.config.ts` to the
   `defaultExportTools` entry's files (oxlint loads the config by its default export).
5. Prove it: the package's laws in `oxlint-plugins/package-configs.test.ts` (P1 at `:170`, a planted finding per
   family; P3 at `:358`, the flat config equals the nested ones) run on every package that keeps a config.

## Where it applies

Packages that keep an `oxlint.config.ts` with a `package.json` beside it (`packageFolders`,
`oxlint-plugins/config.ts:162`). Today's frozen folders stay on the root config. Rule options that name paths
(`allow`, `files` of `package-imports`) stay written from the top: the rule reads them against the folder
oxlint runs in.

## Why it is not obvious

The obvious version, a package config that `extends` the root, lints with every folder block gone: oxlint reads
the extended blocks' globs from the package's folder and drops the root's ignore patterns (issue 2544: 5 planted
findings in `kalfa/ledger/src` gave 0). A package config that leaves the base out, or an empty one, turns rules
off with no error, so `pnpm lint` refuses a package config whose base fields differ from the root's
(`checkConfigs`, `oxlint-plugins/configs.ts:55`) and lints with one flat config (`flatConfig`,
`oxlint-plugins/config.ts:224`; `lint.ts:86`), so a stray config in a folder cannot take it out. The why is
[decision 0098](../decisions/0098-each-package-owns-its-own-parts.md).
