# Onboarding lesson restart trial

Can a saved question and the approved change outlive the app, even if the lesson's template changes?

From the repository root with the installed workspace and Node 26:

```sh
node kalfa/program/prototype/onboarding/restart.mjs
```

The script makes a fresh `PROTOTYPE` SQLite database under the OS temporary directory, then starts seven separate Node processes. Each opens the real Program journal on the SQLite Ledger and prints its process ID and lesson state. Delete the scratch directory when finished.

| Process                        | Lesson state after exit                                               |
| ------------------------------ | --------------------------------------------------------------------- |
| Ada, first template            | Revision 1, question to correct the title                             |
| Ada, writes the title          | Revision 2 approved, release question opened                          |
| Noor, second template          | Independent t7, revision 1, question to choose reviewer               |
| Ada, second template supplied  | First template's rules, revision 2 and the very same release question |
| Ada, false release report      | Refused, release question still open, revision 2                      |
| Ada, correct release           | Revision 3, landed, done                                              |
| Ada, resends the same delivery | Refused because the question is closed, still revision 3              |

The run uses the shared practice lesson and both existing template files. The journal saves the parsed lesson rules, question, change and approval together. Switching which fixture the app supplies on restart leaves the saved lesson intact.

The owner and the run name form a journal key for this trial. They stand in for real owner authentication and a real run ID. The trial saves the lesson's parsed rules; the original template text and source history are outside it. Each process exits normally. There are no concurrent writers or interruptions during a release. The practice program's write and subsequent read of its store are simulated. The repeated delivery reaches the lesson again, and the lesson rejects it because the question is closed. The trial demonstrates persistence with normal exits and the lesson's repeat-answer guard; recovery from a crash during an external write still needs its own evidence.
