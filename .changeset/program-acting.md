---
"@kalfa/program": minor
---

A host can answer a program's calls itself. `ProcessLedger.acting` says who the running body acts for: its process, its delivery, the metadata of the sender whose access counts, and which of its equal requests this one is. An `init` acts for the sender whose message started it. `ProcessLedger.deny` refuses the running step from inside such a call: the step is interrupted, whatever the program wrote around the call, only its input is dropped, and the process goes on. A refused tool now refuses its step the same way, also when the program catches it, and `Program.retryWhile` drops the input in place of ending the process when its sender lost access between two tries. `ProcessLedger.finishing` says whether a process saved the step that finishes it, before its exit is saved.
