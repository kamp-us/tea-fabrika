# fabrikalfa holds its relationships in its settings file

fabrikalfa declares its permission model in its own code with `@kalfa/permissions`. Who holds which relation lives
in its settings file, `fabrikalfa/.fabrikalfa/fabrikalfa.toml`, read through `@kalfa/config` and handed to the
memory relationship store at start. A change is a reviewed pull request, and nothing changes the rows at run time.
We chose this because no ledger-backed relationship store exists yet, and a reviewed file is the safest place for
the rows that decide who may get a GitHub grant.

## Consequences

- This amends decision 0025's line that rows live on the ledger, for fabrikalfa only, until a ledger-backed store
  exists (https://github.com/kamp-us/tea-fabrika/issues/2098) and the keep settings job takes over the file. The
  model, the typed check and the sealed proof are unchanged.
- One fabrikalfa product file may import `@kalfa/permissions/memory` (https://github.com/kamp-us/tea-fabrika/pull/2879).
  The `.oxlintrc.json` override that held it went with oxlint's fresh setup (https://github.com/kamp-us/tea-fabrika/issues/3660).
- Settled on https://github.com/kamp-us/tea-fabrika/issues/2659 for https://github.com/kamp-us/tea-fabrika/issues/2666
  and https://github.com/kamp-us/tea-fabrika/issues/2667.
