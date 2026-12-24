# Working notes (checked commit c56a721 of `claude/lab-k-component`)

Baseline: 93 of 93 builder tests pass here, types clean. Suspicions from reading, before any test, with how sure I am:

| | Suspicion | Sure |
| --- | --- | --- |
| U1 | `encodeKeys` on the Model (README's rename recipe) and `Undo.of` do not go together: `structOf` wants a `Struct` | 80 |
| U2 | Undo in Watch or any asker: an answer is its own undo step, so undo brings back "waiting" with nobody working | 90 |
| U3 | Wrapper order swapped with a library that is tracked: old patches name a field the inner Undo cannot see | 80 |
| U4 | List reordered by a new version: undo takes the wrong note | 95 |
| M1 | In-place change below a Record, Union or filter is not frozen: memory parts from the disk in silence | 80 |
| M2 | After a reopen the Model is not frozen at all: a step that changes it and throws leaves the change | 85 |
| C1 | A resend over an upgrade that adds a message field is refused as "another message" | 85 |
| C2 | A waiting Command is made again with the new `props`: changed props drop it | 90 |
| C3 | A Command that dies leaves the Model waiting for ever, the program is never told | 95 |
| C4 | Two live copies both run the waiting Commands, and the losing copy goes on working | 85 |
| C5 | An older copy beats the newest open | 90 |
| L1 | A wrapper cannot ask for outside work: `After` has no Commands | 99 |
| L2 | A wrapper that calls `inner` twice loses the first call's Commands and Model | 95 |
| T1 | A clock that jumps ahead once stops `Every` until that time | 80 |
| S1 | Waiting Commands times Model size in each snapshot | 90 |
| D1 | `diff` with shared parts and duplicates gives a wrong patch somewhere | 15 |
