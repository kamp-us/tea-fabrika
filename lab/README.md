# Lab: the smallest Effect-based programming model for Kalfa

Disposable research prototypes. **Not product code**: nothing here is imported by a package, checked by CI or meant to
merge. It lives on a research branch so the evidence can be run again.

- [`SPEC.md`](./SPEC.md): the benchmark every contender answers.
- `upstream/`: what Effect 4.2.2 provides, each fact with a probe that runs.
- `contenders/<name>/`: one competing model each, with its programs, libraries, tests and report.
- `redteam/<name>/`: counterexamples written against a contender by someone who did not build it.
- `findings/`: what was learned across them.

## Run

```sh
cd lab
npm install                          # effect 4.2.2, its sqlite and node platforms, vitest 5, TypeScript 7
npx vitest run <folder>              # one folder's tests
npx tsc --noEmit -p <folder>         # one folder's types (each folder has a tsconfig that extends ../../tsconfig.json)
node <file>.ts                       # Node runs TypeScript directly, no enums or namespaces
```

Upstream source with tests and docs: `git clone --depth 1 https://github.com/Effect-TS/effect.git /tmp/effect-upstream`, at commit
`dae59779ac627a6c5ba76f1f6e9a5977d52aa2ac` (24 December 2026, version 4.2.2). The same source without tests is in
`node_modules/effect/src`.
