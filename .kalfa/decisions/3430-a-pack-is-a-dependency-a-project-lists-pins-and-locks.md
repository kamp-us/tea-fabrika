# A pack is a dependency a project lists, pins and locks

Packs are Fabrika's, not kalfa's: kalfa gives pieces that work alone and know how to work together, and Fabrika bundles
them into packs. The pack design was decided between 2026-10-31 and 2026-11-12 and cut to decision 0019's one sentence
when the decision log was shortened on 2026-11-18. We decided that the whole design stands, in today's words: a pack is
a named bundle a project lists as a dependency, pins and locks, the way Cargo and Go handle theirs, and each pack owns
one Configuration setting group under the Fabrika app. We chose this because the old records were worked through in
detail and still fit, and copying how package managers work means nothing new to learn. The design ticket is
https://github.com/kamp-us/tea-fabrika/issues/3374, and the words are in
[the Packs glossary](../../fabrika/packages/libfabrika/src/packs/GLOSSARY.md).

## Decision

- **Every program is in a pack,** named `<pack>/<program>`, except the programs in `/bin`, which the system installs
  (3584). The core pack is `fabrika`; libfabrika is never called the core.
- **A project lists each pack in one `[pack.<name>]` table** in the repo configuration, or in the user configuration
  for a pack one person wants. A pack nobody lists does not load, whatever folder it sits in. When both files list one
  pack, the repo's pin wins.
- **A leading dot in `source` means a path pack:** a path from the folder of the file that lists it, which may lead
  anywhere on the machine. A path pack has no `ref` and no lock line. Anything else in `source` is a remote pack, which
  needs a `ref`. A table that fits neither shape fails to load. The key was named `from` until 3582 left that word to
  scripts.
- **`fabrika.lock` sits beside the repo configuration, committed.** It records each remote pack's commit and the hash
  of its built code, checked at load.
- **Downloaded pack code is cached in `~/.fabrika/cache/packs/`,** keyed by commit. A `packs/` folder holds only pack
  source a person wrote.
- **A pack's `pack.toml`** names the pack and its programs, and may name one settings module with `settings`. No entry
  means the pack has no settings; Fabrika never looks for a file by name.
- **Settings belong to the pack.** A pack owns one setting group, written under its table; a program has none of its
  own and sees only its own pack's group, the way a Cloudflare Worker's code reads its one `env`.

## Considered Options

- A VS Code extension pack, a bundle whose extensions each own their settings: rejected, because then a program would
  own settings and a pack would only group them.
- Loading every folder under `.fabrika/packs/`: rejected, because one list in one file is easier to read and lock.
- Refusing a path pack that leaves the repo: rejected, as Neovim's runtime path and Cargo's path dependencies do not.

## Consequences

- Decision 0019 stays as the short form. The full old records are at commit
  [8b99762](https://github.com/kamp-us/tea-fabrika/tree/8b997623af4d6f52f15872c474bb0fcb78b7c3d1/.decisions):
  1889, 1906, 1911, 3589 and 3629, with the direction notes "one fabrika.toml per repo" and "add-on packs are programs".
- None of this is built in `next/` beyond the `pack/program` name. The program list is still one table in the app's
  source.
- Still open, as in 2026-11: whether a pin may name a branch; how a pinned pack learns a newer one exists; how a pack's
  code runs (one sandbox per pack version is the lean); and what a pack may hold besides programs.
- A one-file program needs a `pack.toml` beside it.
