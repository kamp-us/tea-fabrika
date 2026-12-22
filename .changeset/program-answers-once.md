---
"@kalfa/program": minor
---

A declared program whose events are all final can ask its provider with `Program.ask`. It asks an unavailable provider
again for `Program.AskWait`, one minute by default. A refusal then ends the program on purpose, with a bare `ended` that is
the same for every reason. The reason is saved for the sender alone, and `ProcessLedger.deliveryResult` gives it to a host.
Any other typed error leaves the process open, as before. An older runner cannot read a job that ended this way.
