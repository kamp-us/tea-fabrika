// The connections between the running processes "notes" and "brief". `map` turns the event's data into the input's data.
import type { Connection } from "./host/app.ts";

export const wiring: ReadonlyArray<Connection> = [
  {
    from: "notes",
    event: "found",
    to: "brief",
    input: "heard",
    map: ({ text, notes }) => ({ text, notes }),
  },
];
