# Pin a repo's copy

Make every person and agent in a repo run the same `kalfa`, whatever copy is installed globally.

1. Install `@kalfa/cli` in the repo, at the version you want, in the `package.json` nearest to where `kalfa` runs:

```sh
pnpm add --save-dev --save-exact @kalfa/cli
```

2. Run `kalfa` as usual. A global `kalfa` hands the run to the nearest installed `@kalfa/cli`, so the repo runs the
   version it pins.

A package inside the repo may pin its own copy too. The nearest `package.json` to the run folder decides, so each folder
runs the copy its own package names.

## Run the copy you started

Pass `--skip-infer` as the first argument, or set `KALFA_SKIP_INFER`, and the copy you started runs and never hands off:

```sh
node node_modules/@kalfa/cli/dist/bin.js --skip-infer --version
```

Use this when you test a copy you just built, or when a hand-off fails and you want the error from the copy itself.
