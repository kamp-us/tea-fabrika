---
status: proposed
---

# Secrets' core may import the Ledger's error classes: 0091's rule, extended to Secrets

Decision 0091 let the cores of Permissions and Identity import the Ledger's error classes, so each could carry the
Ledger's own failure as its reason (https://github.com/kamp-us/tea-fabrika/issues/1870). Secrets now records each use on
the ledger (https://github.com/kamp-us/tea-fabrika/issues/2107), and the same clash comes back: `SecretsUnavailable`
must carry the Ledger's failure as its reason, and a new `SecretsRefused` the Ledger's refusal. We decided that Secrets'
core may import the Ledger's six error classes (`Unreachable`, `StorageFailed`, `BadRow`, `AdmissionRefused`, `TooBig`,
`IdReused`), and nothing else from the Ledger, for 0091's reasons: copies give two names for one fault, a reason typed
as plain data keeps a caller from telling a retryable failure from a broken row, and the `/ledger` entry point cannot
widen the error type of the core's own `fetch` and `sign`.

This is the chief of staff session's call, made at 80% sure, not the owner's. The owner may overturn it; until then it
stands as written, and the status above stays `proposed`.

## Considered Options

- Secrets declares its own copies of the classes: rejected, for 0091's reason: one fault under two names, and a copy
  can drift.
- Only `@kalfa/secrets/ledger` names the Ledger's classes, and the core keeps `RecordFailed`: rejected, because a
  caller of `fetch` or `sign` could then not tell a broken row from an unreachable ledger, and `SecretsRefused` would
  have nothing to carry.

## Consequences

- The import is of the six error classes, by name: no service, no `Entry`, no `child`, no `RemoteLedger`. Law L13 in
  `kalfa/secrets/src/Package.test.ts` reads every core file's imports and holds that line, as Permissions' L1 does,
  until per-package lint (https://github.com/kamp-us/tea-fabrika/issues/2544) can hold it as a rule.
- `@kalfa/secrets/ledger` (`src/LedgerSlots.ts`) imports the Ledger's root whole. The stores import no Ledger.
- Secrets' core now ranks above the Ledger in the import order (decision 0049). The Ledger's core imports no kalfa
  package but diagnostics, so no cycle forms.
- A change to one of those six classes now reaches Secrets too.
