---
"@kalfa/program": minor
---

Processes: `Process.startChild`, `terminateChild` and `whereis`, as tools in a step and as a plain service with an id outside one, a process
name and a new pid for each life, and `Process.layerMemory`, every child in one place in memory. `Journal.open` takes a key: the process name and its start, new for each start of a name,
and the Supervisor's records carry the process name and the pid of the life that died.
