// The connections between the processes ["Notes", "notes"] and ["Brief", "brief"].
import { connect, connections } from "./kernel.ts";
import { Brief } from "./programs/brief.ts";
import { found, Notes } from "./programs/notes.ts";

export const wiring = connections(
  connect({ from: [Notes, "notes"], event: found, to: [Brief, "brief"], input: "heard" }),
);
