# tea-fabrika

The repo where Fabrika, a software factory that takes a ticket to a merged pull request, is built. Code runs the
steps and agents only do the writing. What each top folder holds:

| Folder                                         | What it holds                                                                     |
| ---------------------------------------------- | --------------------------------------------------------------------------------- |
| [`kalfa/`](./kalfa/AGENTS.md)                  | `@kalfa/*` libraries, small and usable alone, and the `kalfa` command's host      |
| [`fabrika/`](./fabrika/AGENTS.md)              | the new version of Fabrika: what we build now                                     |
| [`fabrikalfa/`](./fabrikalfa/GLOSSARY.md)      | a folder of packages: `app/` runs this repo's own work on Cloudflare              |
| `.agents/`, `.github/`, `scripts/`, `patches/` | tooling                                                                           |
| [`.kalfa/`](./.kalfa/kalfa.toml)               | the repo's records: decisions, glossary, guidelines, patterns, research, runbooks |

## Where to go next

| You want to                | Go to                                                                        |
| -------------------------- | ---------------------------------------------------------------------------- |
| Work in this repo          | [`AGENTS.md`](./AGENTS.md)                                                   |
| Work in the new version    | [`fabrika/AGENTS.md`](./fabrika/AGENTS.md)                                   |
| Know why a choice was made | [`.kalfa/decisions/`](./.kalfa/decisions/)                                   |
| See what is next           | the issues on GitHub: [`.kalfa/issue-tracker.md`](./.kalfa/issue-tracker.md) |

## Retired app and pipeline

The former daily-use workspace is available at a [pinned revision](https://github.com/kamp-us/tea-fabrika/tree/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen).
See its [README](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/README.md) and [pipeline runbook](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/.kalfa/runbooks/run-a-pipeline-ticket.md) for the historical commands.
The [window stylesheet](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/apps/fabrika/src/window/window.css#L327-L333)
records a7 for the strip under the pointer and a11 for the focused pane edge with increased contrast.

## Checks

Run these from the root workspace:

```sh
pnpm install --frozen-lockfile
pnpm format      # formats and applies safe fixes, in place
pnpm lint        # changes nothing; a warning fails it too
pnpm exec turbo run test typecheck --affected
```
