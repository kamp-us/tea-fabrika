// The connections between the running processes. `brief` is an open process, "notes" is the id of the other one.
import { connect, type Process } from "./kernel.ts";
import type { Brief } from "./programs/brief.ts";
import { Found } from "./programs/notes.ts";

export const wire = (brief: Process<(typeof Brief)["steps"]>) => [
  connect({ from: "notes", event: Found, to: brief, input: "heard" }),
];
