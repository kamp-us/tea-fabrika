# tea-fabrika

The repo where Fabrika, a software factory that takes a ticket to a merged pull request, is built. Code runs the
steps and agents only do the writing. What each top folder holds:

| Folder                                         | What it holds                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| [`kalfa/`](./kalfa/AGENTS.md)                  | `@kalfa/*` libraries, small and usable alone, and the `kalfa` command's host          |
| [`fabrika/`](./fabrika/AGENTS.md)              | the new version of Fabrika: what we build now                                         |
| [`fabrikalfa/`](./fabrikalfa/GLOSSARY.md)      | a folder of packages: `app/` runs this repo's own work on Cloudflare                  |
| [`frozen/`](./frozen/README.md)                | today's version: its own pnpm workspace, installed and run every day, no new features |
| `.agents/`, `.github/`, `scripts/`, `patches/` | tooling                                                                               |
| [`.kalfa/`](./.kalfa/kalfa.toml)               | the repo's records: decisions, glossary, guidelines, patterns, research, runbooks     |

## Where to go next

| You want to                | Go to                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------ |
| Work in this repo          | [`AGENTS.md`](./AGENTS.md)                                                                             |
| Work in the new version    | [`fabrika/AGENTS.md`](./fabrika/AGENTS.md)                                                             |
| Run today's app            | [`frozen/README.md`](./frozen/README.md) and [the runbook](./.kalfa/runbooks/run-a-pipeline-ticket.md) |
| Know why a choice was made | [`.kalfa/decisions/`](./.kalfa/decisions/)                                                             |
| See what is next           | the issues on GitHub: [`.kalfa/issue-tracker.md`](./.kalfa/issue-tracker.md)                           |

## Checks

The root is a pnpm workspace of `kalfa/`, `fabrika/`, `fabrikalfa/` and the tooling. `frozen/` is not in it. Run these from
the root; each needs no key and no network:

```sh
pnpm install --frozen-lockfile
pnpm format      # formats and applies safe fixes, in place
pnpm lint        # changes nothing; a warning fails it too
pnpm check       # the whole-repo tests
pnpm exec turbo run test typecheck --affected
```
