# tea-fabrika

Kalfa provides the operating system and reusable libraries. The Fabrika project pack supplies this repo's workflow.
The service in `fabrikalfa/app` runs the pack. Its programs act on GitHub as the [fabrikalfa bot](./fabrikalfa/GLOSSARY.md).

| Folder                                             | What it holds                                                                |
| -------------------------------------------------- | ---------------------------------------------------------------------------- |
| [`kalfa/`](./kalfa/AGENTS.md)                      | `@kalfa/*` libraries, small and usable alone, and the `kalfa` command's host |
| [`.kalfa/packs/fabrika/`](./.kalfa/packs/fabrika/) | The reviewed Fabrika pack and its programs                                   |
| [`fabrikalfa/`](./fabrikalfa/GLOSSARY.md)          | Packages for this repo, including the service on Cloudflare                  |
| `.agents/`, `.github/`, `scripts/`, `patches/`     | Tooling                                                                      |
| [`.kalfa/`](./.kalfa/kalfa.toml)                   | The repo's settings and records                                              |

Read [`AGENTS.md`](./AGENTS.md) to work in this repo and the [issue tracker guide](./.kalfa/issue-tracker.md) to find tickets.

## Retired app and pipeline

The former daily-use workspace is available at a [pinned revision](https://github.com/kamp-us/tea-fabrika/tree/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen).
See its [README](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/README.md) and [pipeline runbook](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/.kalfa/runbooks/run-a-pipeline-ticket.md) for the historical commands.
The [window stylesheet](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/apps/fabrika/src/window/window.css#L327-L333)
records a7 for the strip under the pointer and a11 for the focused pane edge with increased contrast.

The later [desktop and library sources](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika), called `next/` in earlier records, were also
[retired](https://github.com/kamp-us/tea-fabrika/issues/3686#issuecomment-7835362634). Its [program runbook](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/.kalfa/runbooks/write-a-fabrika-program.md)
describes the former API. For current programs, see the [Program guides](./kalfa/program/docs/how-to/index.md) and
the [project pack](./.kalfa/packs/fabrika/).

## Checks

Run these from the root workspace:

```sh
pnpm install --frozen-lockfile
pnpm format      # formats and applies safe fixes, in place
pnpm lint        # changes nothing; a warning fails it too
pnpm exec turbo run test typecheck --affected
```
