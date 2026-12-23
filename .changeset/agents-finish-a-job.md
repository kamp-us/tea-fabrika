---
"@kalfa/agents": minor
---

`make` in `@kalfa/agents/mac` answers `finish(origin)` and `kept`, and its `sessions` need a new `unpublished`. `finish` ends one job: it closes a session that has nothing to do, asks your `unpublished` whether work of that job is not published yet, and removes the job's container, files and network when there is none. Else it answers `kept` with the reason, and `keptWords` has a line for each reason that a person can read. A removal that was cut goes on by itself when the process starts again. `kept` lists the jobs whose home was saved and is not removed yet. A container made just before a crash, whose home was not saved, is not in it; it holds no work. Only what your `unpublished` looks at can hold a home back: files beside the project's folder, elsewhere in the session's volume, go with it. A spec that no container can be made from, such as a memory of 256M or less, now stops `make` at once, as a defect, where it made each turn wait before.
