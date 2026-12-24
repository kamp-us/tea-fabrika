// The connections between the running processes.
import { Connection } from "./kernel.ts";
import { Brief } from "./programs/brief.ts";
import { Found, Notes } from "./programs/notes.ts";

export const wiring: ReadonlyArray<Connection> = [
  Connection.make({ from: Notes, event: Found, to: Brief, input: "heard" }),
];
