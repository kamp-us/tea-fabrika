---
"@kalfa/program": patch
---

A Cloudflare start now answers `not_started` with a `ProgramUnavailable` defect when the Ledger returns `BadRow` while claiming the name or reading the inbox floor. The runner closes a saved start and retries only unfinished cleanup after a temporary outage.
