---
status: amended by ADR-3549
---

# One top folder per domain, frozen in its own workspace, and kalfa as a thin host

The root's one pnpm workspace held every package, today's version included. A turbo graph of 77 tasks reran in full for
an edit in one package, and CI kept today's 15 packages out only by hand-written filters. We decided that each domain
gets one top folder and that today's version leaves the root's workspace:

```text
kalfa/          @kalfa/* libraries, and the kalfa command's host
fabrika/        the new version (named next/ until its own move): apps/ packages/ programs/
fabrikalfa/     a folder of packages: app/ is today's fabrikalfa, and the fabrikalfa pack (3549)
frozen/         today's version: apps/ packages/ programs/ adapters/ bin/ fixtures/; its own pnpm workspace and lockfile,
                still installed and run every day, with no new features
.agents/  .github/  scripts/  patches/      tooling
```

- `frozen/` is installed with `pnpm --dir frozen install` and started with `pnpm --dir frozen fabrika`. The root's graph,
  lockfile, catalog and checks never see it. Nothing new is built there.
- The new version keeps its own copy of `@kampus/fabrika-design`, the one tie from new code to frozen code, until
  `@kalfa/design` replaces it (3431).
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

- Freeze today's version on a branch or in its own repository, as Vue 2 lives apart from Vue 3: rejected. The daily app
  must run from this checkout.
- Keep it in the one workspace behind turbo filters, as 0002 did: rejected. Root tasks and the lockfile still carried it,
  and every filter was one more thing to forget.
- Delete today's version now: rejected. `next/` does not replace it yet.

## Consequences

- Two lockfiles and two catalogs. Frozen's pins drift from the root's, by design (0051 holds inside each workspace).
- The root's custom checks (lint, layers, boundaries, dead exports, stylelint) no longer read frozen.
- oxlint is the exception: since ticket 3660 it runs on its own defaults over the whole repo, `frozen/` included
  (spec https://github.com/kamp-us/tea-fabrika/issues/3649).
- This replaces 0002, which keeps its text and gets `status: superseded by ADR-3519`.
