# When does Ada have a running t7?

Only the project’s saved start claims the name. A launch waiting on Ada’s laptop
and a launch already in the shared flow’s inbox can both lose the name to Noor.
They differ in one important way. Ada can cancel the first one locally.

Run `python3 trial.py` here with Python 3.10 or later. The script uses the standard
library and temporary SQLite files under this directory. It deletes them on exit.
The recorded run used Python 3.12.14 and SQLite 3.53.1.

## What failed and what passed

| Check | Observed in one run |
| --- | --- |
| Two writers both read “waiting” and update without checking again | **Failed as expected.** The laptop reported cancellation after the project had kept the request. The project then started t7. |
| Change a waiting request to dispatched or canceled in one conditional write | Both orders and 24 concurrent races chose one winner. Reopening the database kept that choice. |
| Ada and Noor each use send number 42 with different issuers | While supervision decided, Ada had no receipt. Once a restart was owed, both had receipts and neither owned t7. Both processing orders and 24 concurrent races produced one start, one work record and one losing request. |
| Lose a reply, change access or reuse a name | An exact retry recovered its receipt or final denial. A changed request conflicted. Revocation after receipt blocked new work. A delayed input missed the replacement. An accepted but untouched input kept its receipt and got a separate ending. |
| Abort a start after writing the name and intended work | The transaction rolled both back and kept the earlier receipt. Two concurrent retries returned the same result with one run and one work record. |
| Shared receiver unavailable | A healthy t8 took a direct input while t7 waited in the inbox. An already accepted launch survived exhaustion. A fresh send reaching the exhausted receiver got a final refusal under the assumed rule below. |
| Shared receiver healthy, required GitHub listener unavailable | A started t7 held its name with no work. Two wakes after recovery of the original listener released work once. A replacement ended the wait without releasing work. Missing declaration refused the start. Revocation blocked work. |

## Assumptions and limits

The model uses separate issuer and project files, a new connection per operation,
and SQLite’s `BEGIN IMMEDIATE` to serialize local writers. A receipt row doubles
as the inbox entry. The run id derives from its launch request. Work rows record
intent only. The inputs are fixed examples with assumed identities and a single
allow flag per person.

The tests apply [waiting requests](https://github.com/kamp-us/tea-fabrika/issues/3683#issuecomment-7836546020),
[inbox decisions](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450)
and [shared flow recovery](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863302347).
They assume the [existing fresh-send refusal after exhaustion](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c715b3cd23a3b8a1a169ca2aa2389191a/kalfa/program/GLOSSARY.md#L330-L338)
also covers the shared receiver, as in [submitting during recovery](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864058046).
Known unavailability keeps a request local before dispatch. Replacing the shared id in one test
is an injected fault. Normal recovery keeps it.

This is a model, separate from the product. The rollback check injects a SQL
error. It does not simulate power loss. These runs cannot establish real network
delivery, scheduling, access checks or external effects. They exercise no agent,
provider, physical device or deployed service.
