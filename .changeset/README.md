# Release notes

Changesets reads this folder to version and publish the published packages (each package under `kalfa/` or `fabrikalfa/` without
`private: true`). Each other `.md` file here is a **release note**: it names one or
more packages, the bump each gets (`patch`, `minor`, `major`) and the text its changelog entry gets.

## When a pull request needs a note

When it changes a published package's shipped files: `src/` (tests and test support aside), `docs/`, the `README.md`
or `tsdown.config.ts`. CI's `release` job (`.github/workflows/check.yaml`) runs `changeset status --since=<base>` and
fails without one. Add it with `pnpm exec changeset`, or write the file by hand like the others. Note that
`pnpm change` is pnpm's own command, not this one.

A note for a private package is kept here untouched until that package drops `private`; a note may not name a private
and a published package together.

## Cutting a version

1. `pnpm exec changeset version`: each published package with notes goes to its next version, its `CHANGELOG.md` is
   written and the notes it used are deleted. A package's printed version is read from its `package.json` (the CLI's
   `--version` does this), never typed in a second place, so this step is the only one that sets it.
2. `pnpm format`, then open the version pull request through the pipeline.
3. On its merge, `.github/workflows/publish.yaml` runs `changeset publish`: it publishes each version npm does not have
   yet, under npm trusted publishing, and skips the rest. Rerun it with a `workflow_dispatch`.

## A package's first release

npm offers a trusted-publisher registration only on a package that exists, so the first version goes by hand. Expect
`publish` to go red on that version's merge.

1. Once for this repository, before any package registers: in Settings, Environments, `npm` (make it if no run has yet), limit deployment
   branches to `main`. This rule is what stops a branch that edits `publish.yaml` from publishing, since npm checks
   the workflow file and the environment, not the branch.
2. From a checkout at that merge (`git switch --detach <sha>`, `pnpm install --frozen-lockfile`): `pnpm --filter
   <name> publish --access public --no-git-checks`. Run it in a real terminal: npm's passkey or one-time-password
   step needs one, and an agent's shell has none.
3. Register the trusted publisher from the same terminal, logged in as the scope's owner: `npm trust github <name>
   --repo kamp-us/tea-fabrika --file publish.yaml --env npm --allow-publish --yes`. `npm trust list <name>` shows
   it.
4. Dispatch `publish` once: it publishes any version that is still missing and goes green.

## Why each line of `config.json`

- `access: public`: a scoped package is private on npm unless told otherwise.
- `baseBranch: main`: what `changeset status` diffs against when no `--since` is given.
- `changedFilePatterns`: the files a package ships, relative to it. `package.json` and `CHANGELOG.md` are left out, so
  the version pull request (which changes only those and deletes notes) needs no note of its own.
- `commit: false`: the pipeline commits, never Changesets.
- `format: false`: this repo formats no Markdown; the version pull request runs `pnpm format`.
- `privatePackages: { version: false, tag: false }`: a private package is never versioned or tagged. It is Changesets
  3's default, written out so nobody has to know that.
- `updateInternalDependencies: patch`: a published package that depends on another gets its range raised on any bump.
- `fixed`, `linked` and `ignore` are empty: each package keeps its own version, and none is held back today.
