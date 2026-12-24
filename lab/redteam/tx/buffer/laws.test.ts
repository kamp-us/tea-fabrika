/** The same scenarios against the plain-buffer kernel. `SHOW=1` turns each break red. */
import { vi } from "vitest";

vi.mock("../../../contenders/tx/kernel/index.ts", () => import("./index.ts"));

const { laws } = await import("../laws.ts");
laws({
  // The first three are the ones `Effect.tx` holds, or half holds, and a plain buffer does not.
  "a step that fails takes its writes to a volatile index back too": 1,
  "a step never stores a sum of two refs that never was": -5,
  "nor when the process dies while the step runs again": -5,
  // The rest break on both kernels.
  "undo after an upgrade takes back a step made before it": ["one", "two"],
  "a part that fails and is caught leaves nothing half done, or undo knows of it": 1,
  "one undo takes back one step, also when the step was made of two inputs": 1,
  "undo of a step keeps what a later, untracked step wrote": [],
  "a state per key never meets another library's state": 2,
  "a library cannot store a value the owner of the state cannot read": "every later step that reads it dies",
  "a process opened twice keeps every step it confirmed": ["y"],
  "one event the receiver cannot handle does not silence the connection": [1],
});
