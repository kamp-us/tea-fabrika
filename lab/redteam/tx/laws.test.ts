/** The scenarios of `laws.ts` against the prototype's kernel. `SHOW=1` turns each break red. */
import { laws } from "./laws.ts";

laws({
  "a failed step after an upgrade loses nothing": ["three"],
  "an interrupted step after an upgrade loses nothing": ["three"],
  "undo of the first step after an upgrade takes back that step only": [],
  "undo after an upgrade takes back a step made before it": ["one", "two"],
  "code that still writes the old name and then reads the new one sees that write": ["one"],
  "a state per key can be renamed like any other": 0,
  "a write by a fiber left over from a step is stored or refused, never memory only": { memory: 7, stored: 0 },
  "a write that lands during the store call is stored or refused": { memory: 2, stored: 1 },
  "an event said by a left-over fiber never costs a receiver a later event": [1],
  "a worker started from a step can take steps of its own later": "dies: called inside a transaction",
  "an interrupted step never takes back what another fiber committed": { hits: 1 },
  "nor when the process dies while the step runs again": -5,
  "a step that looks at another process's events asks its host once": 4,
  "a part that fails and is caught leaves nothing half done, or undo knows of it": 1,
  "one undo takes back one step, also when the step was made of two inputs": 1,
  "undo of a step keeps what a later, untracked step wrote": [],
  "a state per key never meets another library's state": 2,
  "a library cannot store a value the owner of the state cannot read": "every later step that reads it dies",
  "a process opened twice keeps every step it confirmed": ["y"],
  "a connection started twice delivers once": [1, 1, 2],
  "one event the receiver cannot handle does not silence the connection": [1],
});
