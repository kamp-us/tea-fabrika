---
status: amended by ADR-3549 and tickets 4129 and 4124
---

# One top folder per domain and kalfa as a thin host

The root's pnpm workspace once held every package. A Turbo graph of 77 tasks reran in full for an edit in one package.
CI used hand-written filters to omit the 15 packages that people ran daily. We gave each domain one top folder and
moved the daily-use version to a separate workspace. Its [pinned sources](https://github.com/kamp-us/tea-fabrika/tree/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen) remain available after
[its retirement](https://github.com/kamp-us/tea-fabrika/issues/4129#issuecomment-7937479171).
The later [fabrika/ tree](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika)
(earlier `next/`) retired when [Fabrika became a Kalfa pack](https://github.com/kamp-us/tea-fabrika/issues/3686#issuecomment-7835362634).
The root workspace holds these folders:

```text
kalfa/          @kalfa/* libraries, and the kalfa command's host
fabrikalfa/     a folder of packages, including app/ for this repo's work
.kalfa/packs/   the project's reviewed programs
.agents/  .github/  scripts/  patches/      tooling
```

- `@kalfa/cli` is a thin host that rarely changes, as eslint, oxlint and turbo are. Every feature is a plugin package. The
  host takes commands from the nearest `package.json`, takes config from the nearest `.kalfa/kalfa.toml` merged with
  every parent up to the repo root (the nearer file wins), starts a command at the repo root, and defers to the nearest
  installed copy when a global one runs. `Subcommand` is the steady contract: a breaking change to it is a major version.
- Records is a package that adds the `records` command to kalfa. It is not one of kalfa's six core pieces
  (3460). It sat in `fabrikalfa/` for a time and is back in `kalfa/records/` since decision 3549: any repo can use it.
- The root `package.json` holds only external tools, so the root stays out of turbo's hash. It names no kalfa package,
  not even a published one (spec [3649](https://github.com/kamp-us/tea-fabrika/issues/3649)): `pnpm kalfa` runs the
  copy `fabrikalfa/app` names as `workspace:*`, so the branch's own records code answers.

## Considered Options

- Keep the former app in the root workspace behind Turbo filters, as 0002 did. Rejected because the root graph and
  lockfile still carried it, and each filter was one more thing to maintain.

## Consequences

- This replaces 0002, which is deleted. Git keeps it.
