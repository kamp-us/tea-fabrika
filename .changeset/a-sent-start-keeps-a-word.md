---
"@kalfa/fabsh": minor
"@kalfa/os": minor
---

A start that left a joined laptop keeps a state above the prompt until the project answers it: `sending`, `sent, waiting for an answer`, or `sent, waiting for connection · no need to type it again`. It shows once the answer takes longer than the setting `fabsh.sent-after`, a second by default, and leaves in the paint that prints the job's own first row. A start that was refused after it left says why in a private line, and a job with nothing to tell yet says that it started. A lost reply to a start no longer leaves ` pending` beside the prompt. Update the project before the laptops: `followJobs` has the new field `open`, and an older project refuses it. Rooms do not open from an updated laptop until the project is updated too.
