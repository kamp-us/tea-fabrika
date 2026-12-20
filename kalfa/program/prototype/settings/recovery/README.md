# Recover a setting before starting work

Run from the research worktree root with its installed dependencies:

```sh
node --experimental-strip-types kalfa/program/prototype/settings/recovery/recovery.ts
```

This uses the real Program, JournalLedger and SQLite Ledger. Each life opens and
closes the same temporary database file. The script cleans up the database on
exit. A defect after reading the setting simulates a stop before confirmation.
Closing after a successful read simulates a stop after confirmation. The
`begin` input represents $0 of work, in a separate step.

| Case                                  | Observed                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Stop before confirming a direct value | The old 31337ms is absent from the journal. Recovery reads 300000ms before begin.                                         |
| Stop after confirming a direct value  | The duplicate request retains 31337ms after the source changes to 300000ms.                                               |
| Fresh request                         | Reads 300000ms.                                                                                                           |
| Repeat the same raw delivery          | Enters the handler again. A final-state guard prevents another settings read for that run.                                |
| Denied new read                       | No source read and no begin.                                                                                              |
| Revoked disclosure                    | The fixture denies inspection, but a direct value is still visible to a raw Ledger reader.                                |
| Private table and reference           | Replay uses 47531ms, and raw journal entries omit the value. The fixture denies revoked inspection.                       |
| Stop before confirming a reference    | The independent private table had already committed 98765ms. Recovery uses it. A later begin is refused after revocation. |

The authority checks, private table, final-state guard and mock begin here
are fixture code. The real JournalLedger encodes state values directly into the
raw history. It uses RemoteLedger, whose public interface cannot join a private
row write and journal save in one transaction. This example deliberately
performs the private row write separately to show the gap. It does not establish
an atomic read-and-save, real authorization, Inbox request deduplication, paid
dispatch deduplication or private-data cleanup. A production reference must
be bound to the exact authorized request, and current access must be checked
before use or disclosure. No actor, real command, network call or paid work runs.
