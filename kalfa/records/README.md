# @kalfa/records

The repo's records: the `Records` service, which lists each record kind and its records and finds the records a wording
is in, the `kalfa records` command that prints those lists and searches, and two checks, one on the map of instruction
files and one on the runbooks. It is a plugin of
[`@kalfa/cli`](https://www.npmjs.com/package/@kalfa/cli), and it reads the repo it is run in.

## Install

```sh
pnpm add --save-dev @kalfa/cli @kalfa/records effect
```

`@kalfa/cli` and `effect` are peers: `@kalfa/cli` from `^0.1.0` and `effect` from `^4.2.0`. `kalfa` finds this package
because the nearest `package.json` lists it, so `pnpm exec kalfa records` works with no more setup.

## Entry points

- `@kalfa/records/Records`: the `Records` service and `Records.layer`.
- `@kalfa/records/RecordKind`: the record kind and its summary.
- `@kalfa/records/Search`: what a wording is, and how hits are counted and ranked.
- `@kalfa/records/History`: the `History` service, which asks git for a repo's remotes and deleted records.
- `@kalfa/records/Settings`: the `[records]` and `[search]` settings and their group.
- `@kalfa/records/Finding`: the one union of the checks' findings.
- `@kalfa/records/cli`: the `records` subcommand, for `kalfa`.

## Learn more

- [Tutorials](./docs/tutorials/index.md): list your first records.
- [How-to guides](./docs/how-to/index.md): add a kind, give a package its own, search what is settled, read records in
  code, run the checks in CI.
- [Reference](./docs/reference/index.md): the service, the setting, the command and its codes.
- [Explanation](./docs/explanation/index.md): what a record is, and why kinds are data.
