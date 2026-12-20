# Can the project keep practice separate and recover a lost answer?

Run both probes from the repository root with the installed workspace and Node 26. Each creates new scratch storage named PROTOTYPE in the OS temporary folder.

```sh
node kalfa/program/prototype/onboarding/host.mjs
node kalfa/program/prototype/onboarding/restart.mjs
```

[The host probe](./host.mjs) uses the SQLite adapter’s transaction and models the missing protected rows. The project creates the room with its own access and sample limits before storing a file. Failed transactions leave no partial start or end. Losing a reply and reopening the database finds the same start. Another reader sees activity, never the file or refusal. Ending deletes the execution copy and leaves the receipt.

[The restart probe](./restart.mjs) uses the real Program journal and SQLite Ledger with public synthetic examples only. Each step gets its own Node process. Pass `--full` for the full sample state.

1. Ada corrects the title. Noor chooses a reviewer in another room. Reopening under the changed template keeps each `t7` and its original rules.
2. A receipt for 8 with confirmed zero writes leaves 7 unchanged. The next question has the same spelling and a different id. Repeat twice. A delayed answer cannot fill either new question.
3. The separate sample board commits a release of 7. Drop the reply. The next process finds the original result. Exactly one write for Ada. A repeated delivery reaches the handler and cannot act again. The [inbox normally handles resends](../../docs/how-to/hand-in-a-delivery.md).
4. Noor’s board actually changes 8. The run stops. An old answer cannot retry or hide what happened.

## Limits

The two probes isolate different questions. The journal probe uses sample text in its state. Private words must stay out of raw streams as in the [file decision](https://github.com/kamp-us/tea-fabrika/issues/3777#issuecomment-7883871521). The host probe models that storage with its own tables. It tests a fixed request, simulated permissions and a reopened database. Neither proves hosted deployment, concurrent writers, backups, real identity or recovery after arbitrary process failure.
