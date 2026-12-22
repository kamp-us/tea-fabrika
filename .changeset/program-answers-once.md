---
"@kalfa/program": minor
---

A declared program whose events are all final now ends when a step fails with a typed error. Its one event is a bare
`ended`, the same for every error. `Program.ask` asks an unavailable provider again for `Program.AskWait`, one minute by
default, then fails with `Program.Refused`. The reason is saved for the sender alone, and
`ProcessLedger.deliveryResult` gives it to a host. An older runner cannot read a job that ended this way.
