---
"@kalfa/program": minor
---

A host can answer a program's calls itself. `ProcessLedger.acting` says who the running body acts for: its process, its delivery, the metadata of the sender whose access counts, and which of its equal requests this one is. An `init` acts for the sender whose message started it. `ProcessLedger.deny` refuses the running step from inside such a call: only its input is dropped, and the process goes on. `ProcessLedger.finishing` says whether a process saved the step that finishes it, before its exit is saved.
